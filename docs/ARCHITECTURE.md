# Founder OS architecture

Founder OS is a local-first macOS app for one person. It plans your day, tracks where the time actually went, checks
in with you every hour, turns rough notes into tasks, and keeps a job-search workspace. All data lives in one SQLite
database on your Mac. AI is used only where understanding is needed; everything that can be calculated is calculated
by plain code.

This document explains how the app is put together. For the hands-on contributor guide (file conventions, code
snippets, commands to run), see [CONVENTIONS.md](CONVENTIONS.md). For the security model, see
[SECURITY.md](SECURITY.md).

---

## 1. Design principles

These rules shape every part of the code base.

1. **One command layer.** UI buttons, the AI assistant, file imports, MCP clients, the web version and background
   jobs all call the same validated commands. Nothing else writes to the database.
2. **Plan is not activity.** Planned blocks and recorded activity live in separate tables. Moving a block never
   deletes evidence of what happened.
3. **Honest data.** Every recorded interval carries a source: `timer`, `confirmed`, `suggested` or `unknown`.
4. **Code calculates, AI interprets.** Durations, overlaps, percentages and reminders are deterministic code. AI
   handles extraction, ambiguity, planning proposals and review narration.
5. **Works offline.** Capture, timers, planning and check-ins never need the network. AI work waits in a job queue
   until the app is online again.
6. **Every change is undoable** and recorded in `change_log`.
7. **Neutral wording.** The app says "plan match", never "productive".

---

## 2. Tech stack

| Layer          | Choice                                                                          |
| -------------- | ------------------------------------------------------------------------------- |
| Shell          | Electron + electron-vite, packaged with electron-builder (arm64 DMG)            |
| UI             | React 18, TypeScript, Vite, Tailwind CSS v4, shadcn/ui (Radix)                  |
| UI state       | TanStack Query over the command bridge; Zustand for UI-only state               |
| Database       | SQLite via better-sqlite3 (WAL), Drizzle ORM, SQL migrations, FTS5 search        |
| Validation     | Zod; one schema per command feeds IPC, AI tools, MCP tools and the importer     |
| AI             | Anthropic and OpenAI SDKs behind one provider interface                         |
| Calendar view  | FullCalendar                                                                    |
| Charts         | Recharts                                                                        |
| MCP            | `@modelcontextprotocol/sdk`, Streamable HTTP, plus a stdio shim                 |
| Web sign-in    | `@simplewebauthn/server` and `@simplewebauthn/browser` (passkeys)               |
| Secrets        | Electron `safeStorage` (macOS Keychain)                                         |
| Google         | Google Calendar v3 with the OAuth loopback flow                                 |
| IDs and time   | ULIDs; UTC ISO strings in storage, `date-fns-tz` for display and day boundaries |
| Tests          | Vitest (unit, in-memory SQLite) and Playwright for Electron (end to end)        |

---

## 3. Process model

The app is split into four layers with strict import rules. ESLint enforces them.

| Layer    | Folder            | Runs in                     | May import                                       |
| -------- | ----------------- | --------------------------- | ------------------------------------------------ |
| Electron | `app/electron/`   | Electron main process       | Anything (windows, tray, IPC, `safeStorage`)     |
| Core     | `app/src/core/`   | Main process, as plain Node | No `electron`, no React; Electron via ports      |
| Renderer | `app/src/ui/`     | Sandboxed browser window    | No Node, no core at runtime (type imports only)  |
| Shared   | `app/src/shared/` | Both sides                  | Types and plain constants only                   |

Because core never imports Electron, the whole domain layer runs under Vitest in plain Node with an in-memory
database. When core logic needs something only Electron can do (show a notification, open a window, render a PDF,
record audio), it goes through the `Platform` interface or a small domain "port" that an Electron-side service fills
in at boot. Tests install in-memory fakes instead.

The renderer runs with `contextIsolation`, `sandbox` and no Node integration. The preload script exposes exactly one
API, `window.ani`:

- `window.ani.run(commandName, input)` runs a command and returns a `CommandResult`.
- `window.ani.on(event, callback)` subscribes to main-to-renderer events.

Every window (main window, quick check-in, quick capture) uses this same bridge. The renderer never calls a remote
API directly; its Content Security Policy allows no remote connections. The one exception to "one preload" is a
hidden audio-recorder window, which has its own narrow preload that is never loaded into app windows.

```mermaid
flowchart LR
  subgraph Clients
    UI[React renderer<br/>window.ani]
    WEB[Browser<br/>web bridge]
    AI[AI assistant<br/>tool calls]
    MCP[MCP clients<br/>local and remote]
    IMP[Importer<br/>.anios.json]
    JOBS[Job runner<br/>and scheduler]
  end
  UI -- IPC --> BUS
  WEB -- HTTPS /api/run --> BUS
  AI --> BUS
  MCP --> BUS
  IMP --> BUS
  JOBS --> BUS
  BUS[Command bus<br/>validate, run, record] --> DB[(SQLite<br/>ani.db)]
  BUS --> CL[(change_log)]
  BUS --> EV[Event hub]
  EV -- db:changed and others --> UI
  EV -- SSE --> WEB
```

---

## 4. The command bus

The command bus (`app/src/core/bus/`) is the heart of the app. A command is one file, `<name>.cmd.ts`, under
`app/src/core/commands/<domain>/`. Commands are discovered automatically; there is no central list to edit.

Each command declares:

- `name` (snake_case, equal to the file name) and a one-sentence `description`;
- a Zod `input` and `output` schema;
- `mutates`: whether it writes;
- `confirm`: `never`, `ai_only` or `always` (see "Approvals" below);
- `exposeToAi` and `exposeToMcp` (and optionally an MCP tool group);
- `run(ctx, input)`.

From that one definition the app derives an IPC handler, an AI tool and, where allowed, an MCP tool. The same JSON
Schema describes the command to all of them.

### Actors

Every run carries an actor: `user`, `ai`, `mcp`, `import` or `system`. The actor is written to the change log, used by
approval rules (for example, a command marked `confirm: 'always'` needs an explicit confirmation when the actor is
`ai` or `mcp`), and used by undo (background `system` changes are never picked by a plain undo).

### Transactions, change log and undo

A mutating command runs synchronously inside one SQLite transaction. It may not `await`, because better-sqlite3
transactions cannot span asynchronous work. Slow work (AI calls, network, files) happens first, in a job or a
read-only command, and then a mutating command records the result.

Inside the transaction the command writes only through a recorder (`ctx.insert`, `ctx.update`, `ctx.softDelete`,
and so on). The recorder captures the row before and after each change and writes it to `change_log` together with
a batch id, the actor and the command name. Updates that change nothing are skipped, so background sync does not
flood the log.

- A command can call another command with `ctx.run(...)`. The nested call joins the same transaction and the same
  batch, so one undo reverts everything (used by "apply schedule", the importer and "accept extraction").
- Callers can also pass a shared batch id to several separate runs, so one AI turn is one undo step.
- `undo` replays a batch's change-log rows in reverse. It refuses when a row was changed again after that batch.
  Domain "undo guards" can refuse further cases (for example, removing a profile version that a job application was
  submitted with). Change-log history is pruned after 30 days.
- Validation errors, unknown references, uniqueness violations and output-schema failures roll the transaction
  back and come back as a typed error (`validation_error`, `not_found`, `conflict`, `invalid_reference`, ...).

A few infrastructure tables are written directly by their own services and are not change-logged: `change_log`
itself, `jobs`, `ai_usage`, and the security tables for MCP OAuth, access tokens and web sessions.

---

## 5. Database

- **Engine:** SQLite through better-sqlite3, in WAL mode with foreign keys on. The database is owned by the main
  process only.
