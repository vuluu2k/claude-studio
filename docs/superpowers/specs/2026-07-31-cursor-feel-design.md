# Design — Cursor-like interaction, Claude Code CLI as the brain

**Date:** 2026-07-31
**Status:** Approved, pending verification spikes
**Supersedes:** the milestone ordering in `docs/superpowers/PROGRESS.md` (M2–M5)

---

## Goal

Make Claude Studio feel like working in Cursor, while `claude` remains the brain.
Concretely, four behaviours, chosen by the user:

1. **Cmd+K inline edit** — select code, state an intent, see the diff in the buffer, accept or reject without leaving the editor.
2. **Composer** — one prompt, multi-file change, review each diff, accept or reject.
3. **@-mention context** — the user picks context explicitly instead of only relying on automatic ranking.
4. **Slash commands** — both Studio verbs and the CLI's own commands.

## Non-goals

**Tab autocomplete is out of scope, permanently, under this architecture.** It needs sub-100ms
latency and a fill-in-middle model. `ARCHITECTURE.md` takes ~1–2s of CLI startup per run by
design, the CLI has no FIM mode, and `CLAUDE.md` forbids calling the Anthropic API directly.
Delivering Tab would mean breaking one of those three. The user explicitly dropped it.

---

## Decisions

| Decision                                                                      | Choice                                                    | Consequence                                                                                                         |
| ----------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Existing workspace features (task queue, timeline, roadmap view, multi-agent) | **Keep all of it.** Cursor is an interaction layer on top | Risk of feeling neither like Cursor nor like a workspace. Mitigated by progressive disclosure, below                |
| Agent autonomy                                                                | **Auto-accept exists, default off**                       | `CLAUDE.md` and `PROGRESS.md` hard rules change deliberately in M4                                                  |
| Permission modes                                                              | **All six exposed in a picker**                           | Faithful to Claude Code, which has the same picker on Shift+Tab. Guardrails are scoping and checkpoints, not hiding |
| Roadmap                                                                       | **Rewritten around the Cursor goal**                      | M2–M5 become M2–M6, below                                                                                           |

---

## Approach

### Chosen: hybrid (VS Code chat participant + hand-rolled inline edit)

| Surface                         | Provider                                           |
| ------------------------------- | -------------------------------------------------- |
| Chat, @-mention, slash commands | `vscode.chat.createChatParticipant` — the platform |
| Cmd+K inline diff               | Hand-rolled with `createTextEditorDecorationType`  |
| Composer multi-file review      | Webview, built on `packages/diff`                  |
| Tasks / Timeline / Roadmap      | Existing webview, demoted to tier two              |

VS Code 1.125's stable API gives two things away for free, verified by reading
`@types/vscode@1.125.0/index.d.ts` (the package ships `index.d.ts` only, so everything
found there is stable, not proposed):

```ts
interface ChatRequest {
  readonly references: readonly ChatPromptReference[]; // @-mention
  readonly command: string | undefined; // slash command
}
```

The Chat Participant API was finalized in VS Code 1.90 (May 2024), Insiders-only at the time.
The current `engines.vscode: "^1.90.0"` may already suffice — **spike V3 confirms or corrects this.**

### Rejected: register the CLI as a `LanguageModelChatProvider`

`chat.registerLanguageModelChatProvider(vendor, provider)` is stable and would deliver native
inline chat, native edit-mode accept/reject, and @-references with no UI work at all.

It is rejected because of an impedance mismatch that cannot be engineered away: **VS Code wants a
model it can run an agent loop around; we have an agent that runs its own loop.** Adopting it means
demoting `claude` from brain to dumb model, losing its MCP servers, hooks, subagents and tool use —
the exact inheritance `ARCHITECTURE.md` names as the reason this project exists.

### Rejected: hand-roll every surface in the webview

Full control, no version floor to worry about. Rejected because it means months rebuilding what
the platform already ships, and the result will always sit slightly off from native feel.

