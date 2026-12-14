import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initAi, resetAi } from '@core/ai/runtime';
import { setChatRuntime } from '@core/chat/bus';
import { cardsForResult, entityOf, localSummary } from '@core/chat/cards';
import { decideRoute } from '@core/chat/send';
import { setConnectRuntime } from '@core/importexport/runtimePort';
import { createTestEnv, expectOk, type TestEnv } from '../../helpers/db';
import { mockFetch } from '../ai/helpers/mockFetch';

const ctx = { tz: 'Asia/Kolkata', newId: () => 'id' };
const app = {
  id: 'a1',
  company: 'Acme',
  role: 'Backend engineer',
  stage: 'ready',
  appliedAt: null,
  followUpAt: null,
  nextAction: 'Submit the application',
  nextActionDueAt: '2026-12-15T06:00:00.000Z',
};
const opp = {
  id: 'o1',
  company: 'Globex',
  role: 'Platform engineer',
  location: 'Remote (India)',
  remoteMode: 'remote',
  locationEligibility: 'unknown',
  compensation: null,
  status: 'new',
};
const needs = {
  source: 'connection',
  id: 'c1',
  kind: 'verification',
  title: 'Complete verification for linkedin (alex@example.com)',
  detail: 'Enter the emailed code',
  applicationId: null,
  resumePoint: 'Login step 2: enter the code',
  createdAt: '2026-12-14T03:00:00.000Z',
  action: 'record_job_connection_check',
};

describe('job chat cards', () => {
  it('detects application, opportunity and needs-you shapes', () => {
    expect(entityOf(app)).toBe('job');
    expect(entityOf(opp)).toBe('job_opportunity');
    expect(entityOf(needs)).toBe('job_needs_you');
  });

  it('application row links to the application detail and shows the next action', () => {
    const [c] = cardsForResult('list_job_applications', {}, [app], ctx, { mutates: false });
    expect(c).toMatchObject({
      kind: 'rows',
      entity: 'job',
      rows: [
        {
          title: 'Acme — Backend engineer',
          status: 'ready',
          href: '/jobs?app=a1',
          subtitle: 'next: Submit the application · due Tue 15 Dec',
        },
      ],
    });
    const [g] = cardsForResult('get_job_application', {}, { application: app }, ctx, { mutates: false });
    expect(g).toMatchObject({ title: 'Application', rows: [{ href: '/jobs?app=a1' }] });
  });

  it('opportunity row keeps unknowns visible', () => {
    const [c] = cardsForResult(
      'upsert_job_opportunity',
      {},
      { opportunity: opp, created: true, deduped: false },
      ctx,
      { mutates: true },
    );
    expect(c).toMatchObject({
      entity: 'job_opportunity',
      title: 'Saved opportunity',
      rows: [
        {
          title: 'Globex — Platform engineer',
          subtitle: 'Remote (India) · remote · eligibility unknown · pay unknown',
          href: '/jobs?opp=o1',
        },
      ],
    });
  });

  it('needs-you rows show where to resume', () => {
    const [c] = cardsForResult('list_job_needs_you', {}, [needs], ctx, { mutates: false });
    expect(c).toMatchObject({
      entity: 'job_needs_you',
      title: 'Needs you',
      rows: [{ subtitle: 'resume at: Login step 2: enter the code', status: 'verification', href: '/jobs' }],
    });
  });

  it('briefing → summary card with counts and the first items', () => {
    const briefing = {
      policy: { version: 3 },
      pipeline: { total: 4, byStage: { ready: 1, interview: 2, applied: 1 } },
      needsYou: [needs],
      repliesDue: [{ conversationId: 'v1' }],
      followUpsDue: [],
      claims: [],
      interrupted: [
        {
          id: 'x1',
          applicationId: 'a1',
          title: 'Submission outcome unknown: Acme — Backend engineer',
          resumePoint: 'Verify on the portal',
        },
      ],
      pendingWork: [{ ...app, applicationId: 'a1' }],
    };
    const cards = cardsForResult('get_job_briefing', {}, briefing, ctx, { mutates: false });
    expect(cards[0]).toMatchObject({
      kind: 'job_briefing',
      counts: { needsYou: 1, repliesDue: 1, ready: 1, interviews: 2, interrupted: 1, open: 1 },
      policyVersion: 3,
      href: '/jobs',
    });
    expect(cards[0]!.kind === 'job_briefing' && cards[0]!.rows.map((r) => r.status)).toEqual([
      'verification',
      'interrupted',
      'ready',
    ]);
    expect(localSummary('get_job_briefing', cards)).toBe(
      'Here is where your job search stands: 1 needs you, 1 reply due, 1 interrupted, 1 ready to submit.',
    );
  });

  it('"Continue my job search" is its own route', () => {
    const fb = { kind: 'fallback' as const, command: null, input: null };
    expect(decideRoute('Continue my job search', fb)).toEqual({ kind: 'jobs' });
    expect(decideRoute('please resume the job hunt', fb)).toEqual({ kind: 'jobs' });
    expect(decideRoute('what is a job?', fb)).toEqual({ kind: 'ai' });
  });
});

describe('"Continue my job search" without a key', () => {
  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv({ now: new Date('2026-12-14T04:00:00.000Z') });
    setChatRuntime({ bus: env.bus, db: env.db });
    setConnectRuntime({ bus: env.bus, db: env.db, sqlite: env.sqlite, events: env.events });
    initAi({ db: env.db, bus: env.bus, now: () => env.clock.now, deps: { fetch: mockFetch().fetch } });
  });
  afterEach(() => {
    resetAi();
    setChatRuntime(null);
    setConnectRuntime(null);
    env.close();
  });

  it('shows the briefing card locally', async () => {
    expectOk(await env.bus.run('create_job_application', { company: 'Acme', role: 'SRE', stage: 'ready' }));
    const out = expectOk(await env.bus.run('chat_send', { text: 'Continue my job search' }));
    expect(out.route).toBe('local');
    const t = expectOk(await env.bus.run('chat_get_thread', { id: out.threadId }));
    expect(t.messages[1]!.cards[0]).toMatchObject({ kind: 'job_briefing', counts: { ready: 1 } });
    expect(t.messages[1]!.text).toMatch(/1 ready to submit/);
  });

  it('navigate opens Jobs pages', async () => {
    const r = expectOk(await env.bus.run('navigate', { page: 'jobs', applicationId: 'a1' }));
    expect(r.path).toBe('/jobs?app=a1');
    expect(expectOk(await env.bus.run('navigate', { page: 'jobs', jobsView: 'profile' })).path).toBe(
      '/jobs?view=profile',
    );
    expect(expectOk(await env.bus.run('navigate', { page: 'goals', goalsView: 'jobs' })).path).toBe(
      '/jobs?view=applications',
    );
  });
});
