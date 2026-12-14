# Founder OS — Contributor guide and conventions

Read [ARCHITECTURE.md](ARCHITECTURE.md) first for the big picture. This guide explains how to add code, and in
particular how to add it **without editing shared files**. Every extension point below is a *file you add*; a central
index never needs editing. This keeps pull requests small and lets several contributors work on different features
at the same time without merge conflicts.

App code lives in `app/`. All commands below run from the `app/` folder of your checkout.

---

## 1. Ground rules

1. **One command layer.** UI, AI, importer, MCP and background jobs write to the DB **only** by running
   commands (`src/core/commands/**`). There are no other DB writers, except the infrastructure tables
   `change_log`, `jobs` and `ai_usage`, which their own services write directly.
2. **Process boundaries.** These are enforced by ESLint (`pnpm lint`):
   - `src/ui/**` (renderer): no runtime imports from `@core/*`, `electron`, `node:*`, `better-sqlite3` or
     `drizzle-orm`. **Type-only** imports (`import type …`) from core are allowed.
   - `src/core/**` (main-process logic): no `electron`, no React, no UI. It runs in plain Node, which is
     why Vitest can test it. Electron-only features go through `getPlatform()` (see §11).
   - `src/shared/**`: types and plain constants only.
   - `electron/**`: Electron glue (windows, tray, IPC, safeStorage). It may import anything.
3. **Avoid editing shared foundation files** (see §2, "Foundation"). If you really need a change there,
   keep it minimal, additive and backward compatible, and call it out in your pull request.
4. **Times:** store UTC ISO strings (`ctx.nowIso`, `new Date().toISOString()`). Convert to the
   `work.timezone` preference only for display and day boundaries (`date-fns-tz`).
5. **IDs:** ULIDs (`newId()` from `src/core/db/ids.ts`). The recorder fills them in for you.
6. **Soft delete:** use `ctx.softDelete()`. Queries must filter `isNull(table.deletedAt)`.
7. **Wording:** say "plan match", never "productive". The AI prompts and review validators enforce this too.

---

## 2. Layout

```
app/
  electron/                 main.ts · preload.ts · ipc.ts · windows.ts · paths.ts · smoke.ts · services.ts
    platform/               electron-platform.ts · secrets.ts (safeStorage) · tray.ts
    services/               <id>.service.ts      ← Electron-side services (auto-discovered)
  src/core/
    bus/                    command bus, recorder, registry, zod helpers
    commands/<domain>/      <name>.cmd.ts        ← commands (auto-discovered)
    db/                     schema.ts · migrations/*.sql · tables/<domain>.ts · fts.ts · seed.ts
    jobs/                   job queue + runner;  any  src/core/**/<type>.worker.ts  is a worker
    preferences/            definePreference;    any  src/core/**/*.prefs.ts  is collected
    platform/               Platform interface (+ in-memory fake for tests)
    services.ts             defineService;       any  src/core/**/<id>.service.ts  is started at boot
    <domain>/               your domain services (pure logic), e.g. scheduler/, ai/, calendar/, mcp/
  src/shared/               bridge, result, commands/events/preferences type maps (declaration merging)
  src/ui/
    app/                    shell, router, shortcuts, theme, undo
    lib/                    ani.ts (typed client) · query.ts (hooks) · collect.ts (sections)
    hooks/<domain>.ts       query hooks per domain
    pages/<Name>/           index.tsx, sections/*.tsx, navBadge.ts, *.action.ts
    panels/AiPanel/         AI side panel (⌘J)
    mini/QuickCheckin/      360×220 check-in window (#/mini/checkin)
    palette/                ⌘K palette; actions in any  src/ui/**/*.action.ts(x)
    components/ui/          shadcn components (generated; add via the shadcn CLI)
  tests/unit/<domain>/  ·  tests/e2e/  ·  tests/helpers/
```

### Foundation and feature areas

The **foundation** is the shared plumbing every feature builds on. Change it only when a feature truly cannot be
built through an extension point, and keep such changes additive:

