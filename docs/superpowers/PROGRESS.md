# Claude Studio — Progress Tracker

> **This file is the single source of truth for "where are we".**
> It lives in git, so it is the same on every machine. If a checkbox is ticked
> here, the work is on `main` and verified. If it is not ticked, it is not done —
> regardless of what any local working tree looks like.

**Rule:** tick the checkbox in the _same commit_ as the work it describes.
A ticked box with no corresponding commit is a lie the next machine will believe.

---

## Working across machines

### First time on a new machine

```bash
git clone git@github.com:vuluu2k/claude-studio.git
cd claude-studio
corepack enable pnpm        # pnpm 9.15.4, pinned in package.json
pnpm install
pnpm build
pnpm verify                 # must be green before you touch anything
claude --version            # the engine. 2.1.x or newer required
```

If `pnpm verify` is red on a fresh clone, that is a bug on `main` — fix that
before starting new work.

### Every time you sit down

```bash
git pull --rebase
pnpm install                # lockfile may have moved
pnpm verify                 # confirm you are starting from green
```

Then read the **Current position** section below, open the plan for the active
milestone, and continue at the first unticked step.

### Before you stand up

```bash
pnpm verify                 # green, and you have read the output
git add -A && git commit    # include the ticked checkboxes
git push
```

Never leave a machine with unpushed commits. The next machine cannot see your
disk, only `origin/main`.

---

## Current position

| Field                    | Value                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| **Active milestone**     | 2 — Chat, Streaming, Timeline, Context Engine                                                                    |
| **Active plan**          | [`plans/2026-07-31-milestone-2-context-and-timeline.md`](./plans/2026-07-31-milestone-2-context-and-timeline.md) |
| **Spike plan**           | [`plans/2026-07-31-milestone-2-verification-spikes.md`](./plans/2026-07-31-milestone-2-verification-spikes.md)   |
| **Last verified commit** | `36d4dcd` (Milestone 1 complete)                                                                                 |
| **Blocked on**           | Nothing                                                                                                          |

**Roadmap change in flight.** [`specs/2026-07-31-cursor-feel-design.md`](./specs/2026-07-31-cursor-feel-design.md)
is approved and rewrites the milestone list below into six milestones organised around a
Cursor-like interaction layer. **The list below is still the old one** — it is rewritten by
Task V5 of the spike plan, once the four spikes have reported. Until then, trust the list
below for what is done, and the spec for where this is going.

**Known gap carried forward from M1:** the extension has never been run inside a
real VS Code window. Everything is typechecked and unit-tested, but nobody has
pressed <kbd>F5</kbd>. Task 0 of Milestone 2 closes this.

---

## Milestone 1 — Architecture, scaffold, engine, sidebar, commands

**Status: complete.** Verified at commit `36d4dcd` — 157 tests, `pnpm verify`
green, engine smoke-tested end to end against the real CLI.

- [x] pnpm workspace with `hoist=false` so package independence is enforced
- [x] Strict TypeScript, ESLint flat config, Prettier, Vitest
- [x] `packages/shared` — Disposable, Emitter, Clock, Result, protocol types
- [x] `packages/core` — DI container, CommandBus, task queue
- [x] `ClaudeEngine` abstraction with `plan/execute/edit/review/continue/resume/stream/cancel`
- [x] `CliClaudeEngine` — one process per run, `--resume` continuity, honest cancel
- [x] Translation layer (`cli-args`, `ndjson`, `stream-mapper`) as pure functions
- [x] `packages/extension` — composition root, 16 commands, sidebar webview host
- [x] `packages/ui` — React sidebar, theme-variable styling, keyboard-first
- [x] CSP with per-load nonce, validated inbound messages
- [x] 157 tests, no VS Code instance and no API calls required
- [x] `ARCHITECTURE.md`, `README.md`, `CLAUDE.md`, `.claude/agents`
- [x] Pushed to `origin/main`

---

## Milestone 2 — Chat, Streaming, Timeline, Context Engine

**Status: not started.** Plan:
[`plans/2026-07-31-milestone-2-context-and-timeline.md`](./plans/2026-07-31-milestone-2-context-and-timeline.md)

Tasks 0–8 are written in full and ready to execute. Tasks 9–11 are outlines —
expand each to the same standard before starting it, because Task 8 changes the
event shape they build on.

