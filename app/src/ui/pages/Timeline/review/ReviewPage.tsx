import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import {
  AiSummary,
  Allocation6040,
  CoverageChart,
  DayProjectBars,
  DeviationList,
  GoalEffortVsResult,
  HeadlineStatTiles,
  PlannedVsRecorded,
  SuggestionCard,
  fmtMinutes,
  fmtPct,
  type ApplyState,
  type EvidenceRef,
  type SuggestedChange,
  type SummaryState,
} from '../../../components/reports';
import { Button } from '../../../components/ui/button';
import { PageFrame } from '../../../components/PagePlaceholder';
import { toast } from '../../../components/toast';
import { useProjects } from '../../../hooks/projects';
import { runByName, useWeekReview } from '../../../hooks/reports';
import { run } from '../../../lib/ani';
import { addDays, fmtRangeLabel, mondayOf } from './dates';
import { EvidenceDrawer } from './EvidenceDrawer';
import * as vm from './viewModels';

type Ratio = { num: number; den: number; pct: number } | null;

function Metric({
  name,
  label,
  value,
  ratio,
}: {
  name: string;
  label: string;
  value: number | null;
  ratio?: Ratio;
}) {
  const shown = ratio !== undefined ? fmtPct(ratio ? ratio.num / ratio.den : null) : fmtMinutes(value ?? 0);
  return (
    <div
      data-testid={`review-metric-${name}`}
      data-value={ratio !== undefined ? (ratio ? String(ratio.pct) : '') : String(value ?? '')}
      {...(ratio ? { 'data-num': String(ratio.num), 'data-den': String(ratio.den) } : {})}
      className="flex flex-col rounded-lg border bg-card px-3 py-2"
    >
      <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="text-sm font-medium tabular-nums">{shown}</span>
    </div>
  );
}