`electron/*.ts`, `electron/platform/**`, `src/core/{bus,jobs,platform}/**`,
`src/core/db/{client,migrate,registry,ids,fts,seed}.ts`, `src/core/{events,runtime,services}.ts`,
`src/core/preferences/{define,registry,read,core.prefs}.ts`, `src/core/commands/system/**`, `src/shared/**`,
`src/ui/{app,lib,palette}/**` (new `*.action.ts` files are fine), `src/ui/components/{PagePlaceholder,toast}.tsx`,
the config files and `tests/helpers/**`.

Everything else is organised by **feature area**. A feature usually touches the same set of places:

- **Tasks, goals, plan:** `src/core/commands/{projects,goals,tasks,plan,templates,trackers}/**`,
  `src/core/{tasks,goals,plan,templates,trackers}/**`, `src/ui/pages/{Goals,Timeline}/**`,
  `src/ui/hooks/{projects,goals,tasks,plan}.ts`.
- **Sessions, scheduler, check-ins:** `src/core/commands/{sessions,activity,checkins}/**`,
  `src/core/{sessions,activity,checkins,scheduler}/**`, `src/ui/mini/QuickCheckin/**`,
  `electron/services/tray-*.service.ts`.
- **Inbox and AI:** `src/core/commands/inbox/**`, `src/core/{inbox,capture,ai,chat}/**`,
  `src/ui/pages/{Home,Inbox}/**`, `src/ui/panels/AiPanel/**`, `electron/services/hotkeys.service.ts`.
- **Reports, calendar, import/export:** `src/core/commands/{reports,importexport,backup,calendar}/**`,
  `src/core/{reports,metrics,importexport,calendar,backup}/**`, `src/ui/pages/Timeline/review/**`.
- **MCP and web:** `src/core/commands/{mcp,web}/**`, `src/core/{mcp,web}/**`, `src/ui/web/**`,
  `electron/services/{web,mcp-remote-power}.service.ts`.
- **Job search:** `src/core/commands/jobsearch/**`, `src/core/jobsearch/**`, `src/core/db/tables/jobsearch.ts`,
  `src/ui/pages/Jobs/**`.

Shared and append-only: `src/core/db/schema.ts` (see §5) and `package.json` dependencies (add new ones; do not bump
other pins in the same change without a reason).

---

## 3. Running things

| Task | Command |
|---|---|
| Install | `pnpm install` (the postinstall step checks that better-sqlite3 loads) |
| Dev (HMR) | `pnpm dev` — data in `~/Library/Application Support/FounderOS-dev` |
| Typecheck · lint · format | `pnpm typecheck` · `pnpm lint` · `pnpm format` / `pnpm format:check` |
| Unit tests | `pnpm test` (Vitest, in-memory SQLite) · `pnpm test:watch` |
| All static checks + unit | `pnpm check` |
| E2E (built app) | `pnpm test:e2e` (builds, then Playwright-Electron) |
| Smoke (native module etc.) | `pnpm smoke` (dev build) · `pnpm smoke:packaged` (after `pnpm package`) |
| Package DMG (arm64) | `pnpm package` → `dist/Founder OS-<ver>-arm64.dmg`, `dist/mac-arm64/Founder OS.app` |
| E2E on packaged app | `pnpm test:e2e:packaged` |
| Draft a migration | `pnpm db:draft` (writes to `.tmp/drizzle`, see §5) |

- **`ELECTRON_RUN_AS_NODE`:** some shells (IDE or tool hosts) export `ELECTRON_RUN_AS_NODE=1`, which
  makes Electron behave as plain Node (`app` is undefined). Every script strips it. If you launch
  Electron by hand, use `env -u ELECTRON_RUN_AS_NODE …`.
- **Data dir:** `ANI_DATA_DIR=/path` overrides it (tests and smoke checks do this). Packaged builds use
  `~/Library/Application Support/FounderOS/ani.db` (+ `attachments/`, `backups/`, `secrets.json`).
- **Temp files:** keep them in `app/.tmp/` (gitignored). Never write to the real data dirs in tests.
- `<app> --smoke-test [--smoke-secrets]` runs a self-check and exits (see `electron/smoke.ts`).
  `--smoke-secrets` touches the Keychain.
