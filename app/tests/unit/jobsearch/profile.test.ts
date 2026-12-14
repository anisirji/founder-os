import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jobProfileVersions } from '@core/db/tables/jobsearch';
import { fail, newEnv, run, undo, type TestEnv } from './helpers';

let env: TestEnv;
beforeEach(() => (env = newEnv()));
afterEach(() => env.close());

describe('verified profile (versioned)', () => {
  it('starts empty at version 0; each fact change is a new immutable version', async () => {
    const p0 = await run(env, 'get_job_profile', {});
    expect(p0.version).toBe(0);
    expect(p0.facts.employment).toEqual([]);

    const r1 = await run(env, 'set_profile_fact', {
      employment: {
        employer: 'Side project',
        title: 'Founder',
        startDate: '2023-04',
        highlights: ['Grew to 40 schools'],
      },
    });
    expect(r1).toMatchObject({ version: 1, section: 'employment', created: true });
    const r2 = await run(env, 'set_profile_fact', { contact: { name: 'Alex', email: 'alex@example.com' } });
    expect(r2.version).toBe(2);
    const r3 = await run(env, 'set_profile_fact', {
      employment: { id: r1.id, employer: 'Side project', title: 'Founder & CEO', startDate: '2023-04' },
    });
    expect(r3).toMatchObject({ version: 3, created: false });

    const cur = await run(env, 'get_job_profile', {});
    expect(cur.facts.employment).toHaveLength(1);
    expect(cur.facts.employment[0].title).toBe('Founder & CEO');
    expect(cur.facts.contact).toMatchObject({ name: 'Alex', email: 'alex@example.com' });
    // the old version is unchanged
    const v1 = await run(env, 'get_job_profile', { version: 1 });
    expect(v1.facts.employment[0].title).toBe('Founder');
    expect(v1.facts.contact.name).toBeUndefined();
    expect(env.db.select().from(jobProfileVersions).all()).toHaveLength(3);
  });

  it('validates facts and the one-section rule', async () => {
    expect((await fail(env, 'set_profile_fact', {})).code).toBe('validation_error');
    expect(
      (await fail(env, 'set_profile_fact', { skills: { name: 'TS' }, links: { label: 'x', url: 'y' } })).code,
    ).toBe('validation_error');
    const e = await fail(env, 'set_profile_fact', {
      employment: { employer: 'A', title: 'B', startDate: 'last year' },
    });
    expect(e.field).toBe('employment.startDate');
    expect((await fail(env, 'get_job_profile', { version: 9 })).code).toBe('not_found');
    expect((await fail(env, 'remove_profile_fact', { section: 'skills', id: 'nope' })).code).toBe(
      'not_found',
    );
  });

  it('remove and replace create versions; undo drops the newest version', async () => {
    const s = await run(env, 'set_profile_fact', { skills: { name: 'TypeScript', years: 5 } });
    await run(env, 'set_profile_fact', {
      achievements: { text: 'Cut p95 latency', metric: { value: 40, unit: '%' } },
    });
    const rm = await run(env, 'remove_profile_fact', { section: 'skills', id: s.id });
    expect(rm.version).toBe(3);
    expect((await run(env, 'get_job_profile', {})).facts.skills).toHaveLength(0);
    await undo(env);
    expect((await run(env, 'get_job_profile', {})).version).toBe(2);
    expect((await run(env, 'get_job_profile', {})).facts.skills).toHaveLength(1);

    const rep = await run(env, 'replace_job_profile', {
      facts: { skills: [{ name: 'Go' }, { name: 'SQL' }], education: [{ institution: 'VTU', degree: 'BE' }] },
      note: 'imported from résumé',
    });
    expect(rep.version).toBe(3);
    const p = await run(env, 'get_job_profile', {});
    expect(p.facts.skills.map((x: { name: string }) => x.name)).toEqual(['Go', 'SQL']);
    expect(p.facts.skills[0].id).toBeTruthy();
    expect(p.changeSummary).toBe('imported from résumé');
    const bad = await fail(env, 'replace_job_profile', { facts: { skills: [{ years: 2 }] } });
    expect(bad.field).toBe('facts.skills.0.name');
  });

  it('remove/replace need confirmation from the in-app AI', async () => {
    expect((await fail(env, 'replace_job_profile', { facts: {} }, 'ai')).code).toBe('confirmation_required');
  });
});

