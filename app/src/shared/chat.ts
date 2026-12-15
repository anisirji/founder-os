/**
 * Home chat cards (DECISIONS §24). Types only: core maps command results to these (`src/core/chat/cards.ts`),
 * they are stored in `ai_messages.cards`, and the renderer draws them (`src/ui/pages/Home/cards/`).
 */

export type RowEntity =
  | 'task'
  | 'goal'
  | 'block'
  | 'job'
  | 'lead'
  | 'inbox_item'
  | 'project'
  | 'checkin'
  | 'interval'
  | 'review'
  | 'record'
  | 'job_opportunity'
  | 'job_needs_you';

export interface CardRow {
  id: string;
  title: string;
  /** e.g. "Due Fri · 90m" or "14:00–15:30" */
  subtitle: string | null;
  projectId: string | null;
  /** status chip text (todo, done, applied, interview…) */
  status: string | null;
  /** in-app route to open the record, or null */
  href: string | null;
}

export interface PlanCardChange {
  id: string;
  op: 'add' | 'move' | 'remove';
  title: string;
  projectId: string | null;
  /** local "HH:mm–HH:mm" */
  before: string | null;
  after: string | null;
  locked: boolean;
}

export type CardStatus = 'pending' | 'applied' | 'discarded' | 'failed';

export interface ReportCardMetrics {
  plannedMin: number;
  workedInPlanMin: number;
  breaksInPlanMin: number;
  breakRanOverMin: number | null;
  untrackedMin: number;
  unplannedMin: number;
  recordedWorkMin: number;
  planMatchPct: number | null;
  coveragePct: number | null;
  careerPct: number | null;
  careerTargetPct: number;
}

export type ChatCard =
  | { kind: 'rows'; id: string; entity: RowEntity; title: string; rows: CardRow[]; more: number }
  | {
      kind: 'plan';
      id: string;
      title: string;
      summary: string;
      /** first local date the plan touches */
      date: string | null;
      changes: PlanCardChange[];
      /** apply_schedule input (user click → apply_schedule as actor user) */
      apply: unknown;
      /** set when the AI asked for apply_schedule itself: Apply resolves this confirmation instead */
      confirmationId: string | null;
      warnings: string[];
      status: CardStatus;
      undoToken: string | null;
      /** applied, then undone (computed when the thread is read) */
      undone?: boolean;
    }
  | {
      kind: 'confirm';
      id: string;
      command: string;
      reason: string;
      entityCount: number;
      confirmationId: string;
      rows: CardRow[];
      status: CardStatus;
      undoToken: string | null;
      undone?: boolean;
    }
  | {
      kind: 'report';
      id: string;
      period: 'day' | 'week';
      start: string;
      end: string;
      metrics: ReportCardMetrics;
      /** per project: planned vs recorded minutes */
      projects: { projectId: string; plannedMin: number; recordedMin: number }[];
      href: string;
    }
  | {
      /** get_job_briefing ("Continue my job search") summary */
      kind: 'job_briefing';
      id: string;
      counts: {
        needsYou: number;
        repliesDue: number;
        followUpsDue: number;
        ready: number;
        interviews: number;
        interrupted: number;
        activeClaims: number;
        open: number;
      };
      /** the top items to look at first (needs you, interrupted, due work) */
      rows: CardRow[];
      policyVersion: number;
      href: string;
    }
  | { kind: 'checkin'; id: string; checkinId: string | null }
  | { kind: 'inbox'; id: string; inboxItemId: string; name: string }
  | { kind: 'navigate'; id: string; path: string; label: string }
  | { kind: 'settings'; id: string; section: string; title: string; body: string }
  | { kind: 'done'; id: string; label: string; detail: string | null }
  | { kind: 'error'; id: string; code: string; message: string };

export type ChatCardKind = ChatCard['kind'];

/** One persisted chat message as the renderer sees it. */
export interface ChatMessageOut {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  text: string;
  route: 'local' | 'ai' | 'app' | null;
  cards: ChatCard[];
  undoToken: string | null;
  undone: boolean;
  createdAt: string;
}

/** A client-side action the renderer performs after a turn (the model's UI tools). */
export type ChatUiAction = { type: 'navigate'; path: string } | { type: 'voice' } | { type: 'quick_checkin' };

/**
 * `chat:stream` event: live progress of one AI chat turn while `chat_send` is still running. The sender picks
 * `streamId` (chat_send input) and only shows its own stream; the persisted message replaces it when the command
 * resolves. Order: start → (text | tool)* → end. `text` is a chunk to append to `step`'s text; a later step with
 * text replaces the earlier step's text (tool calls sit between steps). Chunks are coalesced (≤ ~16 events/s).
 */
export type ChatStreamPayload = { streamId: string; threadId: string; seq: number } & (
  | { type: 'start' }
  | { type: 'text'; step: number; text: string }
  | { type: 'tool'; step: number; name: string; label: string }
  | { type: 'end' }
);