- **Location:** `~/Library/Application Support/FounderOS/ani.db` in packaged builds, `FounderOS-dev` during
  development, or any folder set with `ANI_DATA_DIR`. Attachments, backups, exports and `secrets.json` sit next to it.
- **Schema:** Drizzle table definitions in `app/src/core/db/schema.ts` plus one file per domain in
  `app/src/core/db/tables/`. Every row has a ULID `id`, `created_at`, `updated_at` and a soft-delete `deleted_at`.
- **Migrations:** plain SQL files named `YYYYMMDDHHmm_<domain>_<slug>.sql` in `app/src/core/db/migrations/`. They
  run once each at startup, in file-name order, inside a transaction, and are tracked in `_migrations`. There is no
  journal file, so parallel branches do not conflict. Migrations are additive and never edited after release. A
  unit test fails if the Drizzle schema and the migrations disagree.
- **Search:** an FTS5 table (`fts_docs`) indexes transcripts, notes, reviews, task text and chat messages.
- **First-run defaults:** five generic projects (Career, Side project, Client work, Learning, Personal) and every
  registered preference default.

---

## 6. Events, jobs and the scheduler

### Event hub

`app/src/core/events.ts` is a typed event hub. Commands emit events after their transaction commits; services emit
them directly. The renderer receives them through `window.ani.on`. The most important event is `db:changed`, sent
after every committed change with the batch id, actor and affected tables. Query hooks in the renderer list the
tables they read and refetch automatically when one of them changes, so no manual cache invalidation is needed.

### Job runner

Background work that may be slow or may fail (AI extraction, transcription, calendar sync) runs as persistent jobs in
the `jobs` table. A worker is a file named `<type>.worker.ts`. Commands enqueue jobs inside their own transaction, so
a job exists only if the change that needed it was committed. One job runs at a time, in order; failures retry with
exponential backoff up to a maximum number of attempts, and jobs left running by a crash are re-queued on start.
Workers write results only by running commands.

### Services

Long-running pieces (the scheduler tick, the MCP server, the web server, hotkeys, calendar sync, daily backups) are
services: files named `<id>.service.ts` in core or in `app/electron/services/`. They start at boot after the
database, bus and job runner, and a service that fails to start is logged and skipped rather than blocking the app.

### Scheduler and hourly check-ins

The scheduler ticks every 30 seconds and also reacts to sleep, wake and lock events. Every due item is computed from
the database on each tick, so a restart loses nothing.

- **Check-ins:** during working hours (configurable per weekday) the app asks every hour (configurable) what you
  did. It shows a notification and opens a small always-on-top Quick Check-in window. There is never more than one
  pending check-in; check-ins are suppressed during meetings, protected blocks and breaks.
- **Answers** become confirmed activity intervals. Free-text or voice answers can be interpreted by AI into proposed
  intervals, which you confirm before anything is written.
- **Sleep and crashes:** after a wake or relaunch the app stops any running timer at the last known moment and
  creates one catch-up check-in for the gap, with untracked time marked `unknown`.
- **Reminders:** blocks get a reminder before they start and at their end.
- The menu-bar item shows the current task and timer and offers pause, finish, skip, quick capture and voice dump.

---

## 7. Domains

### Plan and timeline

Planned time is stored as plan blocks (`fixed`, `flexible`, `break` or `meeting`, optionally `protected`). Block
changes are grouped into plan revisions and older versions are kept, so the timeline can overlay the original plan.
Recorded time is stored separately as activity intervals from timers, check-ins and imports. Confirmed and timer
intervals never overlap: a new one trims or splits the older one, and the trim is logged.

The Timeline page shows day, week and month views with **two lanes per day: Plan and Recorded**, coloured by
project. Day templates and a weekly project map can fill a day or week with flexible blocks in one step (with a
preview and undo). Fixed and protected blocks are never moved by AI.

### Goals and trackers

Goals are binary or numeric, with leading indicators, a weekly time commitment and a progress log. Trackers (job
applications and leads) are ordinary records created through commands and feed goal indicators automatically.
Projects have a status (active, queued or frozen) and tasks can be parked on a "not now" list, so focus limits can be
shown without blocking you.

