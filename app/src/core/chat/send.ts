/**
 * One Home / ⌘J chat turn (DECISIONS §24):
 *   1. Settings-only intents (backup, restore, import/export, API keys) → a "do it in Settings" card, no AI.
 *   2. The ⌘K local parser (`parse_palette`) runs first; a parsed command runs locally as actor `user` (works
 *      offline and without a key) and its result becomes cards. "Plan my day" is the exception: with a key the
 *      AI plans it; without one the day template proposal is shown instead.
 *   3. Anything else goes to the AI provider (manual request: the daily auto cap does not apply). Its tool calls
 *      run as actor `ai` in one undo batch; gated calls (apply_schedule, > 3 entities, confirm policies) come
 *      back as plan / confirm cards; UI tools (navigate, start_voice_capture, open_quick_checkin) become
 *      client actions. With a `streamId` the reply streams as `chat:stream` events while this runs (text deltas,
 *      "using <tool>" lines); the persisted message is the same either way.
 * Messages are written by `chat_write` as actor `system`, so ⌘Z only ever undoes the user's data.
 */
import { isNull } from 'drizzle-orm';
import type { ChatCard, ChatUiAction } from '@shared/chat';
import type { CommandBus } from '../bus/bus';
import { CommandError } from '../bus/types';
import { aiCommandCall } from '../commands/ai/shared';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { projects } from '../db/schema';
import { getPreference } from '../preferences/read';
import { getAi, pruneExpired } from '../ai/runtime';
import type { ChatMessage, ToolCallRecord } from '../ai/types';
import type { EventHub } from '../events';
import { cardsForResult, localSummary, planCard, type CardContext } from './cards';
import { SETTINGS_SECTION_FOR } from './exposure';
import { createChatStream } from './stream';

/** Local commands the chat runs without AI (the parse_palette command set). */
export const LOCAL_COMMANDS = new Set([
  'create_task',
  'start_session',
  'pause_session',
  'stop_session',
  'log_goal_progress',
  'capture_text',
  'propose_schedule',
]);

const SETTINGS_INTENTS: Array<{ re: RegExp; key: keyof typeof SETTINGS_SECTION_FOR; body: string }> = [
  {
    re: /\b(back\s?up|backups)\b/i,
    key: 'backup',
    body: 'Backups are made and restored in Settings → Backups.',
  },
  {
    re: /\brestore\b/i,
    key: 'restore',
    body: 'Restoring a backup replaces your data, so it is done in Settings → Backups.',
  },
  {
    re: /^\s*(please\s+)?import\b/i,
    key: 'import',
    body: 'Imports are previewed and applied in Settings → Import / Export.',
  },
  { re: /^\s*(please\s+)?export\b/i, key: 'export', body: 'Exports are made in Settings → Import / Export.' },
  {
    re: /\b(api[\s-]?key|openai key|anthropic key|claude key)\b/i,
    key: 'key',
    body: 'API keys are stored in the macOS Keychain from Settings → AI. The assistant never sees them.',
  },
];

/** "Continue my job search" (DECISIONS §28): the AI continues from the briefing; offline it shows the briefing. */
const JOBS_INTENT =
  /\b(continue|resume|pick up)\b.*\bjob[\s-]?(search|hunt|applications?)\b|\bjob[\s-]?search (briefing|status)\b/i;

export type Route =
  | { kind: 'settings'; section: string; title: string; body: string }
  | { kind: 'jobs' }
  | { kind: 'local'; command: string; input: Record<string, unknown> }
  | { kind: 'plan'; date: string | null; instruction: string }
  | { kind: 'ai' };