---

## Architecture

The Cursor layer must not bend the dependency rule. Chat participant and inline edit both need
`vscode`, so they live in `extension` — the only package allowed to import it. Pure logic sinks
below, exactly as `cli-args` / `ndjson` / `stream-mapper` already do.

```
packages/extension/src/
  chat/participant.ts        vscode-facing: createChatParticipant
  chat/reference-mapper.ts   ChatPromptReference -> ContextItem   (pure, unit-tested)
  inline/inline-edit.ts      Cmd+K: decorations, accept/reject
  inline/edit-session.ts     one Cmd+K turn, owns disposal

packages/context/            M2 as already planned
packages/diff/               M4; hunk model shared by Cmd+K and Composer
```

No new packages. `ARCHITECTURE.md` already argues that empty packages with placeholder exports are
dead weight in the build; that argument still holds.

### @-mention is a context source, not a second system

`ChatPromptReference` maps to a `ContextItem` and enters `packages/context` as an `IContextSource`
with the highest priority — what the user picked outranks what the ranker guessed. M2 Tasks 1–7
are unchanged; this adds one source.

### Slash commands come in two kinds

| Kind   | Source                                            | Examples                                        |
| ------ | ------------------------------------------------- | ----------------------------------------------- |
| Studio | Static, `contributes.chatParticipants[].commands` | `/plan`, `/review`, `/edit` → `EngineMode`      |
| CLI    | Passthrough, forwarded verbatim to `claude`       | `/init`, `.claude/commands/*.md`, plugin skills |

Anything starting with `/` that does not match a Studio command is forwarded unchanged.
**Passthrough confirmed by spike V2** — a custom `.claude/commands/probecmd.md` sent as an
ordinary stream-json user message was expanded before the model saw it. No work is required
beyond forwarding the text.

Manifest drift is prevented by extending `definitions.test.ts`, which already reads
`packages/extension/package.json` and asserts contributed command ids match the catalogue,
to cover `chatParticipants[].commands`. Reuse the existing mechanism; do not invent a second one.

---

## Cmd+K inline edit

### Mechanism candidates

|                                      | How                                                                                                           | Problem                                                                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| (i) Read-only + parse                | CLI runs `plan`, returns code in a fenced block, extension parses                                             | Parsing model prose is brittle — commentary, partial output, reformatting                                                                   |
| (ii) Write then revert               | `acceptEdits`, snapshot first, Esc restores                                                                   | The file changes on disk before review. Breaks the letter of the rule, and fights formatters and other extensions watching for file changes |
| (iii) Permission broker              | CLI runs `manual`; when it wants `Edit`, it asks, over the stream-json control channel                        | **Does not exist.** Disproved by spike V1 — there is no permission channel and no `control_request` line                                    |
| **(iv) Blocked write, host applies** | Writes stay blocked; the extension reads the `Edit` `tool_use` off the stream and applies it itself on accept | The model is told the edit failed                                                                                                           |

**Chosen: (iv) for Cmd+K, (ii) for Composer.** Established by spike V1 against CLI 2.1.220 —
see [`../findings/2026-07-31-cli-protocol.md`](../findings/2026-07-31-cli-protocol.md).

Mechanism (iii) was the original choice and it does not exist. What the CLI does instead is
better: it emits an ordinary `tool_use` block carrying the full structured edit **before**
attempting the write, and the write is blocked.

```
ASSISTANT tool_use: Edit { file_path, old_string, new_string, replace_all }
USER tool_result is_error=true: "Claude requested permissions to write to …,
                                 but you haven't granted it yet."
```

`old_string` → `new_string` is the diff, handed over as structured data. Nothing is parsed,
nothing is written early, and no undocumented protocol is involved.

**The two surfaces cannot share one mechanism.** The model receives `is_error: true` and believes
the edit failed. For a single-shot Cmd+K that is harmless — the turn is over. For multi-file
agentic work the model would be blocked at every step and would start reasoning about the failure
instead of continuing. So:

| Requirement         | Mechanism | Implementation                                                        |
| ------------------- | --------- | --------------------------------------------------------------------- |
| Cmd+K inline        | (iv)      | Writes blocked; host renders the `tool_use` and applies on accept     |
| Composer multi-file | (ii)      | Writes allowed, checkpoint taken first, review against the checkpoint |
| Auto-accept         | (ii)      | The same path as Composer, with the review step skipped               |

This is evidence **for** the permission mode picker rather than against it: the modes are not
cosmetic, they select genuinely different execution shapes.

### Flow

```
Cmd+K with a selection
  -> instruction widget
     -> engine.edit({ mode: 'edit', context: file + selection + @refs })
        -> stream-json ... assistant tool_use { Edit, old_string, new_string }
           -> red/green decorations in the buffer
              Tab   -> host applies a WorkspaceEdit -> decorations cleared
              Esc   -> discard; the file never changed
              Cmd+. -> cancel(runId) -> SIGTERM, the M1 path
```

The decision to apply is pure and lives in `core`. Rendering and the `WorkspaceEdit` live in
`extension`.

### Two constraints mechanism (iv) must respect

Both established by spike V4, and both are correctness requirements rather than preferences.

**Cmd+K must run under `manual`, never `dontAsk`.** Both block the write, but their refusals read
differently to the model. `dontAsk` says _"Permission to use Write has been denied … IMPORTANT:
You \*may\* attempt to accomplish this action using other tools"_ — an invitation to route around
the block, for instance by writing through `Bash`. `manual` says only that permission has not been
granted yet. Under `dontAsk`, mechanism (iv) would leak writes through a tool it is not watching.

**The interceptor must watch `Write`, not only `Edit`.** Under `dontAsk` the model reached for
`Write`. An interceptor keyed to `Edit` alone would show the user nothing while the model kept
trying to modify the file by other means.

### Known risks

**Composer inherits mechanism (ii)'s exposure.** Files change on disk before the user sees them,
with only the checkpoint between a bad run and lost work. The checkpoint is therefore not optional
for any Composer run — see Safety below.

**`auto` and `acceptEdits` are indistinguishable** under the V4 probe: both wrote, neither refused
anything. The picker must not describe a difference it cannot demonstrate.

**Cmd+K will be slower than Cursor.** `ARCHITECTURE.md` accepts ~1–2s of CLI startup per run, plus
inference. Cursor's Cmd+K lands around 1–3s; this will likely be 5–10s. No design hides that.
Mitigation is streaming the first tokens into the widget immediately so it does not appear dead.
Revisiting the one-process-per-run trade-off is out of scope until there is evidence from real use —
that trade-off buys honest cancellation and resume-after-reload.

**Decorations are allocations.** Each `EditSession` is an `IDisposable` in a `DisposableStore`.
A leaked `TextEditorDecorationType` keeps painting after its session is gone.

---

## Permission mode picker

The platform owns the native chat input box, so a dropdown cannot be injected there. The picker
lives in neutral ground: a **status bar item**, always visible, click to change.

```
                                         ⟨ Claude: manual ⟩
```

The mode is never hidden state — the same principle as Claude Code's own Shift+Tab indicator.
A keyboard path exists through Studio slash commands (`/plan`, `/acceptEdits`, …).

**The default is `plan` through M3, and `manual` from M4 onward** — the first mode where Cmd+K's
review-per-edit loop exists to make writing safe.

All six modes from `CLI_PERMISSION_MODES` are selectable. The guardrail is persistence scope:

| Modes                                  | Persisted as workspace default | Session only                 |
| -------------------------------------- | ------------------------------ | ---------------------------- |
| `plan`, `manual`, `acceptEdits`        | yes                            |                              |
| `auto`, `dontAsk`, `bypassPermissions` | no                             | yes — reset on window reload |

