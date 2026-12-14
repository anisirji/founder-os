import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jobActivity, jobConnections, jobMessages, jobNeedsYou } from '@core/db/tables/jobsearch';
import { OTP_PLACEHOLDER, looksLikeOtp, scrubOtp } from '@core/jobsearch/scrub';
import { fail, newEnv, run, savedApplication, undo, type TestEnv } from './helpers';

let env: TestEnv;
beforeEach(() => (env = newEnv()));
afterEach(() => env.close());

describe('OTP scrubbing', () => {
  it('removes one-time codes but keeps ordinary numbers', () => {
    for (const s of [
      'Your OTP is 482913',
      'Verification code: 48-29-13',
      'Use code 7731 to sign in',
      '482913 is your Google verification code',
      'G-551234 is your code',
      'LinkedIn: your one-time passcode is AB12CD',
      'Your login code is 99 12 34.',
    ]) {
      const out = scrubOtp(s);
      expect(out, s).toContain(OTP_PLACEHOLDER);
      expect(out, s).not.toMatch(/482913|48-29-13|7731|551234|AB12CD|99 12 34/);
    }
    for (const s of [
      'Salary 3,000,000 INR; call +91 98765 43210',
      'PIN code 560001, Bengaluru',
      'Job code 12345 at Acme',
      'The code review is on Friday',
      'Ref job id 4012345',
    ])
      expect(scrubOtp(s), s).toBe(s);
    expect(looksLikeOtp('otp 1234')).toBe(true);
  });

  it('is applied to notes, logs, connection steps, messages and Needs You', async () => {
    const c = await run(
      env,
      'upsert_job_connection',
      {
        platform: 'LinkedIn',
        account: 'alex@example.com',
        executionEnv: 'Codex Chrome profile',
        secretRef: 'jobs.linkedin',
        nextLoginStep: 'Enter the OTP 551234 sent by SMS',
        notes: 'code: 1234',
      },
      'mcp',
    );
    expect(c.nextLoginStep).not.toContain('551234');
    expect(c.notes).not.toContain('1234');
    const chk = await run(
      env,
      'record_job_connection_check',
      {
        id: c.id,
        status: 'needs_verification',
        note: 'Verification code 777888 requested',
        agentId: 'codex',
      },
      'mcp',
    );
    expect(chk.needsYou.title).toBe('Complete verification for LinkedIn (alex@example.com)');
    const { applicationId } = await savedApplication(env, {}, 'mcp');
    await run(
      env,
      'log_job_activity',
      { action: 'login', summary: 'Logged in with code 4242', applicationId, agentId: 'codex' },
      'mcp',
    );
    await run(
      env,
      'record_job_handoff',
      {
        summary: 'Stopped at 2FA, OTP 909090',
        resumePoint: 'Login step; code 909090 expired',
        agentId: 'codex',
      },
      'mcp',
    );
    await run(
      env,
      'import_job_message',
      {
        sourceSystem: 'gmail',
        messageId: 'otp-1',
        sentAt: '2026-12-14T03:00:00Z',
        summary: 'Workday sent a verification code',
        excerpt: 'Your verification code is 123456. It expires in 10 minutes.',
      },
      'mcp',
    );
    await run(env, 'add_job_needs_you', { kind: 'verification', title: 'Enter code 31337 on Naukri' }, 'mcp');
    await run(env, 'update_job_application', { id: applicationId, notes: 'OTP: 864209' }, 'mcp');
    const dump = JSON.stringify([
      env.db.select().from(jobConnections).all(),
      env.db.select().from(jobActivity).all(),
      env.db.select().from(jobMessages).all(),
      env.db.select().from(jobNeedsYou).all(),
      await run(env, 'get_job_application', { id: applicationId }),
    ]);
    for (const code of ['551234', '777888', '4242', '909090', '123456', '31337', '864209'])
      expect(dump).not.toContain(code);
    // change_log must not keep them either
    const log = env.sqlite.prepare('SELECT before, after FROM change_log').all();
    expect(JSON.stringify(log)).not.toMatch(/551234|777888|909090|123456|864209/);
  });

  it('secretRef must be a reference, never a secret', async () => {
    const base = { platform: 'Naukri', account: 'ani', executionEnv: 'Mac Chrome' };
    expect(
      (await fail(env, 'upsert_job_connection', { ...base, secretRef: 'hunter2 password!' }, 'mcp')).field,
    ).toBe('secretRef');
    expect(
      (await fail(env, 'upsert_job_connection', { ...base, secretRef: 'otp:123456' }, 'mcp')).field,
    ).toBe('secretRef');
  });
});

