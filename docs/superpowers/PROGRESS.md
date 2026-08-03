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
| **Active milestone**     | 2 — Ground truth, Context Engine, Streaming                                                                      |
| **Active plan**          | [`plans/2026-07-31-milestone-2-context-and-timeline.md`](./plans/2026-07-31-milestone-2-context-and-timeline.md) |
| **Spike plan**           | [`plans/2026-07-31-milestone-2-verification-spikes.md`](./plans/2026-07-31-milestone-2-verification-spikes.md)   |
| **Last verified commit** | `36d4dcd` (Milestone 1 complete)                                                                                 |
| **Blocked on**           | Nothing                                                                                                          |

**The milestone list below was rewritten** to follow
[`specs/2026-07-31-cursor-feel-design.md`](./specs/2026-07-31-cursor-feel-design.md) — six
milestones organised around a Cursor-like interaction layer, ordered surfaces-before-writes.
Findings from the spikes that shaped it are in
[`findings/2026-07-31-cli-protocol.md`](./findings/2026-07-31-cli-protocol.md).

**One temporary thing is on `main`:** a throwaway chat participant
(`packages/extension/src/chat/probe-participant.ts` and the `chatParticipants` contribution)
exists only so spike V3 can be run. Delete both once V3 reports.

**Known gap carried forward from M1:** the extension has never been run inside a
real VS Code window. Everything is typechecked and unit-tested, but nobody has
pressed <kbd>F5</kbd>. **[`docs/TESTING.md`](../TESTING.md) is the checklist that
closes it** — ten minutes, and it answers spike V3 along the way.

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

## Milestone 2 — Ground truth, Context Engine, Streaming

**Status: in progress.** Plans:
[context and streaming](./plans/2026-07-31-milestone-2-context-and-timeline.md) ·
[verification spikes](./plans/2026-07-31-milestone-2-verification-spikes.md)

Timeline moved to Milestone 5 — it is a tier-two workspace surface, not part of the
Cursor interaction layer. Its outlines are preserved at the bottom of the context plan.

- [ ] Task 0 — Run the extension in a real VS Code window and record what breaks
- [ ] Task V — Four verification spikes against the real CLI
  - [x] V1 — no permission channel exists; **mechanism (iv)** adopted for Cmd+K, (ii) for Composer
  - [x] V2 — CLI slash commands pass through verbatim; no work required
  - [ ] V3 — chat participant registration and the real `engines.vscode` floor _(needs a human at F5)_
  - [x] V4 — mode behaviour table; `manual` must back Cmd+K, and the interceptor must watch `Write` too
- [x] Task 1 — `packages/context`: types, `IContextSource`, token estimation
- [x] Task 2 — `packages/context`: ranking (pure, table-driven weights)
- [x] Task 3 — `packages/context`: budget enforcement and rendering
- [x] Task 4 — `ContextEngine` orchestrator with source timeout isolation
- [x] Task 5 — Real sources in `extension`: active file, selection, diagnostics, open editors
- [x] Task 6 — Git diff source via the existing `IProcessRunner`
- [x] Task 7 — Wire `ContextEngine` into commands, delete the M1 seed collector
- [x] Task 8 — Token-level streaming via `--include-partial-messages`
- [ ] **Milestone gate:** `pnpm verify` green, extension exercised in a real
      VS Code window, all four spikes reported, `ARCHITECTURE.md` and `README.md`
      updated, pushed

**Acceptance:** asking a question sends ranked context (not the whole project), text
streams token by token, and every assumption the Cursor design rests on has been tested
against the real CLI rather than assumed.

---

## Milestone 3 — Cursor surfaces

**Status: in progress.** Plan:
[`plans/2026-08-01-milestone-3-cursor-surfaces.md`](./plans/2026-08-01-milestone-3-cursor-surfaces.md)

Entirely read-only. No hard rule changes in this milestone.

- [x] Chat participant via `vscode.chat.createChatParticipant` _(code complete, unverified)_
- [x] A `reference` context kind that outranks everything the machine noticed
- [x] `ChatPromptReference` → highest-priority `ContextItem` — @-mention is a context
      source, not a second system
- [x] Folders in the `@` menu — inferred from the files inside them, since
      `findFiles` has no way to ask about a directory _(code complete, unverified)_
- [x] Mentions and attachments drawn as chips under the composer — a `<textarea>`
      renders one colour, so the mention cannot be tinted where it is typed
- [x] Image attachments: paste, drop, and a picker; sent to the CLI as `image`
      content blocks on its stream-json stdin, **probed against CLI 2.1.220**
      rather than assumed _(code complete, unverified in a real window)_
- [x] Files dragged from the Explorer become `@mentions` via `text/uri-list` — a
      drop carries bytes, and only VS Code supplies the path
- [x] Slash command catalogue in `shared`, contributed by the manifest
- [x] `definitions.test.ts` extended to cover `chatParticipants[].commands`
- [x] Permission mode **policy** — which persist, which need a restore point (pure)
- [x] Permission mode **picker** in the status bar _(inert until M4 — see below)_
- [x] Git checkpoints through `IProcessRunner` (`git stash create`)
- [ ] **Milestone gate:** verify green, nothing in this milestone can write a file

