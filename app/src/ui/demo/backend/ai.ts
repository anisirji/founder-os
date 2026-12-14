/**
 * The demo's AI provider: scripted, offline, no key. It plugs into the real AI service through
 * `AiDeps.createProvider`, so everything around it is the real thing: the chat router, the tool executor (gating,
 * one undo batch per turn), the cards, the inbox extraction worker and the check-in interpreter.
 *
 * Chat: the suggested prompts call the same read-only tools a model would (propose_schedule, get_next_action,
 * get_time_report, get_job_briefing, list_activity) and the reply text is written from their results. Anything
 * else gets a friendly "Demo mode" card (a needs-key error, which the chat turns into a Settings card).
 * Structured calls (inbox extraction, check-in interpretation, review narration) are answered with simple
 * heuristics that respect the request's own Zod schema.
 */
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import type { CommandBus } from '@core/bus/bus';
import { NeedsKeyError } from '@core/ai/errors';
import { emptyReport } from '@core/ai/usage';
import type {
  AiProvider,
  ChatMessage,
  ChatRequest,
  ChatResult,
  ContentPart,
  StructuredRequest,
  StructuredResult,
  ToolCallRecord,
} from '@core/ai/types';

export const DEMO_MODEL = 'demo-scripted';

let tzCache: { bus: CommandBus; tz: string } | null = null;
/** The `work.timezone` preference (cached per bus; the demo never changes it after seeding). */
function tzOf(bus: CommandBus): string {
  if (tzCache?.bus === bus) return tzCache.tz;
  return 'UTC';
}
export function setDemoTimeZone(bus: CommandBus, tz: string): void {
  tzCache = { bus, tz };
}
const localDateIn = (tz: string, d: Date) => formatInTimeZone(d, tz, 'yyyy-MM-dd');

export const DEMO_MODE_MESSAGE =
  'Demo mode: this live demo has no AI model behind it, so only the suggested prompts are scripted. ' +
  'Connect your own key in the desktop app to ask anything.';

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => !!v && typeof v === 'object' && !Array.isArray(v);

function textOf(content: string | ContentPart[]): string {
  if (typeof content === 'string') return content;
  return content
    .map((p) => (p.type === 'text' ? p.text : ''))
    .filter(Boolean)
    .join('\n');
}

/** The visitor's own words: the chat turn is `<app context>\n\n<user text>` (prompts/chat.ts withContext). */
function lastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'user') continue;
    const t = textOf(m.content);
    const cut = t.lastIndexOf('\n\n');
    return cut >= 0 ? t.slice(cut + 2) : t;
  }
  return '';
}

const pct = (v: unknown): number | null => (isObj(v) && typeof v.pct === 'number' ? Math.round(v.pct) : null);
const hm = (min: number) => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
};

/** The hour from `hour`:00 on the most recent Wednesday before today, in the work time zone. */
function lastWednesdayAt(hour: number, now: Date, tz: string): { from: string; to: string } {
  const weekday = Number(formatInTimeZone(now, tz, 'i')) % 7; // 0 = Sunday
  const back = (weekday - 3 + 7) % 7 || 7;
  const day = formatInTimeZone(new Date(now.getTime() - back * 86_400_000), tz, 'yyyy-MM-dd');
  const from = fromZonedTime(`${day}T${String(hour).padStart(2, '0')}:00:00`, tz);
  return { from: from.toISOString(), to: new Date(from.getTime() + 60 * 60_000).toISOString() };
}

export interface DemoScript {
  /** Which tools to call for this message, in order. Empty → the "Demo mode" card. */
  match(text: string): boolean;
  tools(text: string, now: Date, tz: string): Array<{ name: string; input: O }>;
  reply(results: ToolCallRecord[], names: Record<string, string>): string;
}

