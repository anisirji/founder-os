/**
 * Jobs views against a REAL in-memory app (bus + SQLite) behind a fake `window.ani` (same harness as connect.test).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindInvalidation } from '@ui/lib/query';
import { TodayView } from '@ui/pages/Jobs/views/TodayView';
import { ApplicationsView } from '@ui/pages/Jobs/views/ApplicationsView';
import { SetupSteps } from '@ui/pages/Jobs/profile/SetupSteps';
import JobsRailSection from '@ui/pages/Today/sections/jobs';
import type { TestEnv } from '../../helpers/db';
import { expectOk } from '../../helpers/db';
import { connectEnv } from '../connect/stubs';

vi.setConfig({ testTimeout: 20_000 });

let env: TestEnv;
let unbind: (() => void) | undefined;
afterEach(() => {
  unbind?.();
  env?.close();
});

function mount(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  (window as unknown as { ani: unknown }).ani = {
    run: (name: string, input: unknown) => env.bus.runRaw(name, input, { actor: 'user' }),
    on: (event: string, cb: (p: unknown) => void) => env.events.on(event as never, cb as never),
  };
  unbind = bindInvalidation(qc);
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Routes>
          <Route path="*" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const fresh = () => {
  env = connectEnv({ now: new Date('2026-12-14T03:30:00.000Z') });
};

describe('Jobs Today', () => {
  it('lists an MCP policy widening in Needs You; Approve applies it', async () => {
    fresh();
    const r = expectOk(
      await env.bus.runRaw(
        'set_job_action_permission',
        { category: 'submit', permission: { enabled: true }, agentId: 'codex' },
        { actor: 'mcp' },
      ),
    ) as { status: string };
    expect(r.status).toBe('pending_approval');
    mount(<TodayView onOpen={() => {}} />);
    const item = await screen.findByText('Codex wants to allow submitting applications');
    const li = item.closest('[data-testid="needs-you-item"]') as HTMLElement;
    expect(li).toHaveAttribute('data-source', 'approval');
    await userEvent.click(within(li).getByTestId('needs-you-approve'));
    await waitFor(async () => {
      const p = expectOk(await env.bus.run('get_job_policy', {}));
      expect(p.permissions.submit.enabled).toBe(true);
    });
    await waitFor(() =>
      expect(screen.queryByText('Codex wants to allow submitting applications')).toBeNull(),
    );
  });

  it('shows ready applications and verification items with where to resume', async () => {
    fresh();
    expectOk(await env.bus.run('create_job_application', { company: 'Acme', role: 'SRE', stage: 'ready' }));
    const c = expectOk(
      await env.bus.runRaw(
        'upsert_job_connection',
        { platform: 'naukri', account: 'alex@example.com', executionEnv: 'Codex browser' },
        { actor: 'mcp' },
      ),
    ) as { id: string };
    expectOk(
      await env.bus.runRaw(
        'record_job_connection_check',
        { id: c.id, status: 'needs_verification', resumePoint: 'Acme form, step 3', agentId: 'codex' },
        { actor: 'mcp' },
      ),
    );
    mount(<TodayView onOpen={() => {}} />);
    expect(await screen.findByText('Materials saved and frozen')).toBeInTheDocument();
    expect(await screen.findByTestId('needs-you-resume')).toHaveTextContent('Acme form, step 3');
  });
});

describe('Applications and the Home rail', () => {
  it('searches the list and changes a stage inline', async () => {
    fresh();
    expectOk(await env.bus.run('create_job_application', { company: 'Acme', role: 'SRE', stage: 'saved' }));
    expectOk(
      await env.bus.run('create_job_application', { company: 'Globex', role: 'Backend', stage: 'saved' }),
    );
    mount(<ApplicationsView onOpen={() => {}} />);
    await waitFor(() => expect(screen.getAllByTestId('job-row')).toHaveLength(2));
    await userEvent.type(screen.getByTestId('jobs-search'), 'glob');
    await waitFor(() => expect(screen.getAllByTestId('job-row')).toHaveLength(1));
    const row = screen.getByTestId('job-row');
    await userEvent.selectOptions(within(row).getByTestId('job-stage-select'), 'preparing');
    await waitFor(() => expect(screen.getByTestId('job-row')).toHaveAttribute('data-state', 'preparing'));
  });

  it('rail line counts needs-you items and replies due', async () => {
    fresh();
    expectOk(
      await env.bus.runRaw(
        'ask_profile_question',
        { question: 'Notice period?', field: 'answer:notice_period' },
        { actor: 'mcp' },
      ),
    );
    mount(<JobsRailSection />);
    expect(await screen.findByTestId('rail-jobs')).toHaveTextContent('Jobs: 1 needs you · 0 replies due');
  });
});

describe('Setup steps', () => {
  it('shows the seeded checklist with live text; ticking a step saves it', async () => {
    fresh();
    expectOk(await env.bus.runRaw('sync_job_setup_steps', {}, { actor: 'system' }));
    mount(<SetupSteps />);
    const step = await waitFor(() => {
      const el = document.querySelector('[data-testid="setup-step"][data-key="codex.agents_md"]');
      if (!el) throw new Error('not yet');
      return el as HTMLElement;
    });
    expect(within(step).getByTestId(`setup-copy-codex.agents_md`)).toBeInTheDocument();
    await userEvent.click(within(step).getByTestId('setup-step-done'));
    await waitFor(() => expect(step).toHaveAttribute('data-done', 'true'));
    const body = document.querySelector('[data-key="mcp.local.enable"] [data-testid="setup-step-body"]')!;
    expect(body.textContent).toContain('http://127.0.0.1:');
    expect(body.textContent).not.toContain('{{');
  });
});