/** Decide where a message goes. `parsed` is the parse_palette output. */
export function decideRoute(
  text: string,
  parsed: { kind: 'command' | 'fallback'; command: string | null; input: Record<string, unknown> | null },
): Route {
  for (const s of SETTINGS_INTENTS) {
    if (s.re.test(text)) {
      const t = SETTINGS_SECTION_FOR[s.key]!;
      return { kind: 'settings', section: t.section, title: t.title, body: s.body };
    }
  }
  if (JOBS_INTENT.test(text)) return { kind: 'jobs' };
  if (parsed.kind === 'command' && parsed.command && LOCAL_COMMANDS.has(parsed.command)) {
    if (parsed.command === 'propose_schedule')
      return { kind: 'plan', date: (parsed.input?.date as string | undefined) ?? null, instruction: text };
    return { kind: 'local', command: parsed.command, input: parsed.input ?? {} };
  }
  return { kind: 'ai' };
}

export interface SendInput {
  threadId?: string | null;
  text: string;
  /** chosen by the sender: AI progress is emitted as `chat:stream` events tagged with it */
  streamId?: string | null;
}

export interface SendResult {
  threadId: string;
  userMessageId: string;
  assistantMessageId: string;
  route: 'local' | 'ai' | 'app';
  uiActions: ChatUiAction[];
}

interface Rt {
  bus: CommandBus;
  db: Db;
  events?: EventHub;
}

async function write(rt: Rt, op: Record<string, unknown>): Promise<{ id: string }> {
  const res = await rt.bus.runRaw('chat_write', op, { actor: 'system' });
  if (!res.ok) throw new CommandError(res.error.code, res.error.message);
  return res.data as { id: string };
}

export function cardContext(db: Db): CardContext {
  const names: Record<string, string> = {};
  for (const p of db.select().from(projects).where(isNull(projects.deletedAt)).all()) names[p.id] = p.name;
  return {
    tz: getPreference(db, 'work.timezone') || 'Asia/Kolkata',
    projectNames: names,
    newId: () => newId(),
  };
}

const errCard = (code: string, message: string): ChatCard => ({ kind: 'error', id: newId(), code, message });

/** Card for an AI error: missing key → Settings card, anything else → error card. */
export function aiErrorCards(e: unknown): { text: string; cards: ChatCard[] } {
  const err = e as { code?: string; message?: string };
  if (err.code === 'needs_key' || err.code === 'unavailable')
    return {
      text: 'I need an API key for that. Local commands like “add task …”, “start …”, “log 3 applications” work without one.',
      cards: [
        {
          kind: 'settings',
          id: newId(),
          section: 'ai',
          title: 'Add a key in Settings',
          body:
            err.code === 'needs_key'
              ? (err.message ?? 'No API key is set.')
              : 'The AI service is not running.',
        },
      ],
    };
  if (err.code === 'cap_reached')
    return {
      text: err.message ?? 'Daily AI limit reached.',
      cards: [errCard('cap_reached', err.message ?? '')],
    };
  return {
    text: 'That did not work.',
    cards: [errCard(err.code ?? 'ai_error', err.message ?? 'Something went wrong.')],
  };
}

/** History for the provider: last 20 plain user/assistant turns of the thread (cards summarised as text). */
export function historyFrom(
  messages: { role: 'user' | 'assistant'; text: string; cards: ChatCard[] }[],
): ChatMessage[] {
  return messages.slice(-20).map((m) => {
    const extra = m.cards
      .map((c) =>
        c.kind === 'rows'
          ? `[${c.title}: ${c.rows.map((r) => `${r.title} (${r.id})`).join('; ')}]`
          : c.kind === 'plan'
            ? `[Plan card (${c.status}): ${c.summary}]`
            : c.kind === 'done'
              ? `[${c.label}]`
              : '',
      )
      .filter(Boolean)
      .join(' ');
    const content = [m.text, extra].filter(Boolean).join('\n') || '…';
    return m.role === 'user' ? { role: 'user' as const, content } : { role: 'assistant' as const, content };
  });
}

