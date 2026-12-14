import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setConnectRuntime } from '@core/importexport/runtimePort';
import { markdownToHtml, renderResumeHtml } from '@core/jobsearch/markdown';
import { setResumePdfRenderer } from '@core/jobsearch/pdfPort';
import { memoryPlatform, setPlatform } from '@core/platform';
import { fail, newEnv, run, savedApplication, undo, type TestEnv } from './helpers';

let env: TestEnv;
const dataDir = resolve(__dirname, '../../../.tmp/jobsearch-test');
beforeEach(() => {
  env = newEnv();
  const p = memoryPlatform();
  setPlatform({
    ...p,
    paths: { userData: dataDir, attachments: join(dataDir, 'attachments'), backups: join(dataDir, 'b') },
  });
  setConnectRuntime({ bus: env.bus, db: env.db, sqlite: env.sqlite, events: env.events });
});
afterEach(() => {
  setConnectRuntime(null);
  setResumePdfRenderer(null);
  rmSync(dataDir, { recursive: true, force: true });
  env.close();
});

const RESUME =
  '# Alex\nFull-stack engineer · alex@example.com\n\n## Experience\n- Built **APIs** for 40 schools\n';

async function enableSubmit(limit = 5) {
  await run(env, 'set_job_action_permission', {
    category: 'submit',
    permission: { enabled: true, dailyLimit: limit },
  });
  await run(env, 'set_job_search_preferences', {
    preferences: { compensation: { minimum: 2_500_000, currency: 'INR' }, roleFamilies: ['backend'] },
  });
}

async function prepared(actor: 'mcp' | 'user' = 'mcp') {
  const { applicationId, opportunityId } = await savedApplication(
    env,
    { jobDescription: 'We need a backend engineer.' },
    actor,
  );
  const resume = await run(
    env,
    'create_job_document',
    { kind: 'resume', title: 'Alex — Acme', markdown: RESUME, applicationId },
    actor,
  );
  const cover = await run(
    env,
    'create_job_document',
    { kind: 'cover_letter', title: 'Cover', markdown: 'Dear Acme,', applicationId },
    actor,
  );
  const sub = await run(
    env,
    'prepare_job_submission',
    {
      applicationId,
      materials: {
        resumeDocumentId: resume.id,
        coverLetterDocumentId: cover.id,
        answers: [{ question: 'Notice period?', answer: '30 days' }],
      },
      agentId: 'codex',
    },
    actor,
  );
  return { applicationId, opportunityId, resume, cover, sub };
}