- `--hidden` starts the app in the menu bar without showing the window.

---

## 4. Adding a command

File: `src/core/commands/<domain>/<name>.cmd.ts`. The name is snake_case and **must equal the file
name**. It is discovered automatically (`import.meta.glob`) and becomes an IPC command, an AI tool
(unless `exposeToAi: false`) and an MCP tool (if `exposeToMcp: true`).

```ts
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CommandError, defineCommand } from '../../bus/types';
import { tasks } from '../../db/schema';

const command = defineCommand({
  name: 'complete_task',
  description: 'Mark a task done.',                // one sentence: the AI and MCP tool description
  input: z.object({ id: z.string() }),
  output: z.object({ id: z.string(), completedAt: z.string() }),
  mutates: true,                                   // true → one transaction + change_log + db:changed
  confirm: 'never',                                // 'ai_only' | 'always' (see below)
  exposeToMcp: false,
  run(ctx, input) {                                // sync when mutates: true
    const task = ctx.getOrThrow(tasks, input.id);  // not_found if missing or soft-deleted
    if (task.status === 'done') throw new CommandError('conflict', 'Already done');
    const row = ctx.update(tasks, task.id, { status: 'done', completedAt: ctx.nowIso });
    ctx.afterCommit(() => {/* tray, notifications, windows — runs only if the transaction commits */});
    return { id: row.id, completedAt: row.completedAt! };
  },
});
export default command;

declare module '@shared/commands' {
  interface CommandMap { complete_task: typeof command }   // types window.ani / run() for the renderer
}
```

**Context (`ctx`)**
- `ctx.db`: Drizzle handle (the open transaction for mutating commands). Use it for **reads**.
- Writes go **only** through the recorder, which captures before and after rows for undo:
  `ctx.insert(table, values)` (fills id, created_at, updated_at), `ctx.update(table, id, patch)`,
  `ctx.softDelete(table, id)`, `ctx.hardDelete(table, id)` (rare), and `ctx.getOrThrow(table, id)`.
  `ctx.update` with a patch that changes nothing writes nothing and logs nothing. Background sync can
  call it every run without flooding `change_log`.
- `ctx.now`, `ctx.nowIso`, `ctx.actor` (`user|ai|mcp|import|system`), `ctx.batchId`, `ctx.changes`.
- `ctx.run('other_command', input)`: runs a nested command in the **same transaction and batch**, so
  one undo reverts everything. Use this for `apply_schedule`, the importer and accept-extraction.
- `ctx.enqueueJob(type, payload, { runAfter })`: queues a job in the same transaction (§9).
- `ctx.emit(event, payload)`: emits a renderer event after commit (`db:changed` is emitted automatically).

**Rules**
- `mutates: true` ⇒ `run` **must be synchronous** (better-sqlite3 transactions cannot span `await`).
  Do the async work (AI, network, files) first, in a job or a read-only command, then call a mutating
  command with the result.
- `mutates: false` ⇒ read-only. It may be `async`, and the recorder methods throw `read_only`.
- Throw `CommandError(code, message, field?)` to abort and roll back. Common codes: `validation_error`
  (automatic, from Zod, with `field`), `not_found`, `conflict`, `invalid_reference` (FK), `read_only`,
  `confirmation_required`, `nothing_to_undo`, `already_undone`, `unavailable`, `internal`. SQLite
  UNIQUE violations become `conflict` and FK violations become `invalid_reference` automatically.
- Output is validated with the output schema too, and a failure rolls back (`invalid_output`).
- **Set `exposeToAi` explicitly** (the AI assistant can do everything the UI can). `true` for every
  user-facing command; `false` only with a reason in `src/core/chat/exposure.ts` (`AI_HIDDEN`). The audit test
  `tests/unit/chat/exposure.test.ts` enforces both.
- `confirm`: `'ai_only'` → actor `ai` must pass `{ confirmed: true }`. `'always'` → actors `ai` and `mcp`
  must. The caller shows a preview and the user confirms. UI code is responsible for its own previews.
  Bulk AI changes (`apply_schedule`, >3 entities) use `'always'`.
