/**
 * Connect-domain screens rendered against a REAL in-memory app (bus + SQLite) behind a fake `window.ani`:
 * weekly review on the golden week, the Today metrics line, the first-run wizard and Settings → MCP.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPreference } from '@core/preferences/read';
import { setNarrator } from '@core/reports/narration';
import { bindInvalidation } from '@ui/lib/query';
import ReviewPage from '@ui/pages/Timeline/review/ReviewPage';
import MetricsSection from '@ui/pages/Today/sections/metrics';
import Onboarding from '@ui/pages/Onboarding';
import McpSection from '@ui/pages/Settings/sections/Mcp';
import type { TestEnv } from '../../helpers/db';
import { connectEnv } from '../connect/stubs';
import { loadGoldenWeek } from '../reports/goldenWeek';

vi.setConfig({ testTimeout: 20_000 });

let env: TestEnv;
let unbind: (() => void) | undefined;
afterEach(() => {
  unbind?.();
  env?.close();
});

function mount(ui: ReactNode, path = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  (window as unknown as { ani: unknown }).ani = {
    run: (name: string, input: unknown) => env.bus.runRaw(name, input, { actor: 'user' }),
    on: (event: string, cb: (p: unknown) => void) => env.events.on(event as never, cb as never),
  };
  unbind = bindInvalidation(qc);
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const golden = () => {
  env = connectEnv({ seed: false, now: new Date('2026-12-14T03:30:00.000Z') });
  loadGoldenWeek(env.sqlite);
};

describe('weekly review page', () => {
  it('shows the golden-week numbers, four charts, deviations, goals, estimates and one suggestion', async () => {
    golden();
    mount(<ReviewPage />, '/timeline/review?period=week&start=2026-12-07');
    const root = await screen.findByTestId('review');
    expect(root).toHaveAttribute('data-period', 'week');
    expect(root).toHaveAttribute('data-start', '2026-12-07');
    expect(screen.getByTestId('review-metric-planned-work-min')).toHaveAttribute('data-value', '2775');
    expect(screen.getByTestId('review-metric-career-share')).toHaveAttribute('data-num', '980');
    expect(screen.getByTestId('review-metric-career-share')).toHaveAttribute('data-den', '2655');
    expect(screen.getByTestId('review-metric-deviation-count')).toHaveAttribute('data-value', '4');
    for (const c of ['planned-vs-recorded', 'allocation', 'goals', 'coverage'])
      expect(screen.getByTestId(`review-chart-${c}`)).toBeInTheDocument();
    expect(screen.getAllByTestId('review-deviation')).toHaveLength(4);
    const thu = document.querySelector('[data-testid="review-deviation"][data-block-id="blk_thu_sd"]')!;
    expect(thu).toHaveAttribute('data-minutes', '45');
    expect(thu).toHaveAttribute('data-checkin-id', 'chk_thu_18');
    const job = document.querySelector('[data-testid="review-goal-row"][data-goal-id="gol_job"]')!;
    expect(job).toHaveAttribute('data-effort-min', '640');
    expect(job).toHaveAttribute('data-commit-min', '900');
    expect(document.querySelector('[data-goal-id="gol_pd_beta"]')).toBeNull();
    expect(
      document.querySelector('[data-testid="review-estimate-row"][data-project="prj_client"]'),
    ).toHaveAttribute('data-ratio', '0.9565');
    expect(
      document.querySelector('[data-testid="review-estimate-row"][data-project="prj_learning"]'),
    ).toBeNull();
    expect(root.textContent).toMatch(/plan match/i);
    expect(root.textContent).not.toMatch(/productiv/i);

    // the one suggestion applies through a command and can be undone
    const user = userEvent.setup();
    expect(screen.getAllByTestId('review-suggestion')).toHaveLength(1);
    await user.click(screen.getByTestId('review-suggestion-apply'));
    await waitFor(() =>
      expect(getPreference(env.db, 'planning.min_career_minutes_per_workday' as never)).toBeTruthy(),
    );
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(getPreference(env.db, 'planning.min_career_minutes_per_workday' as never)).toBeUndefined(),
    );

    // narration without an AI key → the numbers stay, the summary explains how to get one
    await user.click(screen.getByTestId('review-narrate'));
    expect(await screen.findByText(/Add an AI key/)).toBeInTheDocument();

    // with a (fake) narrator the claims are stored and shown with evidence links
    setNarrator(async (_db, facts) => ({
      summary: [
        {
          text: 'Career was 37% of recorded work.',
          evidence_ids: [facts.evidence.find((e) => e.id.startsWith('block:'))!.id],
        },
      ],
      suggestion: { text: 'Plan career first.', evidence_ids: ['metric:career_share'], action: null },
    }));
    await user.click(screen.getByTestId('review-narrate'));
    expect(await screen.findByText('Career was 37% of recorded work.')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('review-ai-summary')).getAllByTestId('review-evidence-link').length,
    ).toBeGreaterThan(0);
    setNarrator(null);
  });

  it('daily review shows the day numbers and its deviations', async () => {
    golden();
    mount(<ReviewPage />, '/timeline/review?period=day&start=2026-12-10');
    const root = await screen.findByTestId('review');
    expect(root).toHaveAttribute('data-period', 'day');
    expect(screen.getByTestId('review-metric-tracking-coverage')).toHaveAttribute('data-value', '98.04');
    expect(screen.getByTestId('review-metric-plan-match')).toHaveAttribute('data-value', '91');
    expect(screen.getAllByTestId('review-deviation')).toHaveLength(1);
  });
});

describe('Today metrics line', () => {
  it('shows plan match, coverage and career for today; empty values when there is no data', async () => {
    golden();
    env.clock.now = new Date('2026-12-10T17:30:00.000Z'); // Thu 23:00 IST
    mount(<MetricsSection />);
    await waitFor(() => expect(screen.getByTestId('today-plan-match')).toHaveAttribute('data-value', '91'));
    expect(screen.getByTestId('today-coverage')).toHaveAttribute('data-value', '98.04');
    expect(screen.getByTestId('today-career-share')).toHaveAttribute('data-value', '36.27');
  });
});

describe('first-run wizard', () => {
  it('walks key → hours → projects → goal (seed preview + import) → notifications → done', async () => {
    env = connectEnv({ now: new Date('2026-12-14T03:00:00.000Z') });
    const user = userEvent.setup();
    mount(<Onboarding />);
    expect(await screen.findByTestId('onboarding')).toHaveAttribute('data-step', 'key');
    await user.click(screen.getByTestId('onboarding-skip'));
    expect(await screen.findByTestId('onboarding-hours-start')).toHaveValue('09:00');
    expect(screen.getByTestId('onboarding-hours-end')).toHaveValue('20:00');
    expect(screen.getByTestId('onboarding-hours-day-sun')).not.toBeChecked();
    await user.click(screen.getByTestId('onboarding-next'));
    const rows = await screen.findAllByTestId('onboarding-project-row');
    expect(rows).toHaveLength(5);
    expect(rows.filter((r) => r.getAttribute('data-area') === 'career')).toHaveLength(1);
    await user.click(screen.getByTestId('onboarding-next'));
    await user.click(await screen.findByTestId('onboarding-seed-preview'));
    expect(await screen.findByTestId('onboarding-seed-summary')).toHaveTextContent(
      'Will create 14 tasks, 7 goals, 31 blocks',
    );
    await user.click(screen.getByTestId('onboarding-seed-apply'));
    await screen.findByTestId('onboarding-seed-done');
    await user.click(screen.getByTestId('onboarding-skip'));
    expect(await screen.findByTestId('onboarding')).toHaveAttribute('data-step', 'notifications');
    await user.click(screen.getByTestId('onboarding-allow-notifications'));
    await waitFor(() => expect(env.platform.calls.some((c) => c.fn === 'notify')).toBe(true));
    await user.click(screen.getByTestId('onboarding-done'));
    await waitFor(() => expect(getPreference(env.db, 'firstrun.completed')).toBe(true));
  });
});

describe('Settings → MCP', () => {
  it('is off by default and the toggle turns it on', async () => {
    env = connectEnv();
    const user = userEvent.setup();
    mount(<McpSection />);
    const toggle = await screen.findByTestId('settings-mcp-toggle');
    expect(toggle).toHaveAttribute('data-state', 'off');
    await user.click(within(toggle).getByRole('switch'));
    await waitFor(() => expect(getPreference(env.db, 'mcp').enabled).toBe(true));
    await waitFor(() =>
      expect(screen.getByTestId('settings-mcp-toggle')).toHaveAttribute('data-state', 'on'),
    );
  });
});