describe('claims', () => {
  it('one executor: claim, conflicting claim, renew, release, lease expiry', async () => {
    const c = await run(
      env,
      'claim_job_task',
      { resource: 'submission:A1', agentId: 'codex', leaseSeconds: 600 },
      'mcp',
    );
    expect(c.renewed).toBe(false);
    const clash = await fail(env, 'claim_job_task', { resource: 'submission:A1', agentId: 'chatgpt' }, 'mcp');
    expect(clash.code).toBe('conflict');
    expect(clash.message).toContain('codex');
    const again = await run(
      env,
      'claim_job_task',
      { resource: 'submission:A1', agentId: 'codex', leaseSeconds: 900 },
      'mcp',
    );
    expect(again).toMatchObject({ renewed: true, claim: { id: c.claim.id } });
    expect(
      (await fail(env, 'renew_job_claim', { claimId: c.claim.id, agentId: 'chatgpt' }, 'mcp')).code,
    ).toBe('conflict');
    env.clock.now = new Date(env.clock.now.getTime() + 300_000);
    const renewed = await run(
      env,
      'renew_job_claim',
      { claimId: c.claim.id, agentId: 'codex', leaseSeconds: 60 },
      'mcp',
    );
    expect(renewed.expiresAt).toBe(new Date(env.clock.now.getTime() + 60_000).toISOString());
    expect(await run(env, 'list_job_claims', {})).toHaveLength(1);
    // the lease runs out: another agent may claim; the old one cannot renew
    env.clock.now = new Date(env.clock.now.getTime() + 61_000);
    expect(await run(env, 'list_job_claims', {})).toHaveLength(0);
    expect(
      (await fail(env, 'renew_job_claim', { claimId: c.claim.id, agentId: 'codex' }, 'mcp')).message,
    ).toContain('expired');
    const taken = await run(env, 'claim_job_task', { resource: 'submission:A1', agentId: 'chatgpt' }, 'mcp');
    expect(taken.renewed).toBe(false);
    const hist = await run(env, 'list_job_claims', { activeOnly: false });
    expect(hist.find((h: { id: string }) => h.id === c.claim.id)).toMatchObject({
      releaseReason: 'expired',
      active: false,
    });
    expect(
      (await fail(env, 'release_job_claim', { claimId: taken.claim.id, agentId: 'codex' }, 'mcp')).code,
    ).toBe('conflict');
    await run(
      env,
      'release_job_claim',
      { claimId: taken.claim.id, agentId: 'chatgpt', reason: 'completed' },
      'mcp',
    );
    expect(
      (await fail(env, 'release_job_claim', { claimId: taken.claim.id, agentId: 'chatgpt' }, 'mcp')).code,
    ).toBe('conflict');
    expect((await fail(env, 'claim_job_task', { resource: 'bad resource', agentId: 'x' }, 'mcp')).field).toBe(
      'resource',
    );
    expect(
      (await fail(env, 'claim_job_task', { resource: 'submission:A2', agentId: 'x', leaseSeconds: 5 }, 'mcp'))
        .field,
    ).toBe('leaseSeconds');
  });

  it('the owner can release a stuck claim', async () => {
    const c = await run(env, 'claim_job_task', { resource: 'message:C1', agentId: 'codex' }, 'mcp');
    await run(env, 'release_job_claim', { claimId: c.claim.id });
    expect(await run(env, 'list_job_claims', {})).toHaveLength(0);
  });
});