const SCRIPTS: DemoScript[] = [
  {
    match: (t) => /\b(what should i do|what now|next action|what next|do now)\b/i.test(t),
    tools: () => [{ name: 'get_next_action', input: { limit: 3 } }],
    reply: (r) => {
      const d = r[0]?.outcome.data as { suggestion?: O | null; ranked?: O[] } | undefined;
      const s = d?.suggestion;
      if (!s) return 'Nothing is waiting right now. Capture something in the Inbox or plan your day.';
      const est = typeof s.estimateMin === 'number' ? ` (about ${hm(s.estimateMin)})` : '';
      const more = (d?.ranked ?? []).slice(1, 3).map((x) => `“${String(x.title)}”`);
      return (
        `Do **${String(s.title)}** next${est}: it has the best mix of deadline and goal weight right now.` +
        (more.length ? ` After that: ${more.join(' and ')}.` : '') +
        ' Press ▶ on it to start the timer.'
      );
    },
  },
  {
    match: (t) => /60\s*\/\s*40|\bsplit\b|how am i doing|career share|balance/i.test(t),
    tools: () => [{ name: 'get_time_report', input: { period: 'week' } }],
    reply: (r) => {
      const m = (r[0]?.outcome.data as { metrics?: O } | undefined)?.metrics;
      if (!m) return 'There is no recorded work this week yet.';
      const share = pct(m.career_share);
      const target = Math.round(Number(m.career_target ?? 0.6) * 100);
      const career = Number(m.career_min ?? 0);
      const business = Number(m.business_min ?? 0);
      if (share === null) return 'Nothing is recorded this week yet, so there is no split to show.';
      const gap = target - share;
      const verdict =
        Math.abs(gap) <= 3
          ? 'right on target'
          : gap > 0
            ? `${gap} points under your ${target}% career target`
            : `${-gap} points over your ${target}% career target`;
      return (
        `This week you are at **${share}% career / ${100 - share}% business** (${hm(career)} career, ${hm(business)} business), ${verdict}.` +
        (gap > 3 ? ' Moving one business block to job search tomorrow would close most of the gap.' : '')
      );
    },
  },
  {
    match: (t) => /\bjob[\s-]?(search|hunt|applications?)\b|\bbriefing\b/i.test(t),
    tools: () => [{ name: 'get_job_briefing', input: {} }],
    reply: (r) => {
      const d = r[0]?.outcome.data as O | undefined;
      const needs = Array.isArray(d?.needsYou) ? d.needsYou.length : 0;
      const follow = Array.isArray(d?.followUpsDue) ? d.followUpsDue.length : 0;
      const parts = [
        'Here is where your job search stands.',
        follow ? `${follow} follow-up${follow === 1 ? ' is' : 's are'} due.` : '',
        needs ? `${needs} item${needs === 1 ? ' needs' : 's need'} you.` : '',
        'Open Jobs to move an application to the next stage.',
      ];
      return parts.filter(Boolean).join(' ');
    },
  },
  {
    match: (t) => /last wednesday|what did i do/i.test(t),
    tools: (_t, now, tz) => [{ name: 'list_activity', input: lastWednesdayAt(15, now, tz) }],
    reply: (r) => {
      const ivs = ((r[0]?.outcome.data as { intervals?: O[] } | undefined)?.intervals ?? []).filter(
        (i) => i.isWork !== false,
      );
      if (!ivs.length) return 'Nothing was recorded last Wednesday around 3 pm.';
      const labels = [...new Set(ivs.map((i) => String(i.checkinText ?? i.label ?? 'work')))].slice(0, 2);
      return `Last Wednesday around 3 pm you were on ${labels.map((l) => `**${l}**`).join(' and ')}.`;
    },
  },
];

export function pickScript(text: string): DemoScript | null {
  return SCRIPTS.find((s) => s.match(text)) ?? null;
}

async function runTools(
  req: ChatRequest,
  calls: Array<{ name: string; input: O }>,
): Promise<ToolCallRecord[]> {
  const out: ToolCallRecord[] = [];
  let n = 0;
  for (const c of calls) {
    const call = { id: `demo_call_${++n}`, name: c.name, input: c.input };
    const outcome = req.onToolCall ? await req.onToolCall(call) : { content: '{}', isError: true as const };
    out.push({ call, outcome });
  }
  return out;
}

function result(text: string, toolCalls: ToolCallRecord[]): ChatResult {
  return {
    text,
    toolCalls,
    pendingConfirmations: toolCalls.flatMap((t) =>
      t.outcome.needsConfirmation ? [t.outcome.needsConfirmation] : [],
    ),
    usage: emptyReport(DEMO_MODEL),
    finish: 'end',
  };
}

// ---- structured outputs -------------------------------------------------------------------------------