/** Turn the AI tool calls of one turn into cards + client actions. */
export function cardsFromTurn(
  calls: ToolCallRecord[],
  bus: CommandBus,
  ctx: CardContext,
): { cards: ChatCard[]; uiActions: ChatUiAction[]; changed: boolean } {
  const cards: ChatCard[] = [];
  const uiActions: ChatUiAction[] = [];
  let changed = false;
  // keep only the last propose_schedule plan card (the model may iterate)
  const lastPropose = [...calls]
    .reverse()
    .find((c) => c.call.name === 'propose_schedule' && !c.outcome.isError);
  calls.forEach((rec, i) => {
    const { call, outcome } = rec;
    const def = bus.get(call.name);
    const mutates = def?.mutates ?? false;
    if (outcome.needsConfirmation) {
      const nc = outcome.needsConfirmation;
      if (nc.command === 'apply_schedule') {
        const c = planCard(nc.preview ?? {}, ctx, {
          confirmationId: nc.confirmation_id,
          fallbackInput: nc.input,
          title: 'Apply this plan?',
        });
        if (c && c.kind === 'plan') cards.push({ ...c, apply: nc.input });
      } else {
        const rows = cardsForResult(nc.command, nc.input, nc.input, ctx, { mutates: true }).flatMap((x) =>
          x.kind === 'rows' ? x.rows : [],
        );
        cards.push({
          kind: 'confirm',
          id: newId(),
          command: nc.command,
          reason: nc.reason,
          entityCount: nc.entity_count,
          confirmationId: nc.confirmation_id,
          rows,
          status: 'pending',
          undoToken: null,
        });
      }
      return;
    }
    if (outcome.isError) {
      // show a failed write only when a later call of the same tool did not succeed
      const fixed = calls.slice(i + 1).some((c) => c.call.name === call.name && !c.outcome.isError);
      if (mutates && !fixed) {
        let message = 'Failed';
        try {
          message =
            (JSON.parse(outcome.content) as { error?: { message?: string } }).error?.message ?? message;
        } catch {
          /* keep default */
        }
        cards.push(errCard('tool_error', `${call.name.replace(/_/g, ' ')}: ${message}`));
      }
      return;
    }
    if (mutates) changed = true;
    if (call.name === 'propose_schedule' && rec !== lastPropose) return;
    const data = outcome.data;
    if (call.name === 'navigate' && data && typeof data === 'object')
      uiActions.push({ type: 'navigate', path: (data as { path: string }).path });
    if (call.name === 'start_voice_capture') uiActions.push({ type: 'voice' });
    if (call.name === 'open_quick_checkin') uiActions.push({ type: 'quick_checkin' });
    cards.push(...cardsForResult(call.name, call.input, data, ctx, { mutates }));
  });
  return { cards: cards.slice(0, 8), uiActions, changed };
}

async function runLocal(rt: Rt, command: string, input: Record<string, unknown>, ctx: CardContext) {
  const res = await rt.bus.runRaw(command, input, { actor: 'user' });
  if (!res.ok)
    return {
      text: `I could not do that: ${res.error.message}`,
      cards: [errCard(res.error.code, res.error.message)],
      undoToken: null,
    };
  const cards = cardsForResult(command, input, res.data, ctx, {
    mutates: rt.bus.get(command)?.mutates ?? false,
  });
  return { text: localSummary(command, cards), cards, undoToken: res.undoToken ?? null };
}

function storeConfirmations(turn: Awaited<ReturnType<ReturnType<typeof getAi>['service']['chat']>>): void {
  const ai = getAi();
  for (const nc of turn.pendingConfirmations)
    ai.confirmations.set(nc.confirmation_id, {
      nc,
      executor: turn.executor,
      batchId: turn.batchId,
      createdAt: Date.now(),
    });
}