describe('documents', () => {
  it('records profile version + JD snapshot; edits in place until submitted, then new versions', async () => {
    await run(env, 'set_profile_fact', { skills: { name: 'Node.js' } });
    const { applicationId, resume, sub } = await prepared();
    expect(resume).toMatchObject({ version: 1, lineageId: resume.id, profileVersion: 1 });
    expect(resume.jdSnapshotId).toBeTruthy();
    expect(sub).toMatchObject({
      status: 'prepared',
      profileVersion: 1,
      jdSnapshotId: resume.jdSnapshotId,
      attempt: 1,
    });
    const locked = await run(env, 'get_job_document', { id: resume.id });
    expect(locked.document.lockedBySubmissionId).toBe(sub.id);
    // a later edit never changes what the employer received
    const edit = await run(env, 'update_job_document', { id: resume.id, markdown: '# Alex v2' }, 'mcp');
    expect(edit).toMatchObject({
      newVersion: true,
      document: { version: 2, previousId: resume.id, lineageId: resume.id },
    });
    expect((await run(env, 'get_job_document', { id: resume.id })).document.markdown).toBe(RESUME);
    expect((await run(env, 'get_job_document', { id: resume.id })).versions).toHaveLength(2);
    expect((await fail(env, 'delete_job_document', { id: resume.id })).code).toBe('conflict');
    // an unsubmitted draft is edited in place and can be deleted
    const v2 = await run(env, 'update_job_document', { id: edit.document.id, markdown: '# Alex v2.1' });
    expect(v2).toMatchObject({
      newVersion: false,
      document: { id: edit.document.id, markdown: '# Alex v2.1' },
    });
    expect(await run(env, 'list_job_documents', { applicationId })).toHaveLength(3);
    expect(
      (await run(env, 'list_job_documents', { applicationId, lockedOnly: true })).every(
        (d: { markdown: unknown }) => d.markdown === null,
      ),
    ).toBe(true);
    await run(env, 'delete_job_document', { id: edit.document.id });
    expect(await run(env, 'list_job_documents', { applicationId })).toHaveLength(2);
    expect((await fail(env, 'create_job_document', { kind: 'resume', title: 't', markdown: '' })).field).toBe(
      'markdown',
    );
    expect(
      (
        await fail(env, 'create_job_document', {
          kind: 'resume',
          title: 't',
          markdown: 'x',
          profileVersion: 9,
        })
      ).code,
    ).toBe('not_found');
  });

  it('render_resume_pdf writes the PDF via the renderer port and keeps a submitted PDF', async () => {
    const htmls: string[] = [];
    setResumePdfRenderer(async (html) => {
      htmls.push(html);
      return new TextEncoder().encode(`%PDF-1.7 fake ${htmls.length}`);
    });
    const d = await run(env, 'create_job_document', { kind: 'resume', title: 'Alex <CV>', markdown: RESUME });
    const r = await run(env, 'render_resume_pdf', { documentId: d.id }, 'mcp');
    expect(r).toMatchObject({ reused: false, pdfPath: `jobs/documents/${d.id}-v1.pdf` });
    expect(readFileSync(r.absolutePath, 'utf8')).toBe('%PDF-1.7 fake 1');
    expect(htmls[0]).toContain('<h2>Experience</h2>');
    expect(htmls[0]).toContain('<title>Alex &lt;CV&gt;</title>');
    expect((await run(env, 'get_job_document', { id: d.id })).document.renderedPdfPath).toBe(r.pdfPath);
    expect((await run(env, 'render_resume_pdf', { documentId: d.id })).reused).toBe(true);
    // editing the draft clears the stale PDF
    await run(env, 'update_job_document', { id: d.id, markdown: '# New' });
    expect((await run(env, 'get_job_document', { id: d.id })).document.renderedPdfPath).toBeNull();
    const r2 = await run(env, 'render_resume_pdf', { documentId: d.id });
    expect(r2.reused).toBe(false);
    // a submitted document keeps its PDF even with force
    const { resume } = await prepared('user');
    const first = await run(env, 'render_resume_pdf', { documentId: resume.id });
    const forced = await run(env, 'render_resume_pdf', { documentId: resume.id, force: true });
    expect(forced).toMatchObject({ reused: true, pdfPath: first.pdfPath });
    setResumePdfRenderer(null);
    const d3 = await run(env, 'create_job_document', { kind: 'resume', title: 'x', markdown: '# x' });
    expect((await fail(env, 'render_resume_pdf', { documentId: d3.id })).code).toBe('unavailable');
  });

  it('uploads PDF/DOCX files (bytes or base64) as versioned documents', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4 owner résumé');
    const up = await run(env, 'upload_job_document', {
      kind: 'resume',
      title: 'Owner CV',
      fileName: 'cv.pdf',
      bytes: pdf,
    });
    expect(up).toMatchObject({ format: 'pdf', version: 1, fileName: 'cv.pdf' });
    expect(existsSync(join(dataDir, 'attachments', up.filePath))).toBe(true);
    const v2 = await run(
      env,
      'upload_job_document',
      {
        kind: 'resume',
        title: 'Owner CV',
        fileName: 'cv2.pdf',
        contentBase64: Buffer.from('%PDF-1.4 v2').toString('base64'),
        previousId: up.id,
      },
      'mcp',
    );
    expect(v2).toMatchObject({ version: 2, lineageId: up.id });
    expect(
      (
        await fail(env, 'upload_job_document', {
          kind: 'resume',
          title: 'x',
          fileName: 'cv.pdf',
          bytes: new Uint8Array([1, 2]),
        })
      ).field,
    ).toBe('bytes');
    expect(
      (await fail(env, 'upload_job_document', { kind: 'resume', title: 'x', fileName: 'cv.exe', bytes: pdf }))
        .field,
    ).toBe('fileName');
    expect((await fail(env, 'update_job_document', { id: up.id, markdown: '# x' })).field).toBe('markdown');
  });

  it('markdown renderer escapes HTML and keeps only safe links', () => {
    const html = markdownToHtml(
      '# T\n<script>x</script> [me](https://ani.dev) [bad](javascript:alert(1)) *it* `c<d`\n\n1. one\n2. two\n   - nested\n- b',
    );
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<a href="https://ani.dev">me</a>');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('<em>it</em>');
    expect(html).toContain('<code>c&lt;d</code>');
    expect(html).toMatch(
      /<ol>\n<li>one\n<\/li>\n<li>two\n<ul>\n<li>nested\n<\/li>\n<\/ul>\n<\/li>\n<\/ol>\n<ul>\n<li>b\n<\/li>\n<\/ul>/,
    );
    expect(renderResumeHtml('x', 't')).toContain("default-src 'none'");
  });
});