const PROJECT_HINTS: Array<[RegExp, string]> = [
  [/\b(jobs?|interview\w*|recruit\w*|resume|cv|applications?|offer|linkedin|career|onsite)\b/i, 'Career'],
  [/\b(client|invoice|northwind|globex|initech|contract|proposal)\b/i, 'Client work'],
  [/\b(side project|landing page|launch|beta|signup|waitlist|app store)\b/i, 'Side project'],
  [/\b(course|read|learn|chapter|study|tutorial|book)\b/i, 'Learning'],
  [/\b(gym|doctor|dentist|groceries|rent|family|birthday|run)\b/i, 'Personal'],
];

function guessProject(text: string, names: string[]): string | null {
  for (const [re, name] of PROJECT_HINTS) if (re.test(text) && names.includes(name)) return name;
  return null;
}

function durationMin(text: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)\b/i.exec(text);
  if (!m) return null;
  const v = parseFloat(m[1]!);
  const min = /^h/i.test(m[2]!) ? v * 60 : v;
  return Math.min(600, Math.max(5, Math.round(min)));
}

function cleanTitle(s: string): string {
  const t = s
    .replace(/^\s*(-|\*|•|\d+[.)])\s*/, '')
    .replace(/^(i (need|have|should|must) to|need to|todo:?|remember to|don't forget to)\s+/i, '')
    .replace(
      /\s+(by|before|on)\s+(tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*$/i,
      '',
    )
    .replace(/\s*\(?\d+(\.\d+)?\s*(h|hr|hrs|hours?|m|min|mins|minutes?)\)?\s*$/i, '')
    .replace(/[.!]+$/, '')
    .trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : s.trim();
}

/** Splits a capture into task-sized lines / sentences. */
export function splitCapture(text: string): string[] {
  return text
    .split(/\n+|(?<=[.!?])\s+|;\s*|\s+(?:and then|also)\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 2)
    .slice(0, 6);
}

function projectNamesFromSchema(schema: unknown): string[] {
  // The extraction schema's project field is z.enum(names).nullable(); read the names back from it.
  try {
    const tasks = (schema as { shape: { tasks: { element: { shape: { project: unknown } } } } }).shape.tasks;
    const proj = tasks.element.shape.project as { unwrap?: () => { options?: string[] } };
    return proj.unwrap?.().options ?? [];
  } catch {
    return [];
  }
}

function extractInbox(input: string, schema: unknown): unknown {
  const typed = /<typed_text>\n([\s\S]*?)\n<\/typed_text>/.exec(input)?.[1] ?? '';
  const spoken = /<voice_transcript>\n([\s\S]*?)\n<\/voice_transcript>/.exec(input)?.[1] ?? '';
  const body = [typed, spoken].filter(Boolean).join('\n');
  const names = projectNamesFromSchema(schema);
  const tasks = splitCapture(body).map((line) => ({
    title: cleanTitle(line).slice(0, 120),
    next_action: null,
    done_when: null,
    project: guessProject(line, names) ?? guessProject(body, names),
    goal: null,
    estimate_min: durationMin(line),
    priority: /\b(urgent|asap|today|important)\b/i.test(line) ? 1 : null,
    due_at: null,
    evidence: line.slice(0, 120),
  }));
  return { tasks, goals: [], events: [], updates: [] };
}

function interpretCheckin(input: string, schema: unknown): unknown {
  const period = /<checkin_period start="([^"]+)" end="([^"]+)"/.exec(input);
  const answer = /<answer>\n([\s\S]*?)\n<\/answer>/.exec(input)?.[1]?.trim() ?? '';
  const planned = /<planned>\n([\s\S]*?)\n<\/planned>/.exec(input)?.[1]?.trim() ?? '';
  const names = (() => {
    try {
      const inner = (schema as { _def?: { schema?: unknown }; in?: unknown }) ?? {};
      const obj = (inner as { shape?: O }).shape
        ? inner
        : ((inner as { _def?: { schema?: unknown } })._def?.schema ?? (inner as { in?: unknown }).in);
      const iv = (obj as { shape: { intervals: { element: { shape: { project: unknown } } } } }).shape
        .intervals.element.shape.project as { unwrap?: () => { options?: string[] } };
      return iv.unwrap?.().options ?? [];
    } catch {
      return [];
    }
  })();
  if (!period) return { intervals: [], reason: 'followed plan', next_intent: null };
  const isBreak = /\b(break|lunch|walk|rest|coffee|nap)\b/i.test(answer);
  const project = isBreak ? null : (guessProject(answer, names) ?? guessProject(planned, names));
  return {
    intervals: [
      {
        start: period[1],
        end: period[2],
        project,
        task: null,
        label: cleanTitle(answer || 'Work').slice(0, 80),
        is_work: !isBreak,
      },
    ],
    reason: /\b(instead|but|ended up|got pulled)\b/i.test(answer) ? 'Plans changed.' : 'followed plan',
    next_intent: null,
  };
}

function narrateReview(input: string): unknown {
  const ids = [...input.matchAll(/^\s*\[([^\]]+)\]\s+(.*)$/gm)].map((m) => ({ id: m[1]!, fact: m[2]! }));
  if (!ids.length) throw new NeedsKeyError('anthropic', DEMO_MODE_MESSAGE);
  const first = ids.slice(0, 3);
  return {
    summary: first.map((e) => ({ text: e.fact.slice(0, 160), evidence_ids: [e.id] })),
    suggestion: {
      text: 'Keep the first block of the day for the job search; it is the one that slips most.',
      evidence_ids: [ids[0]!.id],
      action: null,
    },
  };
}

function structuredValue(req: StructuredRequest<never>): unknown {
  const input = textOf(req.input);
  switch (req.schemaName) {
    case 'inbox_extraction':
      return extractInbox(input, req.schema);
    case 'checkin_interpretation':
      return interpretCheckin(input, req.schema);
    case 'review':
      return narrateReview(input);
    case 'checkin_feedback':
      return { feedback: 'Logged. Nice work keeping the plan moving.' };
    default:
      throw new NeedsKeyError('anthropic', DEMO_MODE_MESSAGE);
  }
}

export function createDemoProvider(bus: CommandBus, now: () => Date = () => new Date()): AiProvider {
  return {
    name: 'anthropic',
    model: DEMO_MODEL,
    async chat(req) {
      // "Plan my day": the planner turn (tools limited to the planning set) → propose_schedule.
      if (req.purpose === 'plan_day') {
        const calls = await runTools(req, [{ name: 'propose_schedule', input: {} }]);
        const changes = (calls[0]?.outcome.data as { changeCount?: number } | undefined)?.changeCount ?? 0;
        if (!calls[0]?.outcome.isError && changes > 0)
          return result(
            'Here is a plan for the rest of today from your day template, around your fixed meetings. Apply it to put the blocks on your Timeline.',
            calls,
          );
        // Late in the day (or a day off): plan the next workday instead.
        for (let ahead = 1; ahead <= 3; ahead++) {
          const date = localDateIn(tzOf(bus), new Date(now().getTime() + ahead * 86_400_000));
          const more = await runTools(req, [{ name: 'propose_schedule', input: { date } }]);
          calls.push(...more);
          const n = (more[0]?.outcome.data as { changeCount?: number } | undefined)?.changeCount ?? 0;
          if (!more[0]?.outcome.isError && n > 0)
            return result(
              `Today's working hours are over, so here is a plan for ${ahead === 1 ? 'tomorrow' : date} from your day template. Apply it to put the blocks on your Timeline.`,
              calls,
            );
        }
        return result('Your day is already planned. Open the Timeline to adjust it.', calls);
      }
      const text = lastUserText(req.messages);
      const script = pickScript(text);
      if (!script) throw new NeedsKeyError('anthropic', DEMO_MODE_MESSAGE);
      const calls = await runTools(
        req,
        script.tools(text, now(), tzOf(bus)).filter((c) => bus.has(c.name)),
      );
      return result(script.reply(calls, {}), calls);
    },
    async structured<T>(req: StructuredRequest<never>): Promise<StructuredResult<T>> {
      const raw = structuredValue(req);
      const parsed = (
        req.schema as unknown as { safeParse: (v: unknown) => { success: boolean; data?: unknown } }
      ).safeParse(raw);
      if (!parsed.success) throw new NeedsKeyError('anthropic', DEMO_MODE_MESSAGE);
      return { value: parsed.data as T, usage: emptyReport(DEMO_MODEL), repaired: false };
    },
  } as AiProvider;
}
