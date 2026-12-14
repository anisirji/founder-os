import type {
  ApplyState,
  DayCoverage,
  DayPlanVsRecorded,
  DeviationEvent,
  EvidenceRef,
  GoalEffortResult,
  HeadlineStats,
  Id,
  LocalDate,
  ProjectDayTotals,
  ProjectMeta,
  Ratio,
  ReviewSummary,
  SuggestedChange,
  WeekAllocation,
} from './types';
import { fmtDayLong, fmtWeekRange } from './format';
import { PlannedVsRecorded } from './PlannedVsRecorded';
import { Allocation6040 } from './Allocation6040';
import { GoalEffortVsResult } from './GoalEffortVsResult';
import { CoverageChart } from './CoverageChart';
import { HeadlineStatTiles } from './StatTiles';
import { AiSummary, SuggestionCard, type SummaryState } from './AiSummary';
import { DayProjectBars, DeviationList } from './DayProjectBars';

interface ReviewCallbacks {
  /** Every evidence chip (summary, suggestion, deviations) calls this with its ref. */
  onEvidenceClick: (ref: EvidenceRef) => void;
  onApplySuggestion: (s: SuggestedChange) => void;
  onUndoSuggestion?: (s: SuggestedChange) => void;
  onRetrySummary?: () => void;
}

interface ReviewAiProps {
  summary: ReviewSummary | null;
  summaryState?: SummaryState;
  /** The ONE suggested change (or null). */
  suggestion: SuggestedChange | null;
  applyState?: ApplyState;
  applyError?: string;
}

/* ------------------------------------------------------------------ weekly */

export interface WeeklyReviewProps extends ReviewCallbacks, ReviewAiProps {
  week_start: LocalDate;
  stats: HeadlineStats;
  projects: ProjectMeta[];
  planned_vs_recorded: DayPlanVsRecorded[];
  /** Oldest → newest; last = this week. */
  allocation: WeekAllocation[];
  goals: GoalEffortResult[];
  coverage: DayCoverage[];
  coverage_summary?: { coverage: Ratio; plan_match: Ratio };
  careerTarget?: number;
  onDayClick?: (date: LocalDate) => void;
  onWeekClick?: (weekStart: LocalDate) => void;
  onGoalClick?: (goalId: Id) => void;
}

/** SPEC §12.6: four charts + AI summary (≤ 5 evidence-linked sentences) + exactly one suggested change. */
export function WeeklyReview(props: WeeklyReviewProps) {
  const { stats, projects, careerTarget = 0.6 } = props;
  return (
    <article aria-label={`Weekly review, ${fmtWeekRange(props.week_start)}`} className="flex flex-col gap-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-lg font-semibold text-foreground">
          Week of {fmtWeekRange(props.week_start)}
        </h2>
        <span className="text-xs text-muted-foreground">
          Numbers are computed from your records; the text is written by AI.
        </span>
      </header>

      <HeadlineStatTiles stats={stats} careerTarget={careerTarget} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PlannedVsRecorded
          days={props.planned_vs_recorded}
          projects={projects}
          onDayClick={props.onDayClick}
        />
        <Allocation6040
          weeks={props.allocation}
          target={careerTarget}
          onWeekClick={props.onWeekClick}
          careerColor={projects.find((p) => p.area === 'career')?.color}
        />
        <GoalEffortVsResult goals={props.goals} projects={projects} onGoalClick={props.onGoalClick} />
        <CoverageChart days={props.coverage} summary={props.coverage_summary} onDayClick={props.onDayClick} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <AiSummary
          summary={props.summary}
          state={props.summaryState}
          onEvidenceClick={props.onEvidenceClick}
          onRetry={props.onRetrySummary}
        />
        <SuggestionCard
          suggestion={props.suggestion}
          applyState={props.applyState}
          errorMessage={props.applyError}
          onApply={props.onApplySuggestion}
          onUndo={props.onUndoSuggestion}
          onEvidenceClick={props.onEvidenceClick}
        />
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ daily */

export interface DailyReviewProps extends ReviewCallbacks, ReviewAiProps {
  date: LocalDate;
  stats: HeadlineStats;
  projects: ProjectMeta[];
  project_totals: ProjectDayTotals[];
  untracked_minutes: number;
  deviations: DeviationEvent[];
  timeZone?: string;
  careerTarget?: number;
}

/** Daily variant: headline tiles, plan vs recorded by project, deviations, summary + one change. */
export function DailyReview(props: DailyReviewProps) {
  return (
    <article aria-label={`Daily review, ${fmtDayLong(props.date)}`} className="flex flex-col gap-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-lg font-semibold text-foreground">{fmtDayLong(props.date)}</h2>
        <span className="text-xs text-muted-foreground">Daily review</span>
      </header>

      <HeadlineStatTiles
        stats={{ ...props.stats, untracked_minutes: props.untracked_minutes }}
        careerTarget={props.careerTarget}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <DayProjectBars
          totals={props.project_totals}
          untracked_minutes={props.untracked_minutes}
          projects={props.projects}
        />
        <DeviationList
          events={props.deviations}
          projects={props.projects}
          timeZone={props.timeZone}
          onEvidenceClick={props.onEvidenceClick}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <AiSummary
          summary={props.summary}
          state={props.summaryState}
          onEvidenceClick={props.onEvidenceClick}
          onRetry={props.onRetrySummary}
        />
        <SuggestionCard
          suggestion={props.suggestion}
          applyState={props.applyState}
          errorMessage={props.applyError}
          onApply={props.onApplySuggestion}
          onUndo={props.onUndoSuggestion}
          onEvidenceClick={props.onEvidenceClick}
        />
      </div>
    </article>
  );
}
