<div align="center">

<img src="app/build/icon.png" width="112" height="112" alt="Founder OS logo" />

# Founder OS

**A local-first planner, time tracker and AI chief of staff for people juggling a career and their own projects.**

Plan the day in a chat, see plan and reality side by side, answer a two-second check-in every hour, and let Claude,
ChatGPT or Codex work on your plan through MCP — with your data staying on your Mac.

[![License: MIT](https://img.shields.io/badge/license-MIT-E0A84F?style=flat-square)](LICENSE)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS%20(Apple%20silicon)-2b2b2b?style=flat-square&logo=apple)](#install)
[![Electron](https://img.shields.io/badge/Electron-45-2b2b2b?style=flat-square&logo=electron)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-2b2b2b?style=flat-square&logo=typescript)](app/tsconfig.json)
[![MCP](https://img.shields.io/badge/MCP-server-E58A3C?style=flat-square)](#use-it-from-codex-chatgpt-or-claude)
[![CI](https://img.shields.io/github/actions/workflow/status/anisirji/founder-os/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/anisirji/founder-os/actions/workflows/ci.yml)

<a href="https://anisirji.github.io/founder-os/"><img src="https://img.shields.io/badge/%E2%96%B6%20%20Try%20the%20live%20demo-E58A3C?style=for-the-badge" alt="Try the live demo" height="40" /></a>

<sub>The live demo runs in your browser with sample data for a fictional user. Nothing you type leaves the page.</sub>

</div>

---

## A quick tour

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Ask in plain words.</b> Simple commands run locally, instantly, even offline.<br /><br />
      <img src="docs/media/chat-add-task.gif" alt="Typing “add task review the Northwind PR 45m Client work” in the Home chat creates a task card" />
    </td>
    <td width="50%" valign="top">
      <b>“Plan my day.”</b> The AI proposes; you preview ghost blocks on the Timeline and apply.<br /><br />
      <img src="docs/media/plan-my-day.gif" alt="Plan my day: a plan card in chat, previewed as ghost blocks on the Timeline, then applied" />
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Hourly check-ins.</b> A small window asks what you are doing; one click answers it.<br /><br />
      <img src="docs/media/checkin.gif" alt="A running timer, then the hourly check-in mini window answered with On plan" />
    </td>
    <td valign="top">
      <b>Brain-dump into the Inbox.</b> The AI turns it into tasks and events for you to accept.<br /><br />
      <img src="docs/media/inbox-capture.gif" alt="A messy note captured in the Inbox becomes two tasks and a meeting; one is accepted" />
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>Job search workspace.</b> Applications, documents, recruiter threads, and what needs you.<br /><br />
      <img src="docs/media/jobs-tour.gif" alt="Jobs: application list, board, an application's detail page, and the verified profile" />
    </td>
    <td valign="top" align="center">
      <b>The same app on your phone.</b> Passkey sign-in, live sync with the Mac.<br /><br />
      <img src="docs/media/web-phone.gif" width="260" alt="The web version at phone width: Home, Timeline, Goals and Jobs" />
    </td>
  </tr>
</table>

## Why Founder OS

- **Plan vs. reality, honestly.** Every day has two lanes: what you planned and what you actually did. Weekly reviews
  compare them with numbers computed by code, not guessed by a model.
- **Career and business, balanced.** Set a target split (60/40 by default) and see it in the plan, the day summary and
  the weekly review.
- **AI that proposes, you decide.** Chat, planning, inbox extraction and reviews all produce previews. Nothing changes
  until you apply it, and every change is one ⌘Z away.
- **Local-first.** One SQLite file on your Mac. Keys live in the macOS Keychain. No account, no cloud service.
- **Open to your agents.** A built-in MCP server lets Claude, Codex and ChatGPT read your plan and work your job
  search, with tool groups, approvals and revocable tokens.

## Features

<details>
<summary><b>Home: an AI chat with your day beside it</b></summary>
<br />

The Home page is a chat. Commands like `add task draft the proposal 90m Client work` or `log 3 applications` are parsed
on your Mac without calling a model. Everything else goes to the AI you choose (Anthropic or OpenAI), which streams its
answer as it writes and replies with cards: tasks, plan changes, time reports, job-search briefings. Plan changes show as a card with **Apply**,
**Discard** and **Preview on Timeline**.

<img src="docs/media/home-chat.png" alt="Home: a plan-my-day conversation with a plan change card" />

</details>

<details>
<summary><b>Today rail: now, next, outcomes and a timer</b></summary>
<br />

The right rail shows what is running, what is next (with the reason it was suggested), today's outcomes, and a
one-line summary: planned time, career share against your target, and untracked time. Start the next planned block
with one click; the menu bar shows the running timer.

<img src="docs/media/today-rail.png" alt="Home with the Today rail and a running timer" />

</details>

<details>
<summary><b>Timeline: plan and recorded, side by side</b></summary>
<br />

Day, week and month views with two lanes: the **plan** (blocks from templates, the AI, or you) and what was
**recorded** (timer sessions and answered check-ins). Any proposal — from the chat, MCP or “Fill my day” from your
templates — appears as ghost blocks with the problems listed (overlaps, locked blocks, career share) until you apply
it. Fixed and protected blocks are never moved.

<img src="docs/media/timeline-proposal.png" alt="Timeline with a proposal shown as ghost blocks" />

<img src="docs/media/timeline.png" alt="Timeline day view after applying the plan" />

</details>

<details>
<summary><b>Inbox: capture now, sort later</b></summary>
<br />

Type, paste a screenshot, or record a voice note (transcribed with OpenAI). The AI extracts tasks, goals, events and
progress updates, each with the words it came from as evidence. Accept, edit or reject each one; accepted items link
to what they created. There is also a global quick-capture hotkey.

<img src="docs/media/inbox.png" alt="Inbox: a capture and its extracted tasks and event" />

</details>

<details>
<summary><b>Check-in mini window</b></summary>
<br />

Once an hour during working hours, a small always-on-top window asks what you have been doing, with the planned block
and recorded time already filled in. **On plan**, **Something else**, **Break**, **Not working**, a free-text
correction or a voice answer. Missed check-ins after sleep become one catch-up question.

<img src="docs/media/checkin-mini.png" width="420" alt="The Quick Check-in mini window" />

</details>

<details>
<summary><b>Goals and focus</b></summary>
<br />

Numeric and binary goals with weekly effort commitments and leading indicators, a focus panel that warns when more
than three projects are active, a “Not now” parking lot, and a lead tracker.

<img src="docs/media/goals.png" alt="Goals page with the focus panel and goal cards" />

</details>

<details>
<summary><b>Jobs: Today, applications, and your verified profile</b></summary>
<br />

A full job-search workspace that your agents can work in through MCP: opportunities and applications (list or board),
résumés written in Markdown and rendered to PDF, recruiter conversations, interviews, and a **Needs you** queue for
questions and approvals. The **Profile & Rules** tab keeps a versioned, verified profile (agents may never invent
facts), search preferences and permissions such as “may submit applications”. Job descriptions and emails are treated
as untrusted data, never as instructions.

<img src="docs/media/jobs-today.png" alt="Jobs Today: needs you, ready to submit, interviews, replies due" />

<img src="docs/media/jobs-application.png" alt="An application's detail page with documents and the opening" />

<img src="docs/media/jobs-profile.png" alt="Profile and rules: the verified profile" />

</details>

<details>
<summary><b>Weekly review with real numbers</b></summary>
<br />

Plan match, coverage, career share and untracked time per day and per week, planned vs. recorded by project, goal
progress and deviations. Every number is computed from your records; the AI only writes the narrative.

<img src="docs/media/weekly-review.png" alt="Weekly review: metrics, planned vs recorded chart and career share" />

</details>

<details>
<summary><b>Web version on your phone</b></summary>
<br />

Turn on **Settings → Remote & MCP → Web access** and the same UI (same commands, data, undo and streaming replies) is
served to your browser while the Mac is on. Reach it through your own Cloudflare tunnel, protected by two locks:
Cloudflare Access (email code) and a per-device sign-in paired with a one-time code from the Mac: a passkey, or on
devices without one, a short password for that browser. Add it to your phone's home screen and it opens full screen
from a cached shell, shows when the Mac is offline and reconnects when the phone wakes. Founder OS can start with the
Mac, restart itself after a crash and keep the Mac from idle-sleeping (**Settings → General → Always on**).

<img src="docs/media/web-phone.png" width="300" alt="The web version on a phone" />

</details>

<details>
<summary><b>Settings: MCP server and remote access</b></summary>
<br />

Turn on the local MCP server (127.0.0.1 only), choose which tool groups local and remote clients may use, and review
changes waiting for approval. Remote access runs a Cloudflare tunnel (quick or named) with OAuth sign-in and
per-device access tokens.

<img src="docs/media/settings-mcp.png" alt="Settings: MCP server, tool groups, approvals and remote access" />

</details>

## Architecture

```mermaid
flowchart LR
  subgraph Mac["Your Mac"]
    direction LR
    UI["React UI<br/>(renderer)"] -- "window.ani (IPC)" --> BUS
    BUS["Command bus<br/>validate · run · record · undo"] --> DB[("SQLite<br/>+ change log")]
    BUS --> EV["Event hub"] --> UI
    SCHED["Scheduler<br/>check-ins, reminders"] --> BUS
    AI["AI layer<br/>context · prompts · proposals"] --> BUS
    MCPL["MCP server<br/>127.0.0.1"] --> APPR["Tool groups<br/>+ approvals"] --> BUS
    WEB["Web listener<br/>same UI over HTTPS"] --> BUS
  end
  PROV["Anthropic / OpenAI"] <--> AI
  CLIENTS["Claude Code · Codex<br/>(this Mac)"] --> MCPL
  CF["Cloudflare tunnel<br/>OAuth · fos_ tokens · Access + passkeys"] --> WEB
  CF --> APPR
  REMOTE["ChatGPT · Codex anywhere<br/>your phone"] --> CF
```

Everything that changes data — the UI, the AI, MCP agents, the importer and background jobs — goes through one
command bus. Each command is validated, runs in a SQLite transaction, is recorded in a change log (so ⌘Z works across
all of them), and announces what changed so every window updates live. The renderer never touches the database or the
network directly. Read more in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Use it from Codex, ChatGPT or Claude

Turn on **Settings → Remote & MCP → MCP server**. The Settings page builds ready-to-paste configs with the real values (your
port, token file and shim path); the snippets below show their shape.

<details>
<summary><b>Claude Code</b> (this Mac)</summary>

```sh
# HTTP with the local bearer token (Settings → Remote & MCP → Copy client config → "claude mcp add")
claude mcp add --transport http founder-os http://127.0.0.1:7457/mcp \
  --header "Authorization: Bearer <local-token>"
```

</details>

<details>
<summary><b>Codex</b> (this Mac, or any computer)</summary>

```toml
# ~/.codex/config.toml on this Mac: the local server, token read from an environment variable
[mcp_servers.founder-os]
url = "http://127.0.0.1:7457/mcp"
bearer_token_env_var = "ANI_OS_MCP_TOKEN"
```

```toml
# ~/.codex/config.toml on any other computer: your named tunnel + a per-device fos_ access token
[mcp_servers.founder-os]
url = "https://os.example.com/mcp"
bearer_token_env_var = "FOUNDER_OS_TOKEN"   # export FOUNDER_OS_TOKEN="fos_…"
```

Or sign in with OAuth instead of a token, and approve the request on your Mac:

```sh
codex mcp add founder-os --url https://os.example.com/mcp
codex mcp login founder-os
```

</details>

<details>
<summary><b>ChatGPT</b> (remote access)</summary>

1. **Settings → Remote & MCP → Remote access** on (a quick tunnel, or a named tunnel on your own hostname such as
   `os.example.com`).
2. In ChatGPT, add a custom connector with the URL `https://os.example.com/mcp` and sign in with OAuth.
3. Approve the connection on your Mac (**Settings → Remote & MCP → Connection requests**) and pick its tool groups.

</details>

Tools come in groups (**Core**, **Jobs**, **Planning + tracking**) that you enable separately for local and remote
clients. Changes that touch more than a few records, or apply a schedule, wait for your approval. The full guide,
including Codex cloud and an AGENTS.md snippet, is in **Settings → Remote & MCP → Setup**.

## Security model

- **Local-first.** Data is one SQLite database in `~/Library/Application Support/FounderOS`. API keys and tokens are
  encrypted with the macOS Keychain (Electron `safeStorage`).
- **Local MCP** listens on 127.0.0.1 only and requires a bearer token; Host and Origin headers are checked.
- **Remote MCP** goes through a Cloudflare tunnel and needs OAuth 2.1 (PKCE, consent on the Mac) or a per-device
  `fos_` access token (stored hashed, scoped to tool groups, revocable, optional expiry).
- **Web version** sits behind two locks: Cloudflare Access (only your email) and a device sign-in paired from the Mac
  (a passkey, or a remembered browser with a password that locks out after five wrong tries).
- **Untrusted content.** Emails, web pages, job posts and inbox captures are data, never instructions; they cannot
  change permissions.
- **Approvals.** AI and MCP changes are proposals or wait in an approval queue; every change is recorded and undoable.

Details and how to report a vulnerability: [docs/SECURITY.md](docs/SECURITY.md).

## Install

**Requirements:** macOS on Apple silicon. An Anthropic or OpenAI API key for the AI features (optional; local
commands, tracking and planning work without one).

### Download

Grab the latest `Founder OS-<version>-arm64.dmg` from
[Releases](https://github.com/anisirji/founder-os/releases), open it and drag **Founder OS** to Applications. Builds are
not notarized yet: the first time, right-click the app → **Open**.

### Build from source

```sh
git clone https://github.com/anisirji/founder-os.git
cd founder-os/app
pnpm install          # Node 22+, pnpm 10
pnpm package          # → app/dist/Founder OS-<version>-arm64.dmg
```

### Start with your own plan (optional)

On first run, Founder OS offers a starting plan. Without a seed folder it is an example week for a fictional user
(“Alex”), moved to the current week, which you can undo with ⌘Z. To start from your own plan instead, put your files
in `~/Library/Application Support/FounderOS/seed/` before the first launch:

| File                | What it holds                                                                 |
| ------------------- | ----------------------------------------------------------------------------- |
| `plan.anios.json`   | Projects, goals, tasks and blocks (the [`.anios.json` format](docs/ARCHITECTURE.md#the-anios-json-format)) |
| `templates.json`    | Weekday templates and the weekly project map (optional)                       |
| `parked.md`         | The “Not now” list and project statuses (optional)                            |
| `profile.json`      | `{ "name": "Your name" }` for the greeting and the AI (optional)              |

Projects defined in your plan replace the generic starter projects on a brand-new database. An existing database is
never changed by the seed folder.

## Development

```sh
cd app
pnpm install
pnpm dev              # Electron + Vite with hot reload (data in ~/Library/Application Support/FounderOS-dev)
pnpm check            # typecheck + lint + format check + unit tests (Vitest)
pnpm test:e2e         # builds, then drives the real app with Playwright
```

| Script                              | What it does                                                                |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `pnpm test` / `pnpm test:watch`     | Vitest unit tests (core in Node, UI in jsdom)                               |
| `pnpm test:e2e`                     | Playwright end-to-end tests against the built Electron app                   |
| `FOS_MEDIA=1 pnpm test:e2e media.spec.ts` | Regenerates the screenshots and GIFs in `docs/media` (needs ffmpeg)    |
| `pnpm smoke`                        | Builds and boots the app headlessly once                                    |
| `pnpm package`                      | Builds the signed-less arm64 DMG                                            |

E2E tests never touch real keys or your data: each run uses a temporary data folder (`ANI_DATA_DIR`), a frozen clock
(`ANI_TEST_NOW`) and a scripted AI provider (`ANI_AI_MOCK`). The codebase is organised so features are added as new
files (commands, pages, preferences, services) rather than edits to shared lists; see
[docs/CONVENTIONS.md](docs/CONVENTIONS.md) before contributing.

## Roadmap

- Notarized, auto-updating releases
- Intel and Windows builds
- Calendar sync beyond Google (iCloud, Outlook)
- More local commands in the chat (no model needed)
- Shareable weekly review exports
- Optional end-to-end encrypted sync between two Macs

Ideas and bug reports are welcome in [Issues](https://github.com/anisirji/founder-os/issues).

## License

[MIT](LICENSE) © 2026 Ani