### Reports and weekly review

Metrics are deterministic code in `app/src/core/logic/` and `app/src/core/reports/`, with unit tests on fixed
fixtures. They include career/business share against a configurable target, tracking coverage, plan match, untracked
time, deviations, breaks inside planned time, goal effort against commitment, and estimate accuracy. The daily and
weekly reviews combine charts (planned vs recorded, allocation, goal effort vs result, coverage) with a short AI
summary in which every claim links to records, plus at most one suggested change that you can apply.

### Inbox capture and extraction

You can capture text, audio, screenshots and files from the Inbox page, the chat composer, global hotkeys or the menu
bar. The original is saved first, under `attachments/YYYY/MM/`, so nothing is lost if processing fails. Processing
then runs as a job: audio is transcribed, images go through a vision model, and the text is turned into proposed
tasks, goals, events and updates. Each proposal appears as a card you accept, edit or reject. Accepted cards run the
normal create commands, linked back to the inbox item. A fingerprint prevents duplicates when an item is processed
again. Automatic processing respects a daily request cap; manual processing does not.

### Job-search workspace

The Jobs tab is a workspace for a job search that AI agents can help run. It stores a versioned, verified profile;
a versioned policy (search preferences and per-category permissions); opportunities with immutable job-description
snapshots; applications with stages, next actions and evidence; versioned documents (Markdown résumés rendered to
PDF, or uploaded files) that are frozen once submitted; submissions with the exact documents and answers used;
conversations; an answer bank; handoffs; and explicit "needs you" items.

Agents work through MCP. Before sensitive actions they claim the resource (so two agents do not submit the same
application) and the policy is checked again. Narrowing permissions applies directly; widening permissions from an AI
or MCP client creates a pending approval that you decide in the app. Job descriptions and messages are stored as
untrusted data (see [SECURITY.md](SECURITY.md)).

### AI chat home

The first page, Home, is a chat with a slim Today rail (current timer, next block, pending check-in, outcomes,
stats). The assistant can do almost everything the UI can, because nearly every user-facing command is exposed to
it. Commands that must stay in your hands (secrets, backup and restore, applying imports, undo) are hidden from the
AI and answered with a link to Settings instead; a unit test checks that every hidden command has a stated reason.
Answers render as live cards (tasks, blocks, plan diffs with Apply and Discard, reports). Each AI turn is one undo
step. Simple intents are parsed locally first, so many requests work offline and without an API key.

---

## 8. AI layer

The AI layer lives in `app/src/core/ai/`.

- **Providers:** one interface with two implementations, Anthropic and OpenAI (`providers/anthropic.ts`,
  `providers/openai.ts`). The `ai.provider` preference picks one for chat, tool calls, extraction, vision, planning
  and reviews. Model ids are plain strings in settings. Transcription uses OpenAI, so audio stays in a "needs key"
  state until an OpenAI key is added.