Nothing dangerous survives a restart silently. This replaces the `autoAccept: { enabled }` setting
considered earlier: with a mode picker, that boolean is just "the picker is on `acceptEdits`".
One control, not two.

**`claude --help` does not document what `auto`, `dontAsk` and `manual` each do.** UI labels and
descriptions must not be written until spike V4 establishes their real semantics. Guessing at a
label is the fastest way to mislead the user about what they just enabled.

---

## Safety

### The rule that replaces "never edit without review"

> **No file changes without one of: (a) the user saw the diff and accepted it, or (b) the user
> explicitly enabled a write-capable mode for this workspace, and a restore point exists.**

Clause (b) has two conditions, not one.

### Checkpoints

Before the first write of any run, take a restore point through the existing `IProcessRunner`
(M2 Task 6 already introduces git through that interface — reuse it, add no dependency):

```
git stash create    # a commit object; does not touch the working tree or the stash stack
```

`claudeStudio.restoreCheckpoint` returns to it.

**Checkpointing is required for unreviewed writes only.** The distinction is which clause of the
rule a mode satisfies:

| Mode                                                  | Satisfies                                        | Checkpoint required |
| ----------------------------------------------------- | ------------------------------------------------ | ------------------- |
| `plan`, `review`                                      | cannot write at all                              | no                  |
| `manual`                                              | clause (a) — every edit reviewed before it lands | no                  |
| `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions` | clause (b) — edits land unreviewed               | **yes**             |

For the bottom row, if the workspace is not a git repository or has no commits, the mode cannot be
enabled and the picker refuses with a stated reason. No net, no jump. `manual` is deliberately
exempt so Cmd+K keeps working in a directory that is not a git repository — an edit the user
approves one at a time never needed the net.

### Scope ceiling

Even with a write-capable mode selected:

|                                            | Auto-approved   |
| ------------------------------------------ | --------------- |
| `Edit` / `Write` inside the workspace root | yes             |
| Writes outside the workspace root          | no — always ask |
| `Bash`, `WebFetch`, other tools            | no — always ask |

`bypassPermissions` is selectable but session-scoped and requires one confirmation per session.

### What never changes

`plan` and `review` engine modes stay read-only. Ask / Explain / Review cannot write regardless of
the picker, because they run under `permissionMode: 'plan'` and the model cannot write even if it
decides to. The picker affects `edit` and `execute` only.

### Tests that protect the rule

Three tests must exist and must fail loudly if a default is flipped:

1. A broker built from default config denies an `Edit` permission request.
2. Enabling `acceptEdits` / `auto` / `dontAsk` / `bypassPermissions` in a non-git workspace fails,
   and enabling `manual` in the same workspace succeeds.
3. A write-capable mode plus a path outside the workspace root denies.

---

## Surfaces

### One place to type, one place to watch

| Surface                        | Role                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| Native chat (`@claude-studio`) | The only place prompts are typed. Gets @-mention and slash commands from the platform |
| Webview sidebar                | The place to watch. Composer review, live run activity, tasks, timeline, roadmap      |

`chat-view` in the webview changes role rather than being deleted: it stops accepting prompts and
becomes run activity. This is what keeps "keep everything" from turning into "two half-built chats".

### Progressive disclosure

Sidebar priority when opened:

1. Edits awaiting review → Composer review panel.
2. A run in flight → streaming activity.
3. Idle → compact state: current mode, latest session.

Tasks, Timeline and Roadmap stay behind the existing `view-switcher` — one click away, not the
front door. This is the concrete mitigation for the "neither one nor the other" risk accepted when
choosing to keep the workspace features.

---

## Roadmap

Replaces the M2–M5 ordering in `PROGRESS.md`. The rewrite is cheap: M2's Tasks 0–8 are written in
full and all survive; only the Timeline outlines (old Tasks 9–11) move.