describe('submissions', () => {
  it('save → claim → start → confirmed (with evidence) → applied + goal progress; claim released', async () => {
    const goal = (
      await run(env, 'create_goal', { title: 'Apps', kind: 'numeric', targetValue: 10, unit: 'applications' })
    ).id;
    await enableSubmit();
    const { applicationId, sub } = await prepared();
    expect((await run(env, 'get_job_application', { id: applicationId })).application.stage).toBe('ready');
    // no claim → refused
    expect(
      (await fail(env, 'start_job_submission', { submissionId: sub.id, agentId: 'codex' }, 'mcp')).message,
    ).toContain('Claim');
    await run(env, 'claim_job_task', { resource: `submission:${applicationId}`, agentId: 'chatgpt' }, 'mcp');
    expect(
      (await fail(env, 'start_job_submission', { submissionId: sub.id, agentId: 'codex' }, 'mcp')).message,
    ).toContain('chatgpt');
    const cl = (await run(env, 'list_job_claims', {}))[0];
    await run(env, 'release_job_claim', { claimId: cl.id, agentId: 'chatgpt' }, 'mcp');
    await run(env, 'claim_job_task', { resource: `submission:${applicationId}`, agentId: 'codex' }, 'mcp');
    const started = await run(env, 'start_job_submission', { submissionId: sub.id, agentId: 'codex' }, 'mcp');
    expect(started.status).toBe('attempting');
    expect((await run(env, 'get_job_application', { id: applicationId })).application.submissionStatus).toBe(
      'in_progress',
    );
    // confirmed needs evidence
    expect(
      (
        await fail(
          env,
          'record_submission_result',
          { submissionId: sub.id, outcome: 'confirmed', agentId: 'codex' },
          'mcp',
        )
      ).field,
    ).toBe('confirmation');
    const res = await run(
      env,
      'record_submission_result',
      {
        submissionId: sub.id,
        outcome: 'confirmed',
        confirmation: 'Application #A-778',
        agentId: 'codex',
        evidence: [{ kind: 'screenshot', ref: 'jobs/evidence/acme.png' }],
      },
      'mcp',
    );
    expect(res.submission).toMatchObject({ status: 'confirmed', confirmation: 'Application #A-778' });
    expect(res.application).toMatchObject({ stage: 'applied', submissionStatus: 'submitted' });
    expect(res.progressLogged).toBe(1);
    expect(
      env.db
        .select()
        .from((await import('@core/db/schema')).goals)
        .all()
        .find((g) => g.id === goal)!.currentValue,
    ).toBe(1);
    expect(await run(env, 'list_job_claims', {})).toHaveLength(0);
    // the full record shows exactly what was sent
    const full = await run(env, 'get_job_application', { id: applicationId });
    expect(full.submissions[0].answers).toEqual([
      { question: 'Notice period?', answer: '30 days', answerId: null },
    ]);
    expect(full.documents.filter((d: { lockedAt: string | null }) => d.lockedAt)).toHaveLength(2);
    expect(full.application.evidence.map((e: { kind: string }) => e.kind)).toEqual([
      'screenshot',
      'confirmation',
    ]);
    // no second submission
    expect(
      (
        await fail(env, 'prepare_job_submission', {
          applicationId,
          materials: { resumeDocumentId: full.submissions[0].resumeDocumentId },
        })
      ).code,
    ).toBe('conflict');
    expect(
      (
        await run(env, 'check_action_allowed', { category: 'submit', applicationId, agentId: 'codex' })
      ).reasons.map((r: { code: string }) => r.code),
    ).toContain('already_submitted');
    expect((await run(env, 'get_job_briefing', {})).interrupted).toHaveLength(0);
  });

  it('a browser failure after Submit records "unknown": no retry until verified; it is an interrupted item', async () => {
    await enableSubmit();
    const { applicationId, sub, resume } = await prepared();
    await run(env, 'claim_job_task', { resource: `submission:${applicationId}`, agentId: 'codex' }, 'mcp');
    await run(env, 'start_job_submission', { submissionId: sub.id, agentId: 'codex' }, 'mcp');
    const u = await run(
      env,
      'record_submission_result',
      { submissionId: sub.id, outcome: 'unknown', note: 'Browser crashed after Submit', agentId: 'codex' },
      'mcp',
    );
    expect(u.application).toMatchObject({ submissionStatus: 'unknown' });
    expect(u.application.nextAction).toContain('Verify');
    expect(
      (
        await fail(env, 'prepare_job_submission', {
          applicationId,
          materials: { resumeDocumentId: resume.id },
        })
      ).message,
    ).toContain('unknown');
    const check = await run(
      env,
      'check_action_allowed',
      { category: 'submit', applicationId, agentId: 'codex' },
      'mcp',
    );
    expect(check.allowed).toBe(false);
    expect(check.reasons.map((r: { code: string }) => r.code)).toContain('outcome_unknown');
    const b = await run(env, 'get_job_briefing', {}, 'mcp');
    expect(b.interrupted.map((i: { kind: string }) => i.kind)).toContain('submission_unknown');
    expect(b.needsYou.map((n: { kind: string }) => n.kind)).toContain('verify_submission');
    // verified later: it did go through
    const v = await run(
      env,
      'record_submission_result',
      {
        submissionId: sub.id,
        outcome: 'confirmed',
        evidence: [{ kind: 'email', ref: 'gmail:abc' }],
        agentId: 'codex',
      },
      'mcp',
    );
    expect(v.application.submissionStatus).toBe('submitted');
    const b2 = await run(env, 'get_job_briefing', {}, 'mcp');
    expect(b2.interrupted).toHaveLength(0);
    expect(b2.needsYou.filter((n: { kind: string }) => n.kind === 'verify_submission')).toHaveLength(0);
  });

  it('an attempt whose claim expired without a result is interrupted; failed allows a new attempt', async () => {
    await enableSubmit();
    const { applicationId, sub, resume } = await prepared();
    await run(
      env,
      'claim_job_task',
      { resource: `submission:${applicationId}`, agentId: 'codex', leaseSeconds: 60 },
      'mcp',
    );
    await run(env, 'start_job_submission', { submissionId: sub.id, agentId: 'codex' }, 'mcp');
    expect((await run(env, 'get_job_briefing', {})).interrupted).toHaveLength(0);
    env.clock.now = new Date(env.clock.now.getTime() + 120_000);
    expect((await run(env, 'get_job_briefing', {})).interrupted[0]).toMatchObject({
      kind: 'submission_attempt',
      applicationId,
    });
    await run(env, 'record_submission_result', {
      submissionId: sub.id,
      outcome: 'failed',
      note: 'Form error',
    });
    const again = await run(
      env,
      'prepare_job_submission',
      { applicationId, materials: { resumeDocumentId: resume.id } },
      'mcp',
    );
    expect(again.attempt).toBe(2);
  });

  it('start is refused when the policy does not allow it (permission off / limit reached)', async () => {
    const { applicationId, sub } = await prepared();
    await run(env, 'claim_job_task', { resource: `submission:${applicationId}`, agentId: 'codex' }, 'mcp');
    const off = await fail(env, 'start_job_submission', { submissionId: sub.id, agentId: 'codex' }, 'mcp');
    expect(off.code).toBe('not_allowed');
    expect(off.message).toContain('permission is off');
    await enableSubmit(0);
    expect(
      (await fail(env, 'start_job_submission', { submissionId: sub.id, agentId: 'codex' }, 'mcp')).message,
    ).toContain('Daily limit');
    // the owner (actor user) is not limited by the AI policy
    expect((await run(env, 'start_job_submission', { submissionId: sub.id })).status).toBe('attempting');
    expect((await fail(env, 'start_job_submission', { submissionId: sub.id })).code).toBe('conflict');
  });

  it('undo of a preparation unlocks the documents again', async () => {
    const { resume, sub } = await prepared('user');
    expect(sub.status).toBe('prepared');
    await undo(env);
    expect((await run(env, 'get_job_document', { id: resume.id })).document.lockedAt).toBeNull();
  });
});