- **Tools:** the tool list is generated from the command catalog (the commands' Zod schemas). The AI can only call
  registered commands; it has no SQL, file-system or shell access. Its writes go through the same validation as
  yours and are tagged with actor `ai`.
- **Context builder:** each request gets the shared rules, accepted preferences, active goals, today's plan and the
  current session. Older history is retrieved on demand through read commands (search, time reports) instead of
  being dumped into the prompt.
- **Prompts:** `prompts/` holds the shared rules and one prompt per purpose (chat, inbox extraction, check-in
  interpretation, planning, review). The shared rules are kept byte-stable so providers can cache them.
- **Proposals, not surprises:** planning produces a proposal that the Timeline shows as ghost blocks; nothing changes
  until you apply it. Commands marked `confirm: 'ai_only'` or `'always'`, and bulk changes that touch more than three
  entities, need your explicit confirmation before they run. Applied changes can be undone.
- **Cost and limits:** every call is logged in `ai_usage` with tokens and an estimated cost. A daily cap (default 50)
  limits automatic requests; when it is reached, automatic processing pauses and manual requests still work.
- **Errors:** a rejected key, a missing key, a reached cap and offline errors are classified so the UI can show a
  clear state and the job runner knows whether to retry.
- **Testing:** with `ANI_TEST_HOOKS=1` and `ANI_AI_MOCK=<file.json>` on an unpackaged build, every AI HTTP call is
  answered from a scripted file instead of the network.

---

## 9. MCP server

Founder OS can act as a Model Context Protocol server, so tools such as Claude, ChatGPT or Codex can read and change
your data through the same commands. Code: `app/src/core/mcp/`.

- **Local server:** Streamable HTTP on `127.0.0.1:7457` at `/mcp`, off by default. It requires a random bearer token
  (stored in the Keychain) and checks the peer address, `Host` and `Origin` headers. A stdio shim
  (`founder-os-mcp.cjs`, shipped in the app bundle) forwards stdio clients to the HTTP server. Settings offers a
  "Copy client config" button.
- **Remote server:** a second loopback listener (default port 7458) that only a Cloudflare tunnel forwards to. It
  serves `/mcp` and the OAuth endpoints. Clients sign in with OAuth 2.1 (you approve each new client in the app) or
  with a personal access token. The tunnel runs `cloudflared` as a child process, either as a quick tunnel or as a
  named tunnel with a stable hostname such as `os.example.com`. A tunnel cannot wake a sleeping Mac.
- **Tool groups:** tools are grouped as `core` (tasks, goals, blocks, schedule, check-ins, day plan, time report,
  history search, capture), `jobs` (the job-search workspace and setup guide) and `extended` (extra planning and
  tracking tools). You choose the groups separately for local and remote connections, and changes apply on the next
  request. `get_server_info` is available in every group. Secrets, backups, imports, undo and MCP administration can
  never become MCP tools.
- **Approvals:** a mutating MCP call that is marked `confirm: 'always'`, is `apply_schedule`, or touches more than
  three entities is not run. It is stored as a pending approval with a notification and a preview card, and runs (as
  actor `mcp`, in one undo batch) only if you approve it.
- **Setup guide:** ready-to-copy setup steps for common clients are stored in the app and readable over MCP.

See [SECURITY.md](SECURITY.md) for the authentication details.

```mermaid
flowchart TB
  subgraph Mac[Your Mac]
    L["Local MCP listener<br/>127.0.0.1:7457 /mcp<br/>bearer token"]
    R["Remote listener<br/>127.0.0.1:7458<br/>/mcp, OAuth, web UI"]
    CF[cloudflared]
    A[Approvals and tool groups]
    BUS[Command bus]
    L --> A
    R --> A
    A --> BUS
    CF --> R
  end
  Local["Local clients<br/>stdio shim or HTTP"] --> L
  Internet["Remote clients and browsers"] -- HTTPS --> CFE[Cloudflare edge] --> CF
```

---

## 10. Web version

While your Mac is on, the same React UI can be served to a browser through the remote listener (for example at
`https://os.example.com/`). Code: `app/src/core/web/` (server) and `app/src/ui/web/` (browser bridge).

- **Same UI, same commands.** When there is no Electron preload, the renderer installs a web bridge that implements
  `window.ani.run` as `POST /api/run` and `window.ani.on` as one Server-Sent Events stream (`/api/events`). Commands
  run on the same bus as actor `user`, so data, undo and live updates behave exactly as on the desktop.
- **Desktop-only features degrade gracefully.** The check-in window becomes an in-page sheet, voice capture uses the
  browser's MediaRecorder, "reveal in Finder" becomes a download, and copying uses the browser clipboard. Commands
  that would act on the Mac itself, or change secrets or web-access settings, are refused for web sessions.
- **Two locks.** Cloudflare Access in front, and passkeys in the app. See [SECURITY.md](SECURITY.md).
- **Optional local listener** on `localhost` for testing (off by default).
- **Responsive:** below tablet width the navigation becomes a bottom bar and the Today rail becomes a drawer. The page
  can be installed as a PWA.

The web version is off by default and needs remote access (a named tunnel) to be on.

---

## 11. Import, export and backups

### The `.anios.json` format

Founder OS reads and writes a JSON format called a "Founder OS export" (file extension `.anios.json`, schema version
`1.0`). A file is a list of operations whose names match command names:

```json
{
  "schema_version": "1.0",
  "import_id": "plan-2026-12-15-a",
  "timezone": "Europe/London",
  "source": { "kind": "manual", "note": "Tuesday plan" },
  "operations": [
    { "op": "create_task", "ref": "t1", "data": { "title": "Draft proposal", "project": "Client work" } },
    { "op": "create_block", "data": { "task_ref": "t1", "start_at": "2026-12-15T14:00", "end_at": "2026-12-15T15:30" } }
  ]
}
```

- The importer validates the file against a JSON Schema, then runs each operation through the command bus as actor
  `import`, in one transaction and one undo batch.
- `ref` lets later operations point at earlier ones. Unknown project names are created, with a warning in the
  preview.
- Imports are idempotent: a file whose `import_id` was already applied is skipped.
- You always see a preview ("Will create 6 tasks, 2 goals, 4 blocks") before anything is applied.
- Export writes the same format, for everything or a date range, optionally as a ZIP with attachments.
- The schema is available from Settings (Import/Export, "Copy schema"). `app/src/core/importexport/examples/` has
  example files and a `PROMPT.md` you can paste into an AI chat to generate valid files from notes.

### First-run seed

On first run the app offers a starter plan (projects, goals, tasks, blocks, day templates and a "not now" list) with
a preview. The seed comes from one of two places (see `app/src/core/importexport/seed.ts`):

1. **Your own seed**, if `<userData>/seed/` contains a plan file (`plan.anios.json`, `owner-plan.anios.json`, or
   else the first `*.anios.json`). Optional `templates.json`, `parked.md` and `profile.json` (`{ "name": "..." }`)
   next to it are used as well. Nothing from the bundled example is mixed in.
2. **The bundled example** otherwise: a fictional person's week. Its dates are shifted to the current week and its
   timezone is replaced by yours, so the example always looks current.

This lets you keep a personal seed outside the repository.

### Backups

A daily backup service writes a SQLite `VACUUM INTO` copy plus an attachment manifest to `<userData>/backups/` and
keeps the newest 14. Backups can also be made on demand and restored with one click; a restore closes and reopens the
database so no writer sees a half-restored state.

---

## 12. Directory layout

```
app/
  electron/               main.ts, preload.ts, ipc.ts, windows.ts, paths.ts, smoke check
    platform/             Electron implementation of Platform (tray, notifications, safeStorage secrets)
    services/             Electron-side services (hotkeys, tray, scheduler tick, web, PDF rendering, ...)
    capture/              capture adapters and the recorder preload
  src/core/
    bus/                  command bus, recorder, registry, undo guards
    commands/<domain>/    one <name>.cmd.ts per command
    db/                   schema, tables/, migrations/, FTS helpers, first-run defaults
    events.ts             event hub
    jobs/                 job queue and runner
    scheduler/            tick, check-in state, reminders
    logic/                pure metrics, intervals, working hours, schedule validation
    ai/                   providers, prompts, tools, context builder, usage
    chat/                 chat routing, cards, AI exposure list
    inbox/, capture/      capture commands, attachment storage, extraction worker
    plan/, goals/, tasks/, trackers/, sessions/, activity/, checkins/, reports/, metrics/
    jobsearch/            job-search workspace logic
    calendar/             Google Calendar sync and publish
    importexport/         .anios.json schema, importer, exporter, seed, examples
    backup/               backup service
    mcp/                  local and remote MCP, OAuth, access tokens, tunnel, setup guide, stdio shim
    web/                  web server: sessions, passkeys, pairing, Access check, CSRF, policy, audit
    platform/             Platform interface and in-memory fake
    preferences/          definePreference and core preferences
  src/shared/             bridge types, command, event and preference maps
  src/ui/
    app/                  shell, router, shortcuts, theme, undo
    pages/<Name>/         Home, Inbox, Timeline, Goals, Jobs, Settings, Onboarding
    panels/AiPanel/       AI side panel
    mini/, hidden/        quick check-in, quick capture, recorder windows
    palette/              command palette
    web/                  browser bridge, sign-in page, desktop-only replacements
    components/           shared components and the shadcn/ui kit
  tests/unit/, tests/e2e/, tests/helpers/
  scripts/                MCP shim build, smoke checks, packaged e2e
docs/                     this documentation
```

---

## 13. Extension points

Almost every extension is a new file that is discovered automatically. You rarely need to edit a shared index file.
[CONVENTIONS.md](CONVENTIONS.md) has full examples.

Paths below are relative to `app/`.

| To add | Create | Picked up as |
| --- | --- | --- |
| Command | `src/core/commands/<domain>/<name>.cmd.ts` | IPC command, AI tool, optional MCP tool |
| Table | `src/core/db/tables/<domain>.ts` and a migration | Registered for undo and the drift test |
| Preference | `src/core/<domain>/<domain>.prefs.ts` | Validated, seeded with its default |
| Background job | `src/core/<domain>/<type>.worker.ts` | Worker for job type `<type>` |
| Service | `src/core/<domain>/<id>.service.ts` (or `electron/`) | Started at boot, stopped on quit |
| Event | Augment `AniEvents` from your own file | Typed for `ctx.emit` and `window.ani.on` |
| Page section | `src/ui/pages/<Page>/sections/<name>.tsx` | Collected and sorted by `order` |
| Palette action | `src/ui/**/<name>.action.ts` | Command palette entry |
| Palette parser | `src/ui/**/<name>.parser.ts` | Free-text parser in the palette |
| Nav badge | `src/ui/pages/<Page>/navBadge.ts` | Count next to the page in the navigation |
| Undo guard | `src/core/<domain>/<name>.undoguard.ts` | Can refuse an undo that breaks an invariant |

New pages need one route line in `src/ui/app/App.tsx`.

---

## 14. Testing

- **Unit tests (Vitest):** `app/tests/unit/<domain>/`. `createTestEnv()` gives each test an in-memory database with
  all migrations, the default seed, a controllable clock and an in-memory platform that records tray, notification
  and window calls. Commands are run through the real bus. There are also renderer component tests (jsdom).
- **Guard tests** catch structural mistakes: schema vs migration drift, commands that do not declare AI exposure, and
  structured AI schemas that a provider would reject.
- **End-to-end tests (Playwright for Electron):** `app/tests/e2e/` launch the built app (or the packaged app) with a
  temporary data folder. The web version is tested with Playwright Chromium and a virtual passkey authenticator.
- **Test environment variables** (only honoured on unpackaged builds where noted):

  | Variable                      | Effect                                                                         |
  | ----------------------------- | ------------------------------------------------------------------------------ |
  | `ANI_DATA_DIR=/path`          | Use this data folder instead of the real one                                   |
  | `ANI_TEST_HOOKS=1`            | Enable test hooks (unpackaged builds only)                                     |
  | `ANI_TEST_NOW=<UTC ISO>`      | With test hooks, freeze the app clock at this instant                          |
  | `ANI_AI_MOCK=<file.json>`     | With test hooks, answer every AI request from a scripted file                  |
  | `ANI_WEB_PORT=<port>`         | Force the local web listener on this port (`0` for a random port)              |

- **Smoke checks:** `pnpm smoke` and `pnpm smoke:packaged` start the app with `--smoke-test`, which checks the native
  SQLite module and other essentials, then exits.

Run `pnpm check` (typecheck, lint, format check and unit tests) and `pnpm test:e2e` before opening a pull request.