describe('connections', () => {
  it('upserts by platform/account/env, records checks, resolves verification, lists and deletes', async () => {
    const base = { platform: 'Wellfound', account: 'ani', executionEnv: 'Codex browser' };
    const a = await run(env, 'upsert_job_connection', { ...base, secretRef: 'jobs.wellfound' });
    const b = await run(env, 'upsert_job_connection', { ...base, notes: 'uses Google SSO' });
    expect(b.id).toBe(a.id);
    expect(b.secretRef).toBe('jobs.wellfound');
    const nv = await run(
      env,
      'record_job_connection_check',
      { id: a.id, status: 'needs_verification', nextLoginStep: 'Approve the login on the phone' },
      'mcp',
    );
    expect(nv.connection).toMatchObject({
      status: 'needs_verification',
      needsRefresh: true,
      nextLoginStep: 'Approve the login on the phone',
    });
    const needs = await run(env, 'list_job_needs_you', {});
    expect(needs.filter((n: { kind: string }) => n.kind === 'verification')).toHaveLength(1);
    expect(needs[0].resumePoint).toBe('Approve the login on the phone');
    const again = await run(
      env,
      'record_job_connection_check',
      { id: a.id, status: 'needs_verification' },
      'mcp',
    );
    expect(again.needsYou.id).toBe(nv.needsYou.id);
    const ok = await run(env, 'record_job_connection_check', { id: a.id, status: 'ok' }, 'mcp');
    expect(ok.connection).toMatchObject({
      status: 'ok',
      needsRefresh: false,
      nextLoginStep: null,
      lastOkAt: env.clock.now.toISOString(),
    });
    expect(ok.needsYou.status).toBe('resolved');
    expect(await run(env, 'list_job_needs_you', {})).toHaveLength(0);
    await run(env, 'record_job_connection_check', { id: a.id, status: 'needs_refresh' }, 'mcp');
    expect((await run(env, 'list_job_needs_you', {}))[0]).toMatchObject({
      source: 'connection',
      kind: 'login',
    });
    expect(await run(env, 'list_job_connections', {})).toHaveLength(1);
    await run(env, 'delete_job_connection', { id: a.id });
    expect(await run(env, 'list_job_connections', {})).toHaveLength(0);
    expect(
      (await fail(env, 'upsert_job_connection', { platform: '', account: 'a', executionEnv: 'e' })).field,
    ).toBe('platform');
  });
});