Ordering principle: **surfaces before writes.** M3 delivers the participant, @-mention, slash
commands and the mode picker while staying entirely read-only, so no hard rule changes. M4 turns
writes on, and can only do so because M3 built the checkpoint and the picker first.

**M2 — Ground truth and streaming** _(rewritten)_

- Task 0: run the extension in a real VS Code window, record what breaks _(unchanged)_
- Task V (new): the four verification spikes below, output a findings document
- Tasks 1–7: Context Engine _(unchanged, plus the @-reference source)_
- Task 8: token-level streaming _(unchanged)_
- Timeline (old Tasks 9–11) moves to M5

**M3 — Cursor surfaces**

- Chat participant; `ChatPromptReference` → highest-priority `ContextItem`
- Slash commands: static Studio set plus CLI passthrough
- Permission mode picker in the status bar, persisted vs session scoping
- Git checkpoints through `IProcessRunner`
- Entirely read-only. No hard rule changes.

**M4 — Writes: Cmd+K and Composer**

- Permission broker, mechanism decided by spike V1
- `packages/diff` hunk model, shared by Cmd+K and Composer
- Cmd+K decorations; Composer review panel
- Flip `MODE_BY_TASK_KIND`; change the rules in `CLAUDE.md` and `PROGRESS.md` deliberately
- The three guard tests above

**M5 — Tier-two workspace** — memory/rules, MCP view, git panel, terminal, Timeline _(moved from M2)_

**M6 — Multi-agent, performance, packaging**

### Verification spikes

| #          | Question                                                                         | Blocks            | If it fails                                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ~~**V1**~~ | ~~Does the CLI emit permission requests over the stream-json control protocol?~~ | ~~**All of M4**~~ | **Answered 2026-07-31: no. Mechanism (iv) adopted for Cmd+K, (ii) for Composer**                                                                        |
| ~~**V2**~~ | ~~Do the CLI's own slash commands pass through?~~                                | ~~Half of M3~~    | **Answered 2026-07-31: yes — verbatim forwarding is enough**                                                                                            |
| **V3**     | What `engines.vscode` floor does `createChatParticipant` actually need?          | All of M3         | Raise the floor; if it is too high, revisit the whole approach                                                                                          |
| ~~**V4**~~ | ~~How do `auto`, `dontAsk` and `manual` differ?~~                                | ~~Picker labels~~ | **Answered 2026-07-31: `manual` aliases `default` and blocks; `auto`/`acceptEdits` write, indistinguishable; `dontAsk` blocks but invites workarounds** |

**Three of the four spikes have run.** V1's mechanism did not exist and a better one replaced it;
V2 passed outright; V4 produced the behaviour table the picker needs, and two correctness
constraints nobody would have guessed. Only V3 remains, and it needs a human at a keyboard.

---

## Testing

Unchanged in philosophy from `ARCHITECTURE.md`: pure functions for anything that can be pure,
`FakeProcessRunner` replaying recorded CLI output for anything that cannot.

- `reference-mapper` is pure — table-driven tests, no VS Code instance.
- Broker decisions are pure — the three guard tests above.
- Broker wire handling replays a recorded permission-request stream through `FakeProcessRunner`.
- **Plus a real-CLI smoke test.** A passing fake proves the code matches the assumption, not that
  the assumption matches `claude`. This applies with extra force to V1, whose protocol is
  undocumented.

---

## Trade-offs accepted

**Two chat surfaces exist.** Mitigated by role separation, not eliminated. If in practice users
still try to type into the webview, that is a signal the split failed and should be revisited.

**Cmd+K is slower than Cursor's.** Accepted for now in exchange for honest cancellation and
resume-after-reload. Revisit only with evidence from real use.

**The write-without-review rule is weakened deliberately.** Replaced by a two-condition rule and
three tests, not by good intentions.

**The workspace features are kept although they are not Cursor-shaped.** The user's explicit call,
after the "neither one nor the other" risk was raised. Progressive disclosure is the mitigation.
