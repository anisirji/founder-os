import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newEnv, run, savedApplication, type TestEnv } from './helpers';

let env: TestEnv;
beforeEach(() => (env = newEnv()));
afterEach(() => env.close());

const codes = (r: { reasons: { code: string }[] }) => r.reasons.map((x) => x.code).sort();
const check = (input: object) => run(env, 'check_action_allowed', input, 'mcp');

describe('check_action_allowed', () => {
  beforeEach(async () => {
    await run(env, 'set_job_action_permission', {
      category: 'submit',
      permission: { enabled: true, dailyLimit: 2 },
    });
    await run(env, 'set_job_search_preferences', {
      preferences: {
        roleFamilies: ['backend', 'full-stack'],
        workModes: ['remote'],
        compensation: { minimum: 2_500_000, currency: 'INR', basis: 'fixed' },
        excludedEmployers: ['Globex'],
        limits: { applicationsPerDay: 5 },
      },
    });
  });

  it('allows a matching, fully known role and reports usage and policy version', async () => {
    const { applicationId } = await savedApplication(env);
    const r = await check({ category: 'submit', applicationId, agentId: 'codex' });
    expect(r).toMatchObject({ allowed: true, reason: 'Allowed by the saved policy', policyVersion: 2 });
    expect(r.usage).toEqual({ used: 0, limit: 2, day: '2026-12-14' });
    expect(r.subject).toMatchObject({ company: 'Acme', applicationId });
  });

  it('unknown salary and location are NOT assumed to satisfy the policy', async () => {
    const { applicationId } = await savedApplication(env, {
      compensation: null,
      locationEligibility: 'unknown',
      url: 'https://x.com/1',
    });
    const r = await check({ category: 'submit', applicationId });
    expect(r.allowed).toBe(false);
    expect(codes(r)).toEqual(['compensation_unknown', 'location_unknown']);
    // only an explicit policy lets unknowns through
    await run(env, 'set_job_search_preferences', {
      preferences: { unknownLocation: 'allow', compensation: { undisclosed: 'allow' } },
    });
    await run(env, 'set_job_action_permission', {
      category: 'submit',
      permission: { conditions: { requireLocationEligible: false } },
    });
    expect((await check({ category: 'submit', applicationId })).allowed).toBe(true);
  });

  it('compensation: currency, basis, period and amount', async () => {
    const base = {
      company: 'Initech',
      roleFamily: 'backend',
      locationEligibility: 'eligible',
      remoteMode: 'remote',
    };
    const ctx = (compensation: object) => check({ category: 'outreach', context: { ...base, compensation } });
    await run(env, 'set_job_action_permission', { category: 'outreach', permission: { enabled: true } });
    expect(
      (await ctx({ min: 2_000_000, max: 2_800_000, currency: 'INR', basis: 'fixed' })).reasons[0].code,
    ).toBe('compensation_low');
    expect((await ctx({ min: 30_000, currency: 'USD', basis: 'fixed' })).reasons[0].code).toBe(
      'compensation_currency',
    );
    expect((await ctx({ min: 3_000_000, currency: 'INR', basis: 'total' })).reasons[0].code).toBe(
      'compensation_basis',
    );
    expect(
      (await ctx({ min: 300_000, currency: 'INR', period: 'month', basis: 'fixed' })).reasons[0].code,
    ).toBe('compensation_period');
    expect((await ctx({ min: 3_000_000, currency: 'INR', basis: 'fixed' })).allowed).toBe(true);
  });

  it('excluded employers, role family, work mode, ineligible location, permission off', async () => {
    expect(codes(await check({ category: 'search_save', context: { company: 'Globex Corp' } }))).toEqual([
      'excluded_employer',
    ]);
    const r = await check({
      category: 'submit',
      context: {
        company: 'Initech',
        roleFamily: 'data',
        remoteMode: 'onsite',
        locationEligibility: 'ineligible',
        compensation: { min: 3e6, currency: 'INR', basis: 'fixed' },
      },
    });
    expect(codes(r)).toEqual(['location_ineligible', 'no_application', 'role_family', 'work_mode']);
    expect(codes(await check({ category: 'reply', context: { company: 'Initech' } }))).toEqual([
      'no_conversation',
      'permission_off',
    ]);
    const t = await check({ category: 'tailor_draft', context: { usesUnverifiedFacts: true } });
    expect(codes(t)).toEqual(['unverified_facts']);
  });

  it('daily limits count today’s submissions (local day); claims by others block', async () => {
    for (let i = 0; i < 2; i++) {
      const { applicationId } = await savedApplication(env, {
        url: `https://acme.com/jobs/${i}`,
        role: `R${i}`,
      });
      const d = await run(env, 'create_job_document', {
        kind: 'resume',
        title: 'cv',
        markdown: '# cv',
        applicationId,
      });
      const s = await run(env, 'prepare_job_submission', {
        applicationId,
        materials: { resumeDocumentId: d.id },
      });
      await run(env, 'start_job_submission', { submissionId: s.id });
    }
    const { applicationId } = await savedApplication(env, { url: 'https://acme.com/jobs/9', role: 'R9' });
    await run(env, 'claim_job_task', { resource: `submission:${applicationId}`, agentId: 'chatgpt' }, 'mcp');
    const r = await check({ category: 'submit', applicationId, agentId: 'codex' });
    expect(codes(r)).toEqual(['claimed', 'daily_limit']);
    expect(r.usage).toMatchObject({ used: 2, limit: 2 });
    // next local day (Asia/Kolkata) the count resets
    env.clock.now = new Date('2026-12-14T19:00:00Z');
    expect((await check({ category: 'submit', applicationId, agentId: 'chatgpt' })).allowed).toBe(true);
    const usage = (await run(env, 'get_job_briefing', {})).policy.usageToday;
    expect(usage.submit).toEqual({ used: 0, limit: 2, enabled: true });
  });
});