describe('activity, handoffs and Needs You', () => {
  it('logs actions, keeps handoffs interrupted until resolved, filters the timeline', async () => {
    const { applicationId } = await savedApplication(env, {}, 'mcp');
    const a = await run(
      env,
      'log_job_activity',
      {
        action: 'portal_check',
        outcome: 'uncertain',
        summary: 'Portal shows "processing"',
        applicationId,
        agentId: 'codex',
        resumePoint: 'Re-check the portal tomorrow',
        meaningful: true,
      },
      'mcp',
    );
    expect((await run(env, 'get_job_application', { id: applicationId })).application.lastEvent).toBe(
      'Portal shows "processing"',
    );
    const h = await run(
      env,
      'record_job_handoff',
      { summary: 'Prepared 2 applications', resumePoint: 'Submit Initech next', agentId: 'codex' },
      'mcp',
    );
    expect(h).toMatchObject({ kind: 'handoff', resumePoint: 'Submit Initech next' });
    const b = await run(env, 'get_job_briefing', {}, 'mcp');
    expect(b.interrupted.map((i: { kind: string }) => i.kind).sort()).toEqual(['handoff', 'uncertain']);
    expect(await run(env, 'list_job_activity', { unresolvedOnly: true })).toHaveLength(2);
    expect((await run(env, 'list_job_activity', { applicationId })).length).toBeGreaterThanOrEqual(2);
    expect(await run(env, 'list_job_activity', { agentId: 'nobody' })).toHaveLength(0);
    await run(env, 'resolve_job_activity', { id: h.id, resolution: 'Picked up by Codex' }, 'mcp');
    await run(env, 'resolve_job_activity', { id: a.id }, 'mcp');
    expect((await fail(env, 'resolve_job_activity', { id: a.id }, 'mcp')).code).toBe('conflict');
    expect((await run(env, 'get_job_briefing', {}, 'mcp')).interrupted).toHaveLength(0);
    expect(
      (await fail(env, 'record_job_handoff', { summary: 'x', resumePoint: '', agentId: 'c' }, 'mcp')).field,
    ).toBe('resumePoint');
  });

  it('explicit Needs You items: dedupe, resolve, undo', async () => {
    const n = await run(
      env,
      'add_job_needs_you',
      { kind: 'missing_answer', title: 'Expected CTC for Acme?' },
      'mcp',
    );
    expect(n.created).toBe(true);
    expect(
      (
        await run(
          env,
          'add_job_needs_you',
          { kind: 'missing_answer', title: 'Expected CTC for Acme?' },
          'mcp',
        )
      ).created,
    ).toBe(false);
    expect(await run(env, 'list_job_needs_you', {})).toHaveLength(1);
    await run(env, 'resolve_job_needs_you', { id: n.item.id, resolution: 'Answered 30 LPA' });
    expect(await run(env, 'list_job_needs_you', {})).toHaveLength(0);
    expect((await fail(env, 'resolve_job_needs_you', { id: n.item.id })).code).toBe('conflict');
    await undo(env);
    expect(await run(env, 'list_job_needs_you', {})).toHaveLength(1);
  });
});

describe('setup steps', () => {
  it('saved, editable, viewable checklist; the bundled guide seeds by key without overwriting edits', async () => {
    const seed = [
      {
        key: 'codex.agents_md',
        title: 'AGENTS.md snippet',
        category: 'codex',
        sortOrder: 20,
        body: 'v1',
        copy: true,
        lang: 'markdown',
      },
      {
        key: 'mcp.local.enable',
        title: 'Turn on MCP',
        category: 'general',
        sortOrder: 10,
        body: 'Settings → MCP',
      },
    ];
    expect(await run(env, 'sync_job_setup_steps', { steps: seed }, 'system')).toEqual({
      added: 2,
      updated: 0,
    });
    let list = await run(env, 'list_job_setup_steps', {});
    expect(list.steps.map((s: { key: string }) => s.key)).toEqual(['mcp.local.enable', 'codex.agents_md']);
    expect(list.steps[1]).toMatchObject({ copy: true, lang: 'markdown', source: 'seed' });
    await run(env, 'set_job_setup_step', { key: 'mcp.local.enable', done: true });
    await run(env, 'set_job_setup_step', { key: 'codex.agents_md', body: 'my own text' }, 'mcp');
    const seed2 = seed.map((s) => ({ ...s, body: `${s.body} (v2)` }));
    expect(await run(env, 'sync_job_setup_steps', { steps: seed2 }, 'system')).toEqual({
      added: 0,
      updated: 1,
    });
    list = await run(env, 'list_job_setup_steps', {});
    expect(list).toMatchObject({ done: 1, total: 2 });
    expect(list.steps[0]).toMatchObject({ body: 'Settings → MCP (v2)' });
    expect(list.steps[0].doneAt).not.toBeNull();
    expect(list.steps[1]).toMatchObject({ body: 'my own text', source: 'user' });
    await run(env, 'set_job_setup_step', {
      key: 'claude.config',
      title: 'Claude config',
      body: '```json\n{}\n```',
      sortOrder: 30,
    });
    expect((await fail(env, 'set_job_setup_step', { key: 'new.one' })).field).toBe('title');
    expect((await fail(env, 'set_job_setup_step', { key: 'Bad Key', title: 'x' })).field).toBe('key');
    await run(env, 'delete_job_setup_step', { key: 'claude.config' });
    expect((await run(env, 'list_job_setup_steps', {})).total).toBe(2);
    expect((await fail(env, 'delete_job_setup_step', { key: 'claude.config' })).code).toBe('not_found');
    expect((await run(env, 'get_job_briefing', {})).setup).toEqual({ done: 1, total: 2 });
  });
});