- Enforce invariants inside commands (overlap trimming, fixed/protected blocks). The DB already has
  partial unique indexes for "one running session" and "one pending check-in". A violation surfaces
  as `conflict`.
- Binary input (audio, images): use `bytes()` from `src/core/bus/zod.ts`. A `Uint8Array` or
  `ArrayBuffer` from the renderer arrives intact through `window.ani.run` (structured clone).
  Store files under `platform.paths.attachments` with **relative** paths in the DB.
- Shared Zod output shapes for a domain go in `src/core/commands/<domain>/schemas.ts`.
- Calling commands from main-side code: `bus.run(name, input, { actor: 'system' | 'ai' | 'mcp' | 'import' })`
  returns `CommandResult` and **never throws**. Check `res.ok`.
- Catalog for the AI and MCP layers: `bus.list()` gives name, description, flags and JSON Schemas
  (`z.toJSONSchema`, input side).

**Undo:** the `undo` command (⌘Z in the UI) replays one batch's `change_log` rows in reverse. With no
`batchId` it picks the newest batch that is not undone, not an undo, and not by actor `system`. It
refuses with `conflict` when a row changed after that batch. History is pruned after 30 days. A batch
made by actor `system` (for example background sync) is never picked by ⌘Z. Pass its `batchId`
explicitly to undo it.

---

## 5. Database

- `src/core/db/schema.ts` holds the core schema (projects, goals, tasks, plan blocks, sessions, activity, check-ins,
  inbox, preferences, reviews, imports, change log, jobs, AI usage, calendar links). All tables have `id`,
  `created_at`, `updated_at` and `deleted_at`. `fts_docs` is FTS5; use `upsertFtsDoc`,
  `deleteFtsDoc` and `searchFts` from `src/core/db/fts.ts` inside your commands.
- **New table in your domain:** put it in `src/core/db/tables/<domain>.ts` (export the `sqliteTable`).
  It is auto-registered for undo and the drift test, so you do not touch `schema.ts`.
- **New column on an existing table:** append it at the end of that table's column list in
  `schema.ts`. Keep the edit small, because other changes may touch nearby lines.
- **Every schema change needs a migration**: `src/core/db/migrations/YYYYMMDDHHmm_<domain>_<slug>.sql`.
  They are applied once each, sorted by file name, in a transaction, and tracked in `_migrations`.
  There is no journal file, so parallel branches never conflict. To draft the SQL, run
  `rm -rf .tmp/drizzle && pnpm db:draft`. It writes the full `CREATE` SQL for the current schema to
  `.tmp/drizzle/`. Copy the statements for your new table or index, and write new columns as
  `ALTER TABLE <t> ADD COLUMN …`. Migrations are **additive** and **immutable once merged**.
  Never edit a merged migration.
- `tests/unit/db/migrations.test.ts` fails when `schema.ts` (and `tables/*.ts`) and the migrations
  disagree on columns, NOT NULL or indexes. Run `pnpm test` after any schema change.
- Templates, the weekly project map and other starter content are not created by migrations; they arrive with the
  first-run seed (`src/core/importexport/seed.ts`), which you confirm in a preview.
- JSON columns use `text({ mode: 'json' }).$type<…>()`. Booleans use `integer({ mode: 'boolean' })`.
- WAL mode, `foreign_keys=ON`, `busy_timeout=5000`. The DB is owned by main only.
- First-run defaults (`src/core/db/seed.ts`): the 5 default projects (Career, Side project, Client work,
  Learning, Personal) and every registered preference default. These are
  system bookkeeping (not change-logged, so they cannot be undone).
- Background or sync commands run as actor `system` and must not create no-op change_log rows. The
  recorder already skips unchanged updates. Do not `insert` a row you could `update`.

---

## 6. Preferences

Add `src/core/<domain>/<domain>.prefs.ts` (any `*.prefs.ts` under `src/core` is collected):

