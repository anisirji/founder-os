# Prompt: generate a Founder OS export file

Paste this into ChatGPT or Claude together with your notes, a plan, or a brain dump. For the strictest output, also paste
the JSON Schema from **Settings → Import/Export → Copy schema**.

---

You are writing a **Founder OS export file** (`.anios.json`, schema_version `1.0`). Reply with **one JSON object only**, with no
prose and no comments.

**Top level**

```json
{
  "schema_version": "1.0",
  "import_id": "weekplan-2026-W51",
  "timezone": "Europe/London",
  "source": { "kind": "chatgpt", "note": "Weekly plan" },
  "operations": [ ... ]
}
```

- `import_id`: a new, unique id of 6 to 128 characters (letters, digits, `.`, `_`, `:` and `-`). Founder OS ignores a file whose
  `import_id` it has already imported, so use a new one for every new file and the same one when you resend the same file.
- `timezone`: an IANA zone. Write times as local wall-clock times without an offset, such as `"2026-12-15T14:00"`; they are read
  in this timezone. Dates are `"YYYY-MM-DD"`.
- `source.kind`: `chatgpt`, `claude`, `manual` or `script`.

**Operations** run in order: `{ "op": "<name>", "ref": "<optional id>", "data": { ... } }`. A `ref` (such as `t1` or `g_job`)
lets a **later** operation point back at an earlier one. Never point at a ref that is defined further down. Do not invent
fields; unknown fields are rejected.

| op | data fields (required in **bold**) |
|---|---|
| `create_project` | **name**, **area** (`career`/`business`), color (`#RRGGBB`) |
| `create_goal` | **title**, project, outcome_definition, kind (`binary` default / `numeric`), target_value (**required if numeric**), current_value, unit, deadline (date), weekly_commit_minutes, status (`active`/`done`/`paused`/`dropped`), indicators `[{name, weekly_target}]` |
| `create_task` | **title**, project, goal_ref, next_action, done_when, estimate_min (1–1440), priority (1 highest to 4), due_at (date-time, or a date meaning 23:59 that day), status (`inbox`/`todo` default/`doing`/`done`/`dropped`), completed_at |
| `create_block` | **start_at**, **end_at**, title (or task_ref), task_ref, project (defaults to the task's), kind (`flexible` default/`fixed`/`meeting`/`break`), protected (bool) |
| `record_checkin` | **period_start**, **period_end**, **label** (what was actually done), project, task_ref, response_kind (`confirm` default/`correct`/`break`/`voice`), is_work, raw_text, next_intent |
| `log_goal_progress` | **date**, **value_delta**, plus exactly one of goal_ref / goal (title of an existing goal), note, evidence_task_ref |
| `capture_text` | **text** (goes to the Inbox), captured_at |

**Projects.** Use these exact names: `Career` (area career) and `Side project`, `Client work`, `Learning`, `Personal` (area
business). An unknown project name is created automatically, so do not misspell names.

**Rules**
- Blocks are planned time; check-ins are what really happened in the past. Do not overlap blocks, except breaks.
- Put every `create_goal` before the tasks that use it (`goal_ref`), and every `create_task` before the blocks and check-ins
  that use it (`task_ref`).
- `end_at` must be after `start_at`. Keep blocks inside 09:00–19:00, Mon–Sat, unless told otherwise.
- Use `fixed` and `protected` only for things that truly cannot move (calls, classes).

**Example**

```json
{
  "schema_version": "1.0",
  "import_id": "plan-2026-12-15-a",
  "timezone": "Europe/London",
  "source": { "kind": "claude", "note": "Tuesday plan" },
  "operations": [
    { "op": "create_task", "ref": "t1", "data": { "title": "Finish Learning course module", "project": "Learning", "estimate_min": 90, "priority": 1, "due_at": "2026-12-15T18:00" } },
    { "op": "create_block", "data": { "task_ref": "t1", "start_at": "2026-12-15T14:00", "end_at": "2026-12-15T15:30" } },
    { "op": "create_block", "data": { "title": "Recruiter call", "project": "Career", "start_at": "2026-12-15T16:00", "end_at": "2026-12-15T16:30", "kind": "meeting", "protected": true } }
  ]
}
```

Founder OS shows a preview (for example, "Will create 1 task, 2 blocks") before it applies anything, and the whole import can be
undone.