/** Timeline → Week → Review (SPEC §12.6) and the daily review: numbers from code, words from AI. */
export default function ReviewPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const period = params.get('period') === 'day' ? 'day' : 'week';
  const start = params.get('start') ?? undefined;
  const q = useWeekReview(period, start);
  const projects = vm.projectMetas(useProjects({ includeArchived: true }).data);
  const [evidence, setEvidence] = useState<EvidenceRef | null>(null);
  const [summaryState, setSummaryState] = useState<SummaryState | null>(null);
  const [summaryNote, setSummaryNote] = useState<string | undefined>(undefined);
  const [apply, setApply] = useState<{ state: ApplyState; undo?: string | null; error?: string }>({
    state: 'idle',
  });

  const go = (p: 'day' | 'week', s: string) => {
    setApply({ state: 'idle' });
    setParams({ period: p, start: p === 'week' ? mondayOf(s) : s });
  };

  if (q.isError)
    return (
      <PageFrame title="Review">
        <p className="text-sm text-muted-foreground">{q.error.message}</p>
      </PageFrame>
    );
  const r = q.data;
  if (!r)
    return (
      <PageFrame title="Review">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </PageFrame>
    );

  const m = r.metrics;
  const stats = vm.headline(m);
  const devs = vm.deviations(r.report.deviations);
  const review = r.review;

  async function narrate() {
    setSummaryState('loading');
    const res = await runByName('narrate_review', { period: r!.period, start: r!.start });
    if (!res.ok) {
      const quiet = res.error.code === 'unknown_command' || res.error.code === 'needs_key';
      setSummaryState(quiet ? 'unavailable' : 'error');
      setSummaryNote(
        res.error.code === 'needs_key'
          ? 'Add an AI key in Settings → AI to get a written review. The numbers above are complete without it.'
          : res.error.code === 'unknown_command'
            ? 'AI narration is not available yet. The numbers above are complete without it.'
            : undefined,
      );
      if (!quiet) toast(res.error.message, 'error');
      return;
    }
    const out = res.data as {
      claims?: Array<{ text: string; evidence?: EvidenceRef[] }>;
      suggestion?: SuggestedChange | null;
      model?: string | null;
    };
    try {
      await run('save_review', {
        period: r!.period,
        start: r!.start,
        claims: (out.claims ?? []).slice(0, 5).map((c) => ({ text: c.text, evidence: c.evidence ?? [] })),
        suggestion: (out.suggestion as never) ?? null,
        model: out.model ?? null,
      });
      setSummaryState(null);
    } catch (e) {
      setSummaryState('error');
      toast((e as Error).message, 'error');
    }
  }

  async function onApply(s: SuggestedChange) {
    if (!s.command) return;
    setApply({ state: 'applying' });
    const res = await runByName(s.command.name, s.command.input);
    if (res.ok) {
      setApply({ state: 'applied', undo: res.undoToken ?? null });
      toast('Applied. You can undo it.', 'success');
    } else setApply({ state: 'error', error: res.error.message });
  }

  async function onUndo() {
    if (!apply.undo) return;
    try {
      await run('undo', { batchId: apply.undo });
      setApply({ state: 'idle' });
      toast('Undone', 'info');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  const stateOfSummary: SummaryState = summaryState ?? (review?.claims.length ? 'ready' : 'unavailable');
  const step = period === 'week' ? 7 : 1;

  return (
    <PageFrame
      title="Review"
      action={
        <div className="flex items-center gap-1">
          <Button
            variant={period === 'day' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => go('day', r.start)}
            data-testid="review-period-day"
          >
            Day
          </Button>
          <Button
            variant={period === 'week' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => go('week', r.start)}
            data-testid="review-period-week"
          >
            Week
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous"
            data-testid="review-prev"
            onClick={() => go(period, addDays(r.start, -step))}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next"
            data-testid="review-next"
            onClick={() => go(period, addDays(r.start, step))}
          >
            <ChevronRight />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => navigate('/timeline')}>
            Timeline
          </Button>
        </div>
      }
    >
      <article
        data-testid="review"
        data-period={r.period}
        data-start={r.start}
        data-end={r.end}
        className="flex flex-col gap-4"
      >
        <header className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="m-0 text-lg font-semibold">{fmtRangeLabel(r.period, r.start, r.end)}</h2>
          <span className="text-xs text-muted-foreground">
            Numbers are computed from your records (plan match, coverage, untracked, career share); the
            summary is written by AI.
          </span>
        </header>

        <HeadlineStatTiles stats={stats} careerTarget={r.career_target} />

        <section aria-label="Numbers" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric name="planned-work-min" label="Planned work" value={m.planned_work_min} />
          <Metric name="recorded-in-plan-min" label="Recorded in plan" value={m.recorded_in_plan_min} />
          <Metric name="untracked-min" label="Untracked" value={m.untracked_min} />
          <Metric name="recorded-work-min" label="Recorded work" value={m.recorded_work_min} />
          <Metric name="tracking-coverage" label="Coverage" value={null} ratio={m.tracking_coverage} />
          <Metric name="plan-match" label="Plan match" value={null} ratio={m.plan_match} />
          <Metric
            name="career-share"
            label={`Career (target ${Math.round(r.career_target * 100)}%)`}
            value={null}
            ratio={m.career_share}
          />
          <div
            data-testid="review-metric-deviation-count"
            data-value={String(m.deviation_count)}
            className="flex flex-col rounded-lg border bg-card px-3 py-2"
          >
            <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Deviations</span>
            <span className="text-sm font-medium tabular-nums">
              {m.deviation_count} · {fmtMinutes(m.deviation_min)}
            </span>
          </div>
        </section>

        {r.period === 'week' ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div data-testid="review-chart-planned-vs-recorded">
              <PlannedVsRecorded
                days={vm.plannedVsRecorded(r.report.days)}
                projects={projects}
                onDayClick={(d) => go('day', d)}
              />
            </div>
            <div data-testid="review-chart-allocation">
              <Allocation6040
                weeks={vm.allocation(r.allocation)}
                target={r.career_target}
                careerColor={projects.find((p) => p.area === 'career')?.color}
                onWeekClick={(w) => go('week', w)}
              />
            </div>
            <div data-testid="review-chart-goals">
              <GoalEffortVsResult goals={vm.goalResults(r.goals)} projects={projects} />
            </div>
            <div data-testid="review-chart-coverage">
              <CoverageChart
                days={vm.coverageDays(r.report.days)}
                summary={{ coverage: stats.coverage, plan_match: stats.plan_match }}
                onDayClick={(d) => go('day', d)}
              />
            </div>
          </div>
        ) : (
          <div data-testid="review-chart-planned-vs-recorded">
            <DayProjectBars
              totals={vm.projectTotals(r.report)}
              untracked_minutes={m.untracked_min}
              projects={projects}
            />
          </div>
        )}

        <DeviationList
          events={devs}
          projects={projects}
          timeZone={r.timezone}
          onEvidenceClick={setEvidence}
        />

        {r.goals.length ? (
          <section aria-label="Goals this week" className="rounded-xl border bg-card p-4">
            <h3 className="mb-2 text-sm font-semibold">Goal effort vs result</h3>
            <table className="w-full text-sm">
              <tbody>
                {r.goals.map((g) => (
                  <tr
                    key={g.goal_id}
                    data-testid="review-goal-row"
                    data-goal-id={g.goal_id}
                    data-effort-min={g.effort_min}
                    data-commit-min={g.weekly_commit_minutes ?? ''}
                    data-result={g.kind === 'numeric' ? String(g.result.ratio ?? '') : String(g.result.done)}
                    className="border-t first:border-t-0"
                  >
                    <td className="py-1.5 pr-2">{g.title}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap text-muted-foreground">
                      {fmtMinutes(g.effort_min)}
                      {g.weekly_commit_minutes ? ` / ${fmtMinutes(g.weekly_commit_minutes)}` : ''}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">
                      {g.kind === 'numeric'
                        ? `${g.result.current ?? 0} / ${g.result.target ?? '—'}`
                        : g.result.done
                          ? 'done'
                          : g.result.indicators
                              .map((i) => `${i.name} ${i.actual}/${i.weekly_target}`)
                              .join(' · ') || 'open'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}

        {r.estimates.some((e) => e.available) ? (
          <section aria-label="Estimate accuracy" className="rounded-xl border bg-card p-4">
            <h3 className="mb-2 text-sm font-semibold">Estimate accuracy (actual ÷ estimate)</h3>
            <ul className="m-0 flex list-none flex-wrap gap-3 p-0 text-sm">
              {r.estimates
                .filter((e) => e.available)
                .map((e) => (
                  <li
                    key={e.project_id ?? 'none'}
                    data-testid="review-estimate-row"
                    data-project={e.project_id ?? ''}
                    data-n={e.samples}
                    data-ratio={e.ratio != null ? e.ratio.toFixed(4) : ''}
                  >
                    {projects.find((p) => p.id === e.project_id)?.name ?? 'No project'}: {e.ratio?.toFixed(2)}
                    × ({e.samples} tasks)
                  </li>
                ))}
            </ul>
          </section>
        ) : null}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-2">
            <AiSummary
              summary={
                review
                  ? {
                      claims: review.claims,
                      generated_at: review.generated_at,
                      model: review.model ?? undefined,
                    }
                  : null
              }
              state={stateOfSummary}
              unavailableMessage={summaryState === 'unavailable' ? summaryNote : undefined}
              onEvidenceClick={setEvidence}
              onRetry={() => void narrate()}
            />
            <Button
              variant="ai"
              size="sm"
              className="self-start"
              onClick={() => void narrate()}
              data-testid="review-narrate"
            >
              <Sparkles /> {review?.claims.length ? 'Rewrite summary' : 'Write summary'}
            </Button>
          </div>
          <SuggestionCard
            suggestion={r.suggestion as SuggestedChange | null}
            applyState={apply.state}
            errorMessage={apply.error}
            onApply={(s) => void onApply(s)}
            onUndo={apply.undo ? () => void onUndo() : undefined}
            onEvidenceClick={setEvidence}
          />
        </div>
      </article>
      {evidence ? <EvidenceDrawer evidence={evidence} onClose={() => setEvidence(null)} /> : null}
    </PageFrame>
  );
}