```ts
import { z } from 'zod';
import { definePreference } from '../preferences/define';

export const cadence = definePreference({
  key: 'checkin.cadence_minutes',        // dotted, prefixed with your domain; must be unique
  description: 'Minutes between check-ins.',
  schema: z.number().int().min(15),
  default: 60,
});

declare module '@shared/preferences' {
  interface PreferenceMap { 'checkin.cadence_minutes': number }
}
```

- Read in main: `getPreference(db, key)` (typed; stored value if valid, otherwise the default).
- Read in the renderer: `usePreference(key)` / `usePreferences()`. Write: `useSetPreference()` →
  the `set_preference` command (validates known keys, so it is undoable).
- Missing keys are seeded on startup, so a new default appears automatically.
- Core keys: `work.hours` (per weekday `{start,end}` or `null`), `work.timezone`, `ui.theme`,
  `system.launch_at_login`, `ai.provider` (`anthropic` | `openai`), `ai.models`
  (`anthropic.main`, `openai.main`, `openai.transcribe`), `ai.daily_auto_cap`, `inbox.auto_process`,
  `checkin.cadence_minutes`, `hotkeys` (`quickCapture` ⌥⇧Space, `voiceCapture`, `screenshotCapture`), `mcp`.
- Unknown keys are allowed (learned or AI preferences). `source: 'ai_suggested'` starts unaccepted.
- React to changes in main: `rt.events.on('db:changed', e => e.entities.includes('preferences') && …)`.

---

## 7. Secrets

- Commands: `set_secret { name, value }`, `delete_secret { name }`, `get_secret_status { names }`
  (booleans only). Values **never** come back to the renderer and are never logged or change-logged.
  These commands have `exposeToAi: false`.
- Names: lowercase dotted: `anthropic.api_key`, `openai.api_key`, `google.client_secret`,
  `google.refresh_token`, `mcp.token`.
- Main-side use: `getPlatform().secrets.get(name)` (string or null). It is encrypted with safeStorage
  (Keychain) in `<userData>/secrets.json`.
- Renderer: `useSecretStatus(names)` / `useSetSecret()` from `src/ui/hooks/secrets.ts`
  (they invalidate through the `secrets:changed` event).
- Unsigned or ad-hoc builds: each rebuild has a new signature, so macOS may ask once for Keychain
  access ("Founder OS Safe Storage").

---

## 8. Events

- Main → renderer events are typed in `AniEvents` (`src/shared/events.ts`). To add one, augment it
  from your own file:
  `declare module '@shared/events' { interface AniEvents { 'checkin:due': { checkinId: string } } }`.
- Emit from commands with `ctx.emit(...)` (after commit), or from services with `rt.events.emit(...)`.
- Listen in the renderer: `onEvent(name, cb)` from `src/ui/lib/ani.ts` (returns an unsubscribe function).
- Built-ins: `db:changed` (after every committed mutation: `{ batchId, command, actor, entities, changeCount }`),
  `secrets:changed`, `jobs:updated`, `ui:navigate` (`{ path }`, which the shell navigates to).

---

## 9. Background jobs

Add `src/core/<domain>/<type>.worker.ts`. The type **must equal the file name**. Convention:
`<domain>.<verb>`, for example `inbox.transcribe.worker.ts` exports type `'inbox.transcribe'`.

```ts
import { z } from 'zod';
import { defineWorker, PermanentJobError, RetryJobError } from '../jobs/define';

export default defineWorker({
  type: 'inbox.transcribe',
  payload: z.object({ inboxItemId: z.string() }),
  maxAttempts: 6,          // default 6
  baseDelayMs: 30_000,     // backoff: 30 s, 60 s, 2 min … capped at maxDelayMs (default 1 h)
  async run(payload, { bus, db, attempt }) {
    // async work allowed here; write ONLY through commands:
    const res = await bus.run('set_inbox_transcript', { ... }, { actor: 'system' });
    if (!res.ok) throw new PermanentJobError(res.error.message);   // fail now, no retries
    // throw new RetryJobError('offline', 60_000) to retry at a specific delay
    // any other throw → retry with exponential backoff until maxAttempts → status 'failed'
  },
});
```

- Enqueue from a command with `ctx.enqueueJob('inbox.transcribe', { inboxItemId })`. It is
  transactional, and the runner is woken immediately.
