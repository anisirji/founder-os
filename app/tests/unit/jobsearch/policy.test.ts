import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mcpApprovals } from '@core/db/tables/mcp';
import { jobPolicyVersions } from '@core/db/tables/jobsearch';
import { setConnectRuntime } from '@core/importexport/runtimePort';
import { permissionWidenings, preferenceWidenings } from '@core/jobsearch/policy';
import { DEFAULT_PERMISSIONS, DEFAULT_PREFERENCES, searchPreferencesSchema } from '@core/jobsearch/types';
import { fail, newEnv, run, undo, type TestEnv } from './helpers';

let env: TestEnv;
beforeEach(() => {
  env = newEnv();
  setConnectRuntime({ bus: env.bus, db: env.db, sqlite: env.sqlite, events: env.events });
});
afterEach(() => {
  setConnectRuntime(null);
  env.close();
});

describe('job policy (search preferences + permissions)', () => {
  it('version 0 is the safe default: only search/save and tailoring are on', async () => {
    const p = await run(env, 'get_job_policy', {});
    expect(p.version).toBe(0);
    expect(p.permissions.submit.enabled).toBe(false);
    expect(p.permissions.search_save.enabled).toBe(true);
    expect(p.preferences.compensation.undisclosed).toBe('needs_you');
  });

  it('the owner applies changes directly; nested objects merge; versions are kept', async () => {
    const r = await run(env, 'set_job_search_preferences', {
      preferences: {
        roleFamilies: ['full-stack', 'backend', 'applied-ai'],
        workModes: ['remote'],
        compensation: { minimum: 3_000_000, currency: 'inr' },
        limits: { applicationsPerDay: 5 },
      },
    });
    expect(r).toMatchObject({ status: 'applied', version: 1 });
    const r2 = await run(env, 'set_job_search_preferences', {
      preferences: { limits: { followUpsPerDay: 3 } },
    });
    expect(r2.version).toBe(2);
    const p = await run(env, 'get_job_policy', {});
    expect(p.preferences.limits).toEqual({ applicationsPerDay: 5, followUpsPerDay: 3, outreachPerDay: null });
    expect(p.preferences.compensation).toMatchObject({ minimum: 3_000_000, currency: 'INR', basis: 'fixed' });
    expect((await run(env, 'get_job_policy', { version: 1 })).preferences.limits.followUpsPerDay).toBeNull();
    const hist = await run(env, 'list_job_policy_versions', {});
    expect(hist.map((h: { version: number }) => h.version)).toEqual([2, 1]);
    expect(hist[0].changeSummary).toContain('preferences.limits');
    const same = await run(env, 'set_job_search_preferences', {
      preferences: { limits: { followUpsPerDay: 3 } },
    });
    expect(same.status).toBe('unchanged');
    await undo(env);
    expect((await run(env, 'get_job_policy', {})).version).toBe(1);
  });

  it('validates input', async () => {
    expect((await fail(env, 'set_job_search_preferences', { preferences: {} })).field).toBe('preferences');
    expect(
      (await fail(env, 'set_job_search_preferences', { preferences: { workModes: ['moon'] } })).field,
    ).toBe('preferences.workModes.0');
    expect(
      (await fail(env, 'set_job_action_permission', { category: 'hack', permission: { enabled: true } }))
        .field,
    ).toBe('category');
    expect((await fail(env, 'get_job_policy', { version: 7 })).code).toBe('not_found');
  });

  it('narrowing by the AI / MCP applies directly ("only remote, exclude company X")', async () => {
    const r = await run(
      env,
      'set_job_search_preferences',
      { preferences: { workModes: ['remote'], excludedEmployers: ['Globex'] } },
      'mcp',
    );
    expect(r.status).toBe('applied');
    const off = await run(
      env,
      'set_job_action_permission',
      { category: 'tailor_draft', permission: { enabled: false } },
      'ai',
    );
    expect(off.status).toBe('applied');
    expect(env.db.select().from(mcpApprovals).all()).toHaveLength(0);
  });

  it('widening by the AI / MCP becomes a pending approval; approving applies it as one logged change', async () => {
    const r = await run(
      env,
      'set_job_action_permission',
      { category: 'submit', permission: { enabled: true, dailyLimit: 5 } },
      'mcp',
    );
    expect(r).toMatchObject({ status: 'pending_approval', version: 0 });
    expect(r.widenings).toEqual(['submit: turned on']);
    expect((await run(env, 'get_job_policy', {})).permissions.submit.enabled).toBe(false);
    const pending = await run(env, 'list_job_needs_you', {});
    expect(pending.find((n: { source: string }) => n.source === 'approval')).toMatchObject({
      id: r.approvalId,
    });
    expect(env.platform.calls.some((c) => c.fn === 'notify')).toBe(true);

    const decided = await run(env, 'decide_mcp_approval', { id: r.approvalId, decision: 'approve' });
    expect(decided.approval.status).toBe('approved');
    const p = await run(env, 'get_job_policy', {});
    expect(p.permissions.submit).toMatchObject({ enabled: true, dailyLimit: 5 });
    const row = env.db.select().from(jobPolicyVersions).all()[0]!;
    expect(row).toMatchObject({ actor: 'mcp', approvalId: r.approvalId });
    // one ⌘Z reverts the approval and the change together
    await undo(env);
    expect((await run(env, 'get_job_policy', {})).permissions.submit.enabled).toBe(false);
  });

  it('rejected widening changes nothing; the owner widens directly', async () => {
    const r = await run(
      env,
      'set_job_search_preferences',
      { preferences: { unknownLocation: 'allow' } },
      'ai',
    );
    expect(r.status).toBe('pending_approval');
    await run(env, 'decide_mcp_approval', { id: r.approvalId, decision: 'reject' });
    expect((await run(env, 'get_job_policy', {})).preferences.unknownLocation).toBe('needs_you');
    const u = await run(env, 'set_job_search_preferences', { preferences: { unknownLocation: 'allow' } });
    expect(u.status).toBe('applied');
  });

  it('apply_job_policy_change cannot be called directly by the AI or MCP', async () => {
    const input = { change: { kind: 'permission', category: 'submit', patch: { enabled: true } } };
    expect((await fail(env, 'apply_job_policy_change', input, 'mcp')).code).toBe('confirmation_required');
    expect((await fail(env, 'apply_job_policy_change', input, 'ai')).code).toBe('confirmation_required');
  });
});

