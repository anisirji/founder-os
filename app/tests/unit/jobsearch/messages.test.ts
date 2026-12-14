import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { tasks } from '@core/db/schema';
import { fail, newEnv, run, type TestEnv } from './helpers';

let env: TestEnv;
beforeEach(() => (env = newEnv()));
afterEach(() => env.close());

const msg = (over: Record<string, unknown> = {}) => ({
  sourceSystem: 'gmail',
  messageId: 'm-1',
  threadId: 't-1',
  direction: 'in',
  sentAt: '2026-12-14T05:00:00Z',
  from: 'recruiter@acme.com',
  subject: 'Your application',
  summary: 'Recruiter asks for notice period and a call slot',
  details: {
    questions: ['What is your notice period?'],
    promises: ['Will share next steps after the call'],
    deadlines: [{ what: 'Reply with a call slot', dueAt: '2026-12-16T12:00:00Z' }],
  },
  ...over,
});

describe('conversations and messages', () => {
  it('imports a reply onto the application: questions, deadline → next action, follow-up closed, dedupe', async () => {
    const app = await run(env, 'create_job_application', {
      company: 'Acme',
      role: 'SDE',
      followUpAt: '2026-12-20',
    });
    const r = await run(
      env,
      'import_job_message',
      { ...msg(), applicationId: app.id, agentId: 'chatgpt' },
      'mcp',
    );
    expect(r.duplicate).toBe(false);
    expect(r.conversation).toMatchObject({
      status: 'linked',
      applicationId: app.id,
      awaiting: 'us',
      replyDueAt: '2026-12-16T12:00:00.000Z',
    });
    expect(r.message.questions).toEqual(['What is your notice period?']);
    const full = await run(env, 'get_job_application', { id: app.id });
    expect(full.application.nextAction).toBe('Reply: What is your notice period?');
    expect(full.application.nextActionDueAt).toBe('2026-12-16T12:00:00.000Z');
    expect(full.application.followUpAt).toBeNull();
    expect(env.db.select().from(tasks).where(eq(tasks.id, app.followUpTaskId)).get()?.status).toBe('dropped');
    expect(full.conversations[0].messages).toHaveLength(1);
    const dup = await run(env, 'import_job_message', { ...msg(), applicationId: app.id }, 'mcp');
    expect(dup).toMatchObject({ duplicate: true, message: { id: r.message.id } });
    // a later message on the same thread joins the conversation automatically
    const r2 = await run(
      env,
      'import_job_message',
      msg({ messageId: 'm-2', sentAt: '2026-12-14T06:00:00Z', summary: 'Thanks', details: {} }),
      'mcp',
    );
    expect(r2.conversation.id).toBe(r.conversation.id);
    expect(await run(env, 'list_job_conversations', { awaiting: 'us' })).toHaveLength(1);
    const b = await run(env, 'get_job_briefing', {});
    expect(b.repliesDue[0]).toMatchObject({ conversationId: r.conversation.id, applicationId: app.id });
    expect(b.recentUpdates.inboundMessages).toHaveLength(2);
  });

  it('an ambiguous email stays unresolved until linked, and shows in Needs You', async () => {
    const a = await run(env, 'create_job_application', { company: 'Acme', role: 'SDE' });
    const b = await run(env, 'create_job_application', { company: 'Acme', role: 'SRE' });
    const r = await run(
      env,
      'import_job_message',
      { ...msg({ threadId: 't-9', messageId: 'm-9' }), candidateApplicationIds: [a.id, b.id] },
      'mcp',
    );
    expect(r.conversation).toMatchObject({
      status: 'unresolved',
      applicationId: null,
      candidateApplicationIds: [a.id, b.id],
    });
    const needs = await run(env, 'list_job_needs_you', {});
    expect(needs.find((n: { source: string }) => n.source === 'conversation')).toMatchObject({
      id: r.conversation.id,
      action: 'link_job_conversation',
    });
    expect((await run(env, 'get_job_application', { id: a.id })).conversations).toHaveLength(0);
    // the reply policy refuses an unresolved thread
    await run(env, 'set_job_action_permission', { category: 'reply', permission: { enabled: true } });
    const chk = await run(env, 'check_action_allowed', {
      category: 'reply',
      conversationId: r.conversation.id,
    });
    expect(chk.reasons.map((x: { code: string }) => x.code)).toContain('unresolved_conversation');
    const linked = await run(
      env,
      'link_job_conversation',
      { conversationId: r.conversation.id, applicationId: b.id },
      'mcp',
    );
    expect(linked).toMatchObject({ status: 'linked', applicationId: b.id, candidateApplicationIds: [] });
    expect(
      (
        await fail(
          env,
          'link_job_conversation',
          { conversationId: r.conversation.id, applicationId: a.id },
          'mcp',
        )
      ).code,
    ).toBe('conflict');
    expect(
      (await run(env, 'list_job_needs_you', {})).filter(
        (n: { source: string }) => n.source === 'conversation',
      ),
    ).toHaveLength(0);
    expect((await run(env, 'get_job_conversation', { id: r.conversation.id })).untrusted).toBe(true);
  });

  it('outgoing messages: claim + policy before sending, sent / unknown, owner unrestricted', async () => {
    const app = await run(env, 'create_job_application', { company: 'Acme', role: 'SDE' });
    const r = await run(env, 'import_job_message', { ...msg(), applicationId: app.id }, 'mcp');
    const conv = r.conversation.id;
    const draft = await run(
      env,
      'record_outgoing_job_message',
      {
        conversationId: conv,
        category: 'reply',
        status: 'draft',
        summary: 'Notice period 30 days; free Wed 3pm',
        agentId: 'chatgpt',
      },
      'mcp',
    );
    expect(draft.message.status).toBe('draft');
    // sending needs the claim…
    expect(
      (
        await fail(
          env,
          'record_outgoing_job_message',
          { id: draft.message.id, status: 'sending', agentId: 'chatgpt' },
          'mcp',
        )
      ).message,
    ).toContain('Claim');
    await run(env, 'claim_job_task', { resource: `message:${conv}`, agentId: 'chatgpt' }, 'mcp');
    // …and the reply permission
    expect(
      (
        await fail(
          env,
          'record_outgoing_job_message',
          { id: draft.message.id, status: 'sending', agentId: 'chatgpt' },
          'mcp',
        )
      ).code,
    ).toBe('not_allowed');
    await run(env, 'set_job_action_permission', {
      category: 'reply',
      permission: { enabled: true, conditions: { allowedReplyKinds: ['scheduling'] } },
    });
    expect(
      (
        await fail(
          env,
          'record_outgoing_job_message',
          { id: draft.message.id, status: 'sending', agentId: 'chatgpt', replyKind: 'salary' },
          'mcp',
        )
      ).message,
    ).toContain('salary');
    expect(
      (
        await fail(
          env,
          'record_outgoing_job_message',
          {
            id: draft.message.id,
            status: 'sending',
            agentId: 'chatgpt',
            replyKind: 'scheduling',
            includesCommitment: true,
          },
          'mcp',
        )
      ).message,
    ).toContain('commitment');
    const sending = await run(
      env,
      'record_outgoing_job_message',
      { id: draft.message.id, status: 'sending', agentId: 'chatgpt', replyKind: 'scheduling' },
      'mcp',
    );
    expect(sending.message.status).toBe('sending');
    const unknown = await run(
      env,
      'record_outgoing_job_message',
      { id: draft.message.id, status: 'unknown', agentId: 'chatgpt' },
      'mcp',
    );
    expect(unknown.message.status).toBe('unknown');
    expect(
      (await run(env, 'get_job_briefing', {})).interrupted.map((i: { kind: string }) => i.kind),
    ).toContain('message_unknown');
    const sent = await run(
      env,
      'record_outgoing_job_message',
      { id: draft.message.id, status: 'sent', messageId: 'gm-out-1', agentId: 'chatgpt' },
      'mcp',
    );
    expect(sent.message).toMatchObject({ status: 'sent', messageId: 'gm-out-1' });
    expect(sent.conversation.awaiting).toBe('them');
    expect(
      (await fail(env, 'record_outgoing_job_message', { id: draft.message.id, status: 'sending' }, 'mcp'))
        .code,
    ).toBe('conflict');
    expect((await run(env, 'get_job_briefing', {})).interrupted).toHaveLength(0);
    // the owner records a message he sent himself without claims or permissions
    await run(env, 'set_job_action_permission', { category: 'reply', permission: { enabled: false } });
    const own = await run(env, 'record_outgoing_job_message', {
      conversationId: conv,
      category: 'reply',
      status: 'sent',
      summary: 'Sent CV',
    });
    expect(own.message.status).toBe('sent');
    expect(
      (await fail(env, 'record_outgoing_job_message', { category: 'outreach', status: 'draft' })).field,
    ).toBe('conversationId');
  });

  it('follow-up rules: wait after the last contact, max count, stop when they replied', async () => {
    await run(env, 'set_job_action_permission', { category: 'follow_up', permission: { enabled: true } });
    await run(env, 'set_job_search_preferences', {
      preferences: { followUp: { firstAfterDays: 7, minDaysBetween: 5, maxFollowUps: 1 } },
    });
    const app = await run(env, 'create_job_application', { company: 'Acme', role: 'SDE' });
    const too = await run(env, 'check_action_allowed', {
      category: 'follow_up',
      applicationId: app.id,
      agentId: 'codex',
    });
    expect(too.reasons.map((r: { code: string }) => r.code)).toEqual(['too_soon']);
    env.clock.now = new Date('2026-12-22T04:00:00Z');
    expect(
      (
        await run(env, 'check_action_allowed', {
          category: 'follow_up',
          applicationId: app.id,
          agentId: 'codex',
        })
      ).allowed,
    ).toBe(true);
    await run(env, 'claim_job_task', { resource: `message:${app.id}`, agentId: 'codex' }, 'mcp');
    const f = await run(
      env,
      'record_outgoing_job_message',
      {
        applicationId: app.id,
        category: 'follow_up',
        status: 'sent',
        sourceSystem: 'gmail',
        summary: 'Checking in',
        agentId: 'codex',
      },
      'mcp',
    );
    expect(f.conversation).toMatchObject({ applicationId: app.id, status: 'linked' });
    env.clock.now = new Date('2026-12-30T04:00:00Z');
    const max = await run(env, 'check_action_allowed', {
      category: 'follow_up',
      applicationId: app.id,
      agentId: 'codex',
    });
    expect(max.reasons.map((r: { code: string }) => r.code)).toEqual(['max_follow_ups']);
    await run(env, 'set_job_search_preferences', { preferences: { followUp: { maxFollowUps: 3 } } });
    await run(
      env,
      'import_job_message',
      msg({ messageId: 'in-2', threadId: null, sentAt: '2026-12-23T04:00:00Z', applicationId: app.id }),
      'mcp',
    );
    const replied = await run(env, 'check_action_allowed', {
      category: 'follow_up',
      applicationId: app.id,
      agentId: 'codex',
    });
    expect(replied.reasons.map((r: { code: string }) => r.code)).toContain('they_replied');
  });
});