describe('missing-information questions', () => {
  it('asks once, answers into the answer bank, and feeds Needs You', async () => {
    const q = await run(
      env,
      'ask_profile_question',
      { question: "What's your notice period?", field: 'answer:notice_period' },
      'mcp',
    );
    expect(q.created).toBe(true);
    const again = await run(env, 'ask_profile_question', { question: 'What is your notice period' }, 'mcp');
    expect(again.created).toBe(true); // different wording → different key
    const same = await run(env, 'ask_profile_question', { question: 'whats your notice period?' }, 'mcp');
    expect(same).toMatchObject({ created: false, question: { id: q.question.id } });

    const needs = await run(env, 'list_job_needs_you', {});
    expect(needs.filter((n: { source: string }) => n.source === 'question')).toHaveLength(2);
    expect(needs.find((n: { id: string }) => n.id === q.question.id).kind).toBe('missing_answer');

    expect((await fail(env, 'resolve_profile_question', { id: q.question.id })).field).toBe('answer');
    const r = await run(env, 'resolve_profile_question', {
      id: q.question.id,
      answer: '30 days',
      category: 'notice_period',
    });
    expect(r.answerId).toBeTruthy();
    const bank = await run(env, 'list_job_answers', {});
    expect(bank).toHaveLength(1);
    expect(bank[0]).toMatchObject({ answer: '30 days', category: 'notice_period' });
    expect(bank[0].lastConfirmedAt).toBe(env.clock.now.toISOString());
    expect((await fail(env, 'resolve_profile_question', { id: q.question.id, answer: 'x' })).code).toBe(
      'conflict',
    );
    expect(await run(env, 'list_profile_questions', {})).toHaveLength(1);
    await run(env, 'resolve_profile_question', { id: again.question.id, status: 'dismissed' });
    expect(await run(env, 'list_profile_questions', {})).toHaveLength(0);
    expect(await run(env, 'list_profile_questions', { status: 'all' })).toHaveLength(2);
  });
});

describe('answer bank', () => {
  it('upserts by question, confirms, searches, deletes and undoes', async () => {
    const a = await run(env, 'upsert_job_answer', {
      question: 'Are you authorised to work in India?',
      answer: 'Yes, Indian citizen',
      category: 'work_authorization',
      source: 'owner, chat 2026-12-14',
    });
    expect(a.lastConfirmedAt).toBeNull();
    const b = await run(env, 'upsert_job_answer', {
      question: 'are you authorised to work in india',
      answer: 'Yes',
      source: 'owner',
      confirmed: true,
    });
    expect(b.id).toBe(a.id);
    expect(b.answer).toBe('Yes');
    expect(b.lastConfirmedAt).not.toBeNull();
    env.clock.now = new Date('2026-12-20T00:00:00Z');
    expect((await run(env, 'confirm_job_answer', { id: a.id })).lastConfirmedAt).toBe(
      '2026-12-20T00:00:00.000Z',
    );
    expect(await run(env, 'list_job_answers', { search: 'india' })).toHaveLength(1);
    expect(await run(env, 'list_job_answers', { category: 'compensation' })).toHaveLength(0);
    expect((await fail(env, 'upsert_job_answer', { question: 'q', answer: '', source: 's' })).field).toBe(
      'answer',
    );
    expect((await fail(env, 'upsert_job_answer', { question: 'q', answer: 'a' })).field).toBe('source');
    await run(env, 'delete_job_answer', { id: a.id });
    expect(await run(env, 'list_job_answers', {})).toHaveLength(0);
    await undo(env);
    expect(await run(env, 'list_job_answers', {})).toHaveLength(1);
  });
});