- One job runs at a time, in `run_after` order. The runner polls every 15 s. Jobs left `running` by a
  crash are re-queued on start. Statuses: `queued`, `running`, `done`, `failed`.
- Respect `ai.daily_auto_cap` inside AI workers (that is the AI domain's responsibility).

---

## 10. Long-running services (timers, servers, hotkeys)

Add `src/core/<domain>/<id>.service.ts` (no `electron` import), or `electron/services/<id>.service.ts`
(may import `electron`, for example `globalShortcut`, `powerMonitor`, `desktopCapturer`). The id must
equal the file name. Services start at boot after the DB, bus, IPC, tray and job runner are up. They
are not started in tests or the smoke check.

```ts
import { defineService } from '@core/defineService';   // core services: NOT '@core/services' (it globs them: cycle)
export default defineService({
  id: 'scheduler',
  order: 10,
  start({ rt, platform }) {
    const t = setInterval(() => void rt.bus.run('scheduler_tick', {}, { actor: 'system' }), 30_000);
    return () => clearInterval(t);         // optional stop function, called on quit
  },
});
```

A service that fails to start is logged and skipped, and never blocks boot.

**Ports pattern:** if core logic needs an Electron capability that `Platform` does not have, keep a
small setter in your domain (for example `src/core/capture/port.ts` with
`setCapturePort(impl)` / `getCapturePort()`). Fill it from an `electron/services/*.service.ts`, and use
a fake in tests. Do not extend the `Platform` interface for one domain's needs.

---

## 11. Platform services (main side)

`getPlatform()` from `src/core/platform`:
- `setTrayTitle(text)`: menu-bar text (for example `▶ Interview prep 0:35`). `''` restores the
  placeholder `◦ Founder OS`. Shortcut: `setTrayTitle()` export.
- `setTrayStatus({ currentTask, elapsed, running })`: updates the menu-bar dropdown.
  The dropdown shows the current task and timer, Pause / Finish / Skip, Quick voice dump, Capture
  thought, Quick Check-in, Open today's plan, Open Founder OS and Quit. Its items run the commands named
  in `src/shared/tray.ts` (`TRAY_COMMANDS`: `pause_session`, `stop_session`, `skip_current_block`,
  `start_voice_capture`, `open_quick_capture`) with input `{}` and actor `user`. Implement those
  commands with an input schema that accepts `{}`. Until a command exists, the item shows a
  "not available yet" notification.
- `notify({ title, body, silent, onClick })`: plain notification (no actions, unsigned build).
- `openQuickCheckin(params)` / `closeQuickCheckin()`: 360×220 always-on-top window at `#/mini/checkin?…`.
  Every check-in shows a notification **and** opens this window, because unsigned builds cannot show
  actionable notifications.
- `showMainWindow(path?)`, `setLaunchAtLogin(on)` (packaged only), `secrets`, and
  `paths.{userData,attachments,backups}`.
- Tests: `createTestEnv()` installs `memoryPlatform()`, so you can inspect `env.platform.calls` and
  `env.platform.trayTitle`.

**Extra windows:** from Electron-side code, call `openAuxWindow(key, { route, width, height, show,
alwaysOnTop, frame, title, position, html })` from `electron/windows.ts`. A hidden recorder window is
`show: false`. Prefer a **hash route in the main renderer**: add the route component under
`src/ui/mini/<Name>/` or `src/ui/hidden/<Name>/` and its `<Route>` in `src/ui/app/App.tsx` (one line;
the only foundation edit allowed for this). If a separate bundle is truly needed, add
`src/ui/<name>.html` (every `src/ui/*.html` becomes a renderer entry automatically) and pass
`html: '<name>.html'`. All windows share the one preload, so they only ever see `window.ani`
(`run` + `on`). Do not add a second preload API. (The hidden audio recorder is the one exception: it has its own
narrow preload that is never loaded into app windows.)

---

## 12. Renderer: calling commands and query hooks

- `run(name, input)` from `src/ui/lib/ani.ts`: typed by `CommandMap`. Resolves with data, rejects with
  `AniError { code, field, message }`. `runResult()` returns the raw `CommandResult`.
- Query hooks go in `src/ui/hooks/<domain>.ts`:

```ts
import { useCommandMutation, useCommandQuery } from '../lib/query';

export function useTasks(projectId?: string) {
  return useCommandQuery('list_tasks', { projectId }, { entities: ['tasks'] });
}
export function useCompleteTask() {
  return useCommandMutation('complete_task');
}
```

- `entities` lists the **table names** the query reads. It refetches when a `db:changed` event touches
  one of them (no manual invalidation needed after mutations). If you omit it, the query refetches on
  every DB change. Use `'secrets'` for secret-status queries.
- Query keys are `['cmd', name, input]` (`commandKey()`).
- Zustand is for **UI-only state** (panel open, selection, drafts). Domain data comes from the DB via
  queries. A domain store lives in `src/ui/pages/<Name>/store.ts`. The shell store is
  `src/ui/app/store.ts` (`aiPanelOpen`, `paletteOpen`).
- Toasts: `toast(message, 'info' | 'success' | 'error')` from `src/ui/components/toast.tsx`.
- UI kit: shadcn/ui in `src/ui/components/ui/` (Radix via `radix-ui`, Tailwind v4, tokens in
  `src/ui/styles.css`). To add a component: `pnpm dlx shadcn@latest add <name>`. Afterwards, check
  that imports use `@ui/lib/utils` (the CLI sometimes writes `from "cn"`) and remove any stray
  dependency it added. Shared composite components go in `src/ui/components/<Name>.tsx`, and
  domain-specific ones stay in your page folder.
- Dark-first. Use the semantic tokens (`bg-card`, `text-muted-foreground`, `border` …), never raw hex,
  except project colours (`project.color`).
- Page frame and empty state: `PageFrame` and `EmptyState` from `src/ui/components/PagePlaceholder.tsx`
  (one primary button per screen; an empty state is one sentence and one button).

---

## 13. Pages, sections, nav badges

- Each page is a folder: `src/ui/pages/<Name>/index.tsx` (default export). Routes are fixed in
  `src/ui/app/App.tsx`. Home, Inbox, Timeline, Goals, Jobs and Settings already exist.
- **Today** and **Settings** are assembled from `sections/*.tsx` (auto-collected, sorted by `order`). Today's
  sections render in the right rail of **Home** (`/`, the AI chat page), about 340 px wide: keep them compact
  (container queries `@container` / `@max-md:` work):

```tsx
import type { SectionMeta } from '../../../lib/collect';
export const section: SectionMeta = { id: 'working-hours', title: 'Working hours', order: 100 };
export default function WorkingHoursSection() { /* … */ }
```

  Reserved `order` ranges:
  - Settings: Working hours 100 · Check-in cadence 200 · Projects & areas 300 · AI (keys, models, cap,
    usage) 400 · Google Calendar 500 · MCP 600 · Import/Export 700 · Backups 800 · Hotkeys 850 ·
    Appearance 900 · Startup 910.
  - Today: NOW 10 · NEXT 20 · CHECK-IN 30 · OUTCOMES 40 · metrics line 50.
  - Each section gets a DOM id `settings-<id>` / `today-<id>` for deep links.
- Other pages may use the same pattern: `collectSections(import.meta.glob('./sections/*.tsx', { eager: true }))`.
- Nav badge (for example the Inbox count): `src/ui/pages/<Name>/navBadge.ts` exporting
  `useNavBadge(): number | null`.

---

## 14. ⌘K palette actions and parsers

- Static actions: any `src/ui/**/*.action.ts(x)` with a default export of one `PaletteAction` or an
  array of them. Put them in your page folder, for example `src/ui/pages/Goals/goals.action.ts`:

```ts
import { Target } from 'lucide-react';
import { defineAction } from '../../palette/define';
export default defineAction({
  id: 'goals.new', title: 'New goal…', section: 'Goals', icon: Target, keywords: ['add'],
  run: (ctx) => ctx.navigate('/goals?new=1'),   // ctx: navigate, run, toast, query, close
});
```

- Free-text parsers ("add task fix login 90m Client work"): `src/ui/**/*.parser.ts` with a default export of
  `defineParser({ id, parse(text) => PaletteAction[] })`. They run on every keystroke, so keep them
  local and fast. The AI fallback is the inbox/AI domain's parser, which returns a "Ask AI: …" action.
- Action ids are `<domain>.<verb>` and globally unique.
- Global shortcuts (foundation): ⌘K palette, ⌘J AI panel, ⌘Z undo (ignored while typing), ⌘1–5 pages,
  ⌘, settings. Page-local shortcuts (Space on Today, ⌘N quick add) belong to the page that uses them.

---

## 15. Testing

- **Unit (Vitest):** `tests/unit/<domain>/*.test.ts` (or colocated `src/**/*.test.ts`).

```ts
import { createTestEnv, expectOk } from '../../helpers/db';
const env = createTestEnv();            // in-memory DB, all migrations, seeded, memory platform
env.clock.now = new Date('2026-12-15T04:30:00Z');   // controls ctx.now for subsequent commands
const task = expectOk(await env.bus.run('create_task', { title: 'x' }));
env.emitted;                            // every event, in order
env.platform.calls;                     // tray / notify / window calls
env.close();
```

  Options: `createTestEnv({ seed: false, extraCommands: [...], now })`. Test-only commands go in
  `extraCommands` (never in `src/core/commands`). Jobs: `createJobRunner({ db, bus, workers: [w], clock })`
  then `await runner.tick()` (see `tests/unit/jobs/runner.test.ts`).
- **E2E (Playwright-Electron):** `tests/e2e/*.spec.ts` with `launchApp()` from `tests/e2e/launch.ts`
  (temp data dir, built app; set `ANI_E2E_EXECUTABLE` for the packaged app). Use `data-testid`s.
  Call commands through `page.evaluate(() => window.ani.run(...))` to seed state.
- Before opening a pull request: `pnpm check && pnpm test:e2e`.
  Packaging changes: `pnpm package && pnpm smoke:packaged`.

---

## 16. Dependencies and packaging

- Pin exact versions (`pnpm add pkg@x.y.z`).
- **Main-process runtime deps** go in `dependencies`. They are externalized and shipped in the asar.
  **Renderer-only deps** (React, UI libs) go in `devDependencies`. Vite bundles them, and putting them
  in `dependencies` bloats the app.
- Native modules: prefer N-API prebuilt packages. better-sqlite3 13 ships N-API prebuilds that load in
  both Node (Vitest) and Electron, so nothing is compiled. `npmRebuild` is off. If you add a module
  that needs compiling, run `pnpm rebuild:native` (`electron-builder install-app-deps`). Note:
  node-gyp fails silently in paths with spaces ("Founder OS"), so verify with `pnpm smoke:packaged`.
- Packaging: `electron-builder.config.cjs`. The default is an **ad-hoc** signed arm64 DMG with no
  hardened runtime or notarization. Developer ID signing turns on with `CSC_LINK` (+ `CSC_KEY_PASSWORD`)
  or `CSC_NAME`. Notarization also needs `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID`
  (or `APPLE_API_KEY` + `APPLE_API_KEY_ID` + `APPLE_API_ISSUER`). Entitlements are in
  `build/entitlements.mac.plist` (JIT, library validation off, audio input, network).
  `NSMicrophoneUsageDescription` is set.
- Renderer CSP is injected at build time (`electron.vite.config.ts`). It allows only `'self'`,
  `data:`/`blob:`/`file:` media and images, and no remote connections. The renderer never calls
  remote APIs; main does.

---

## 17. Commits and pull requests

- Small, logical commits with clear messages.
- In the pull request description, list any foundation file you had to touch and why, plus any new migration,
  preference, event or MCP tool.
- New AI- or MCP-reachable commands need a sentence on why they are safe to expose (or a reason in
  `src/core/chat/exposure.ts` if they are hidden from the AI).
- Security-sensitive changes (MCP, OAuth, web access, secrets) should update [SECURITY.md](SECURITY.md).
