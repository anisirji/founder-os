import { describe, expect, it } from 'vitest';
import {
  diffJson,
  documentLineages,
  filterApplications,
  frozenState,
  groupByColumn,
  lastContactByApplication,
  railLine,
  todayModel,
} from '@ui/pages/Jobs/model';
import { fromForm, itemTitle, toFormValue } from '@ui/pages/Jobs/profile/fields';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const app = (o: Record<string, unknown>): any => ({
  id: 'a',
  company: 'Acme',
  role: 'Backend',
  stage: 'applied',
  nextAction: null,
  nextActionDueAt: null,
  notes: null,
  ...o,
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const doc = (o: Record<string, unknown>): any => ({
  id: 'd',
  lineageId: 'L',
  version: 1,
  kind: 'resume',
  title: 'CV',
  lockedAt: null,
  lockedBySubmissionId: null,
  ...o,
});

describe('Jobs view model', () => {
  it('filters by open/closed/stage and searches company, role and next action', () => {
    const rows = [
      app({ id: '1', company: 'Acme' }),
      app({ id: '2', company: 'Globex', stage: 'rejected' }),
      app({ id: '3', company: 'Initech', stage: 'ready', nextAction: 'Submit portal form' }),
    ];
    expect(filterApplications(rows, {}).map((r) => r.id)).toEqual(['1', '3']);
    expect(filterApplications(rows, { stage: 'all' })).toHaveLength(3);
    expect(filterApplications(rows, { stage: 'ready' }).map((r) => r.id)).toEqual(['3']);
    expect(filterApplications(rows, { search: 'portal' }).map((r) => r.id)).toEqual(['3']);
  });

  it('groups the board by stage, folding rejected/withdrawn into Closed', () => {
    const g = groupByColumn([
      app({ id: '1' }),
      app({ id: '2', stage: 'withdrawn' }),
      app({ id: '3', stage: 'saved' }),
    ]);
    expect(g.get('applied')!.map((r) => r.id)).toEqual(['1']);
    expect(g.get('closed')!.map((r) => r.id)).toEqual(['2']);
    expect(g.get('saved')!.map((r) => r.id)).toEqual(['3']);
  });

  it('last contact = newest linked conversation message', () => {
    const m = lastContactByApplication([
      { applicationId: 'a', lastMessageAt: '2026-12-10T00:00:00Z' },
      { applicationId: 'a', lastMessageAt: '2026-12-12T00:00:00Z' },
      { applicationId: null, lastMessageAt: '2026-12-13T00:00:00Z' },
    ] as never);
    expect(m.get('a')).toBe('2026-12-12T00:00:00Z');
    expect(m.size).toBe(1);
  });

  it('documents group by lineage (newest version first) and know when they were sent', () => {
    const v1 = doc({ id: 'v1', version: 1, lockedAt: '2026-12-01T00:00:00Z', lockedBySubmissionId: 's1' });
    const v2 = doc({ id: 'v2', version: 2 });
    const cover = doc({ id: 'c', lineageId: 'C', kind: 'cover_letter', title: 'Cover' });
    const [first, second] = documentLineages([cover, v1, v2]);
    expect(first!.versions.map((d) => d.id)).toEqual(['v2', 'v1']);
    expect(second!.kind).toBe('cover_letter');
    const sent = [{ id: 's1', status: 'confirmed', completedAt: '2026-12-02T09:00:00Z', attemptedAt: null }];
    expect(frozenState(v1, sent as never)).toEqual({ sent: true, at: '2026-12-02T09:00:00Z' });
    const prepared = [{ id: 's1', status: 'prepared', completedAt: null, attemptedAt: null }];
    expect(frozenState(v1, prepared as never)).toEqual({ sent: false, at: '2026-12-01T00:00:00Z' });
    expect(frozenState(v2, sent as never)).toBeNull();
  });

  it('diffs versions by item id and by field', () => {
    const a = {
      contact: { name: 'Alex' },
      skills: [
        { id: 's1', name: 'Go' },
        { id: 's2', name: 'TS' },
      ],
    };
    const b = {
      contact: { name: 'Alex K' },
      skills: [
        { id: 's2', name: 'TypeScript' },
        { id: 's3', name: 'SQL' },
      ],
    };
    expect(diffJson(a, b)).toEqual([
      { path: 'contact.name', op: 'changed', before: 'Alex', after: 'Alex K' },
      { path: 'skills[Go]', op: 'removed', before: 'Go', after: null },
      { path: 'skills[TypeScript].name', op: 'changed', before: 'TS', after: 'TypeScript' },
      { path: 'skills[SQL]', op: 'added', before: null, after: 'SQL' },
    ]);
    expect(diffJson({ x: 1 }, { x: 1 })).toEqual([]);
  });

  it('Jobs Today: ready, interviews, follow-ups (no duplicates) and the rail line', () => {
    const now = '2026-12-14T04:00:00.000Z';
    const briefing = {
      needsYou: [{ id: 'n' }],
      repliesDue: [{ conversationId: 'c1' }, { conversationId: 'c2' }],
      followUpsDue: [{ applicationId: 'f', company: 'F', role: 'r', followUpAt: '2026-12-14T10:00:00.000Z' }],
      interrupted: [],
      claims: [],
    } as never;
    const m = todayModel(
      briefing,
      [
        app({ id: 'r', stage: 'ready' }),
        app({ id: 'i', stage: 'interview', nextActionDueAt: '2026-12-14T09:00:00.000Z' }),
        app({ id: 'f', nextActionDueAt: '2026-12-14T08:00:00.000Z' }),
        app({ id: 'n2', nextAction: 'Send portfolio', nextActionDueAt: '2026-12-14T11:00:00.000Z' }),
        app({ id: 'later', nextActionDueAt: '2026-12-20T11:00:00.000Z' }),
      ],
      now,
    );
    expect(m.ready.map((a) => a.id)).toEqual(['r']);
    expect(m.interviews.map((a) => a.id)).toEqual(['i']);
    expect(m.followUps.map((f) => [f.applicationId, f.what])).toEqual([
      ['f', 'Follow up'],
      ['n2', 'Send portfolio'],
    ]);
    expect(railLine(briefing)).toBe('Jobs: 1 needs you · 2 replies due');
    expect(railLine({ needsYou: [], repliesDue: [{}] } as never)).toBe('Jobs: 0 need you · 1 reply due');
  });
});

describe('profile section forms', () => {
  it('round-trips lines, csv, numbers and empty optionals', () => {
    expect(toFormValue('lines', ['a', 'b'])).toBe('a\nb');
    expect(toFormValue('csv', ['go', 'ts'])).toBe('go, ts');
    expect(
      fromForm('projects', {
        name: 'Personal',
        tech: 'ts, react',
        highlights: 'Shipped\n\n Grew 40% ',
        url: '',
      }),
    ).toMatchObject({
      name: 'Personal',
      tech: ['ts', 'react'],
      highlights: ['Shipped', 'Grew 40%'],
      url: null,
    });
    expect(fromForm('skills', { name: 'Go', years: '3' })).toMatchObject({
      name: 'Go',
      years: 3,
      category: null,
    });
    expect(fromForm('employment', { employer: '' }).employer).toBe('');
    expect(itemTitle('employment', { employer: 'Acme', title: 'Eng', startDate: '2022-01' })).toEqual({
      title: 'Eng · Acme',
      sub: '2022-01 – now',
    });
  });
});