/** Run one chat turn and persist both messages. Never throws for AI or command errors (they become cards). */
export async function sendChat(rt: Rt, input: SendInput): Promise<SendResult> {
  const text = input.text.trim();
  if (!text) throw new CommandError('validation_error', 'Type a message', 'text');

  // thread + user message
  let threadId = input.threadId ?? null;
  if (!threadId) threadId = (await write(rt, { op: 'create_thread', title: titleFrom(text) })).id;
  const prior = await rt.bus.runRaw('chat_get_thread', { id: threadId }, { actor: 'system' });
  if (!prior.ok) throw new CommandError(prior.error.code, prior.error.message);
  const history = historyFrom(
    (prior.data as { messages: { role: 'user' | 'assistant'; text: string; cards: ChatCard[] }[] }).messages,
  );
  const userMessageId = (
    await write(rt, { op: 'append', threadId, role: 'user', text, route: null, cards: [] })
  ).id;

  const ctx = cardContext(rt.db);
  const parsed = await rt.bus.runRaw('parse_palette', { text }, { actor: 'user' });
  const route = decideRoute(
    text,
    parsed.ok
      ? (parsed.data as Parameters<typeof decideRoute>[1])
      : { kind: 'fallback', command: null, input: null },
  );

  let out: { text: string; cards: ChatCard[]; undoToken: string | null; route: 'local' | 'ai' | 'app' };
  let uiActions: ChatUiAction[] = [];

  if (route.kind === 'settings') {
    out = {
      text: route.body,
      cards: [
        {
          kind: 'settings',
          id: newId(),
          section: route.section,
          title: `Open ${route.title}`,
          body: route.body,
        },
      ],
      undoToken: null,
      route: 'app',
    };
  } else if (route.kind === 'local') {
    out = { ...(await runLocal(rt, route.command, route.input, ctx)), route: 'local' };
  } else {
    const events = rt.events;
    const live =
      input.streamId && events
        ? createChatStream({
            streamId: input.streamId,
            threadId,
            emit: (p) => events.emit('chat:stream', p),
          })
        : null;
    const stream = live ? { onStream: live.push } : {};
    try {
      const ai = getAi();
      pruneExpired(ai);
      live?.start();
      const turn = await aiCommandCall(() =>
        route.kind === 'plan'
          ? ai.service.planDay(
              [route.date ? `Plan ${route.date}.` : '', route.instruction].filter(Boolean).join(' '),
              'manual',
              stream,
            )
          : ai.service.chat(history, text, stream),
      );
      storeConfirmations(turn);
      const r = cardsFromTurn(turn.toolCalls, rt.bus, ctx);
      uiActions = r.uiActions;
      const hasPending = r.cards.some(
        (c) => (c.kind === 'plan' || c.kind === 'confirm') && c.status === 'pending',
      );
      out = {
        text: turn.text.trim() || (hasPending ? 'Review the change below.' : r.cards.length ? 'Done.' : '…'),
        cards: r.cards,
        undoToken: r.changed ? turn.batchId : null,
        route: 'ai',
      };
    } catch (e) {
      const offline = ['needs_key', 'unavailable'].includes((e as { code?: string }).code ?? '');
      if (route.kind === 'jobs' && offline) {
        // no key / offline: the briefing itself still answers "where am I?"
        const local = await runLocal(rt, 'get_job_briefing', {}, ctx);
        out = { ...local, route: 'local' };
      } else if (route.kind === 'plan' && offline) {
        // offline / no key: the day template proposal still works
        const local = await runLocal(rt, 'propose_schedule', route.date ? { date: route.date } : {}, ctx);
        out = {
          ...local,
          text: `${local.text} (No AI key, so this comes from your day template.)`,
          route: 'local',
        };
      } else out = { ...aiErrorCards(e), undoToken: null, route: 'ai' };
    } finally {
      live?.end();
    }
  }

  const assistantMessageId = (
    await write(rt, {
      op: 'append',
      threadId,
      role: 'assistant',
      text: out.text,
      route: out.route,
      cards: out.cards,
      undoToken: out.undoToken,
    })
  ).id;
  return { threadId, userMessageId, assistantMessageId, route: out.route, uiActions };
}

export function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 59)}…` : t || 'New chat';
}
