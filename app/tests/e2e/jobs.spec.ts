import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { launchApp, type Launched } from './launch';

let l: Launched;
test.beforeAll(async () => {
  l = await launchApp({ executablePath: process.env.ANI_E2E_EXECUTABLE || undefined });
});
test.afterAll(async () => {
  await l?.close();
});

type RunResult =
  { ok: true; data: Record<string, unknown> } | { ok: false; error: { code: string; message: string } };
const run = (name: string, input: unknown) =>
  l.page.evaluate(([n, i]) => window.ani.run(n as never, i as never), [
    name,
    input,
  ] as const) as Promise<RunResult>;
const data = async (name: string, input: unknown) => {
  const r = await run(name, input);
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
  return r.data;
};

test('résumé Markdown renders to a real PDF in the hidden window (DECISIONS §30)', async () => {
  const doc = await data('create_job_document', {
    kind: 'resume',
    title: 'Alex — Backend',
    markdown:
      '# Alex\nBackend engineer · alex@example.com\n\n## Experience\n- Built **APIs** used by 40 schools\n- Cut p95 latency by 40%\n',
  });
  const pdf = (await data('render_resume_pdf', { documentId: doc.id })) as {
    absolutePath: string;
    bytes: number;
    pdfPath: string;
  };
  expect(pdf.bytes).toBeGreaterThan(1000);
  expect(existsSync(pdf.absolutePath)).toBe(true);
  expect(readFileSync(pdf.absolutePath).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect(pdf.absolutePath.startsWith(l.dataDir)).toBe(true);
  const got = (await data('get_job_document', { id: doc.id })) as { document: { renderedPdfPath: string } };
  expect(got.document.renderedPdfPath).toBe(pdf.pdfPath);
});

test('briefing and the job tracker (now in Jobs) work on the new model', async () => {
  const app = await data('create_job_application', {
    company: 'Acme',
    role: 'Backend engineer',
    link: 'https://boards.greenhouse.io/acme/jobs/4012345',
  });
  expect(app).toMatchObject({ stage: 'applied', submissionStatus: 'submitted' });
  const dup = await data('check_job_duplicate', {
    company: 'ACME Inc',
    url: 'https://acme.com/careers?gh_jid=4012345',
  });
  expect(dup).toMatchObject({ duplicate: true, applicationId: app.id });
  const b = (await data('get_job_briefing', {})) as { pipeline: { total: number }; operatingRules: string[] };
  expect(b.pipeline.total).toBe(1);
  await l.page.getByTestId('nav-jobs').click();
  await l.page.getByTestId('jobs-view-applications').click();
  await expect(l.page.getByTestId('job-row').filter({ hasText: 'Acme' })).toHaveAttribute(
    'data-state',
    'applied',
  );
});