- [ ] Task 0 — Run the extension in a real VS Code window and record what breaks
- [ ] Task 1 — `packages/context`: types, `IContextSource`, token estimation
- [ ] Task 2 — `packages/context`: ranking (pure, table-driven weights)
- [ ] Task 3 — `packages/context`: budget enforcement and rendering
- [ ] Task 4 — `ContextEngine` orchestrator with source timeout isolation
- [ ] Task 5 — Real sources in `extension`: active file, selection, diagnostics, open editors
- [ ] Task 6 — Git diff source via the existing `IProcessRunner`
- [ ] Task 7 — Wire `ContextEngine` into commands, delete the M1 seed collector
- [ ] Task 8 — Token-level streaming via `--include-partial-messages`
- [ ] Task 9 — `packages/timeline`: store, filtering, retention cap _(outline — expand before starting)_
- [ ] Task 10 — Timeline view in the sidebar, virtualised _(outline — expand before starting)_
- [ ] Task 11 — Chat polish: markdown rendering with syntax highlight _(outline — expand before starting)_
- [ ] **Milestone gate:** `pnpm verify` green, extension exercised in a real
      VS Code window, `ARCHITECTURE.md` and `README.md` updated, pushed

**Acceptance:** asking a question sends ranked context (not the whole project),
the Timeline shows every step in real time, and text streams token by token
rather than arriving in one block.

---

## Milestone 3 — Planner, Review, Diff, accept/reject

**Status: not started.** Plan is written when Milestone 2 closes — writing it now
would mean inventing details about code that does not exist yet, and the plan
would be rewritten anyway once M2 lands.

Scope to cover, from the spec:

- [ ] Planner pipeline: Analyze → Planning → Show Plan → User Confirm → Execute
- [ ] Plan confirmation drives the task queue's existing `waiting` state
- [ ] `packages/review` — changed files, search, collapse/expand
- [ ] Accept / Reject, Accept File / Reject File, Accept All / Reject All
- [ ] `packages/diff` — inline, side-by-side, word diff, file and directory diff
- [ ] Diff rendered through the VS Code diff editor, not a hand-rolled one
- [ ] Explain Change per hunk — asks Claude why a change was made
- [ ] **Flip the write modes on.** `edit`/`refactor`/`test`/`optimize` move off
      the read-only `plan` permission mode. This is the milestone that makes
      writing safe, and must not land before Review works.
- [ ] **Milestone gate:** verify green, no path applies an edit without review

**Acceptance:** no file on disk changes without the user having seen the diff and
accepted it.

---

## Milestone 4 — Workspace Memory, MCP, Git, Terminal

**Status: not started.** Plan written when Milestone 3 closes.

Scope to cover, from the spec:

- [ ] `packages/memory` — per-workspace coding style, framework, architecture,
      naming, preferred libraries, testing strategy, review rules
- [ ] Memory is sent with context automatically, and is budgeted like any other
      context item
- [ ] `packages/mcp` — provider interface, no dependency on a specific provider
- [ ] MCP view: connected servers and their status
- [ ] `packages/git` — branch, modified files, commit preview, AI commit message
- [ ] Commit requires explicit user confirmation. No exceptions.
- [ ] `packages/terminal` — streaming output, Running/Completed/Failed, elapsed
      time, cancel
- [ ] **Milestone gate:** verify green, nothing commits or runs without consent

---

## Milestone 5 — Multi-agent, performance, polish

**Status: not started.** Plan written when Milestone 4 closes.

Scope to cover, from the spec:

- [ ] Multi-agent orchestration on top of the existing task queue
- [ ] Concurrency above 1 proven safe now that Review gates every write
- [ ] Performance pass: no extension-host blocking, lazy loading, caching
- [ ] Memory-leak audit — every `DisposableStore` verified to release
- [ ] Playwright coverage for the webview
- [ ] Packaging: `.vsix` builds and installs cleanly
- [ ] **Milestone gate:** verify green, profiled, packaged

---

## Rules that outlive any single milestone

These come from the project spec and `CLAUDE.md`. They apply to every task above.

- [ ] Never call the Anthropic API directly — if the CLI can do it, prompt the CLI
- [ ] Dependency direction stays `shared ← core ← extension`, `shared ← ui`
- [ ] `core` never imports `vscode`; `ui` never imports `core`
- [ ] No `any`, no magic strings, no hardcoded values
- [ ] Everything that subscribes, spawns or allocates returns `IDisposable`
- [ ] No file is edited without the user reviewing it first
- [ ] `pnpm verify` is green — and its output actually read — before any
      milestone is called done

The last one is a checklist you run every time, not a box you tick once.