**Two things a human must close.** Nothing in Milestone 3 has run inside VS Code:
spike V3 is still open, and the participant, the status bar and the reference
narrowing are all code-complete but unverified. Press <kbd>F5</kbd> and work
through Task 6 Step 5 of the plan.

**The picker is currently inert.** The engine still runs every request under its
own read-only policy, so selecting a write mode records the choice and changes
nothing. The status bar says so when a write mode is picked. Wiring `current()`
into the engine is Milestone 4's job, because that is the milestone allowed to
write.

---

## Milestone 4 — Writes: Cmd+K and Composer

**Status: in progress.** Plan:
[`plans/2026-08-01-milestone-4-writes.md`](./plans/2026-08-01-milestone-4-writes.md)

The milestone that turns writing on. It can only do so because M3 built the checkpoint
and the mode picker first.

- [x] `packages/diff` — hunk model shared by Cmd+K and Composer
- [x] Cmd+K inline edit: intercept the `Edit`/`Write` `tool_use`, render decorations,
      apply with a `WorkspaceEdit` on accept — **mechanism (iv), writes stay blocked**
- [x] Cmd+K runs under `manual`, never `dontAsk` — `dontAsk` invites the model to route
      around the block through other tools
- [x] Composer: review model, checkpoint restore, and the Review panel
- [x] Planner pipeline: Analyze → Planning → Show Plan → User Confirm → Execute
- [x] Plan confirmation drives the task queue's existing `waiting` state
- [x] Diff rendered through the VS Code diff editor, not a hand-rolled one
- [x] Flip `MODE_BY_TASK_KIND`; change the rule in `CLAUDE.md` and below, deliberately
- [x] Guard tests: unreviewed-write modes refuse without git; edits outside the
      workspace root are refused in both write paths;
      paths outside the workspace root deny
- [x] Accept all / Reject all pinned above the composer, outside the scrolling
      transcript — the two buttons that decide a run used to scroll away
- [x] The sidebar stopped re-drawing the diff: hunks are read in the editor,
      where they have syntax highlighting and the code around them
- [x] `Accept file` / `Reject file` settle the file's review decision, so the
      sidebar counts down as the editor is worked through _(was a dead end: the
      inline commands rewrote the file but never resolved the review)_
- [x] Hunk placement and lens content extracted to `hunk-lenses.ts` — pure, no
      `vscode`, tested without an editor
- [x] Gutter markers, overview-ruler stripes, and cursor-level accept/reject
      keybindings _(code complete, unverified in a real window)_
- [ ] **Milestone gate:** verify green, no path applies an unreviewed edit without a
      restore point

---

## Milestone 5 — Tier-two workspace

**Status: not started.** Plan written when Milestone 4 closes.

- [x] `packages/memory` — per-workspace coding style, framework, naming, testing strategy
- [x] Memory is sent with context automatically, and is budgeted like any other item
- [x] `packages/mcp` — reads `claude mcp list`; the CLI owns the servers, we only report
- [x] `packages/git` — branch, modified files, staged diff, guarded commit
- [x] Commit requires explicit user confirmation — enforced by the `confirmedByUser` type
- [x] `packages/terminal` — output cap, Running/Completed/Failed/Cancelled, honest cancel
- [x] `packages/timeline` — store with retention cap and stable sequence numbers
- [x] Progressive disclosure: Composer review first, then activity, then the rest
- [ ] **Milestone gate:** verify green, nothing commits or runs without consent

---

## Milestone 6 — Multi-agent, performance, polish

**Status: in progress.**

- [x] Multi-agent orchestration — `TaskQueue.concurrency` already schedules it; the
      unproven half was edit safety, now covered
- [x] Concurrency above 1 proven safe — stale proposals are refused, order-independently
- [x] Performance pass: activation does no blocking I/O; token deltas are coalesced
      before crossing the webview boundary
- [x] Disposal audit for the host-agnostic packages (timeline, terminal)
- [ ] Playwright coverage for the webview
- [ ] Packaging: `.vsix` builds and installs cleanly — **blocked upstream**, see
      [findings](./findings/2026-07-31-cli-protocol.md#packaging--vsix-build-is-blocked)
- [ ] **Milestone gate:** verify green, profiled, packaged

---

## Rules that outlive any single milestone

These come from the project spec and `CLAUDE.md`. They apply to every task above.

- [ ] Never call the Anthropic API directly — if the CLI can do it, prompt the CLI
- [ ] Dependency direction stays `shared ← core ← extension`, `shared ← ui`
- [ ] `core` never imports `vscode`; `ui` never imports `core`
- [ ] No `any`, no magic strings, no hardcoded values
- [ ] Everything that subscribes, spawns or allocates returns `IDisposable`
- [ ] No file changes without either the user accepting a diff, or a write-capable
      mode plus a restore point (changed in Milestone 4 — see `CLAUDE.md`)
- [ ] `pnpm verify` is green — and its output actually read — before any
      milestone is called done

The last one is a checklist you run every time, not a box you tick once.