describe('widening detection', () => {
  const prefs = (p: object) => searchPreferencesSchema.parse({ ...DEFAULT_PREFERENCES, ...p });
  it('preferences', () => {
    const base = prefs({
      roleFamilies: ['backend'],
      excludedEmployers: ['Globex'],
      compensation: { minimum: 100, currency: 'INR', basis: 'fixed', undisclosed: 'skip' },
      limits: { applicationsPerDay: 5 },
      hourOverlap: { minHours: 4 },
    });
    expect(preferenceWidenings(base, base)).toEqual([]);
    expect(preferenceWidenings(base, prefs({ ...base, roleFamilies: [] }))).toHaveLength(1);
    expect(preferenceWidenings(base, prefs({ ...base, roleFamilies: ['backend', 'ml'] }))[0]).toContain('ml');
    expect(preferenceWidenings(prefs({ ...base, roleFamilies: [] }), base)).toEqual([]);
    expect(preferenceWidenings(base, prefs({ ...base, excludedEmployers: [] }))[0]).toContain('globex');
    expect(preferenceWidenings(base, prefs({ ...base, excludedEmployers: ['Globex', 'Initech'] }))).toEqual(
      [],
    );
    const c = base.compensation;
    expect(preferenceWidenings(base, prefs({ ...base, compensation: { ...c, minimum: 90 } }))).toHaveLength(
      1,
    );
    expect(preferenceWidenings(base, prefs({ ...base, compensation: { ...c, minimum: 120 } }))).toEqual([]);
    expect(
      preferenceWidenings(base, prefs({ ...base, compensation: { ...c, basis: 'total' } })),
    ).toHaveLength(1);
    expect(
      preferenceWidenings(base, prefs({ ...base, compensation: { ...c, undisclosed: 'needs_you' } })),
    ).toHaveLength(1);
    expect(
      preferenceWidenings(base, prefs({ ...base, limits: { ...base.limits, applicationsPerDay: null } })),
    ).toHaveLength(1);
    expect(
      preferenceWidenings(base, prefs({ ...base, limits: { ...base.limits, applicationsPerDay: 3 } })),
    ).toEqual([]);
    expect(preferenceWidenings(base, prefs({ ...base, hourOverlap: { minHours: 2 } }))).toHaveLength(1);
    expect(
      preferenceWidenings(base, prefs({ ...base, followUp: { ...base.followUp, maxFollowUps: 5 } })),
    ).toHaveLength(1);
  });
  it('permissions', () => {
    const off = DEFAULT_PERMISSIONS.submit;
    const on = { ...off, enabled: true, dailyLimit: 5 };
    expect(permissionWidenings('submit', off, on)).toEqual(['submit: turned on']);
    expect(permissionWidenings('submit', on, off)).toEqual([]);
    expect(permissionWidenings('submit', on, { ...on, dailyLimit: 6 })).toHaveLength(1);
    expect(permissionWidenings('submit', on, { ...on, dailyLimit: 4 })).toEqual([]);
    expect(
      permissionWidenings('submit', on, {
        ...on,
        conditions: { ...on.conditions, requireCompensationMet: false },
      }),
    ).toEqual(['submit: requireCompensationMet turned off']);
    expect(
      permissionWidenings('reply', on, {
        ...on,
        conditions: { ...on.conditions, commitmentsNeedOwner: false },
      }),
    ).toHaveLength(1);
    expect(
      permissionWidenings(
        'submit',
        { ...on, conditions: { ...on.conditions, roleFamilies: ['backend'] } },
        on,
      ),
    ).toHaveLength(1);
  });
});
