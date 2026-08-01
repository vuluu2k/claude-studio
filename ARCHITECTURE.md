# Claude Studio — Architecture

## The core idea

**Claude Code CLI is the brain. The extension is the operating system.**

The extension never calls the Anthropic API. It spawns `claude`, feeds it a
prompt, and renders the `stream-json` it gets back. Planning, editing, tool use,
git and terminal work all happen inside the CLI — which means Claude Studio
inherits the CLI's permissions model, auth, MCP servers, hooks and subagents for
free, and cannot drift away from them.

```
┌──────────────────────── VS Code extension host ────────────────────────┐
│                                                                        │
│  packages/extension  ── composition root, commands, webview transport  │
│         │                                                              │
│         │ depends on interfaces only                                   │
│         ▼                                                              │
│  packages/core       ── DI, CommandBus, ClaudeEngine, TaskQueue        │
│         │                                                              │
│         ▼                                                              │
│  packages/shared     ── Result, Disposable, Emitter, Clock, protocol   │
│                                                                        │
└──────────┬─────────────────────────────────────────────────┬───────────┘
           │ spawn(argv), NDJSON over stdio                  │ postMessage
           ▼                                                 ▼
   ┌───────────────┐                              ┌────────────────────┐
   │ claude (CLI)  │                              │ packages/ui        │
   │  the brain    │                              │ React webview      │
   └───────────────┘                              └────────────────────┘
```

## Dependency rule

`shared ← core ← extension`, and `shared ← ui`. Nothing points back up.

- **`shared`** has zero dependencies. Pure types and primitives. Safe to import
  from both the extension host (Node) and the webview (browser).
- **`core`** is host-agnostic. It may use Node, but never `vscode` — enforced by
  a `no-restricted-imports` ESLint rule, not by convention. This is what makes
  the engine and queue unit-testable without a VS Code instance.
- **`extension`** is the only package that imports `vscode`. It supplies the
  concrete implementations (`NodeProcessRunner`, `OutputChannelLogger`,
  configuration) that `core`'s interfaces describe.
- **`ui`** must never import `core` — `core` pulls in `node:child_process`,
  which cannot be bundled into a webview. Shared vocabulary the UI needs
  (message types, command ids, view descriptors) lives in `shared`.

pnpm is configured with `hoist=false`, so a package that imports something it
did not declare fails to resolve. Package independence is enforced, not hoped for.

## The engine boundary

```ts
interface ClaudeEngine {
  plan(request): EngineRun; // read-only investigation
  execute(request): EngineRun; // approved work
  edit(request): EngineRun; // targeted change
  review(request): EngineRun; // read-only critique
  continue(request): EngineRun; // resume the latest session
  resume(sessionId, request): EngineRun;
  stream(request): EngineRun; // low-level; the rest are wrappers
  cancel(runId): Promise<void>;
}
```

Everything above this line depends on the interface alone. `CliClaudeEngine` is
the default implementation; a Gemini or OpenAI CLI adapter would implement the
same contract and require no changes to commands, tasks, or UI.

### Translation layer

The CLI's `stream-json` format is _not_ Claude Studio's vocabulary. Three small
pure modules do the translation, and they carry most of the integration risk:

| Module             | Responsibility                                              |
| ------------------ | ----------------------------------------------------------- |
| `cli-args.ts`      | Build the argv. Every flag verified against `claude --help` |
| `ndjson.ts`        | Reassemble lines split across stdout chunks                 |
| `stream-mapper.ts` | Raw CLI line → normalised `EngineEvent`                     |

All three are pure functions with no I/O, so schema drift in someone else's CLI
is caught by fast unit tests against captured fixtures rather than by a user.

Two facts about the real wire format that shaped the code:

1. **The `result` line puts `type` last.** A reader that prefix-matches
   `{"type":` silently misses the single most important event. The parser
   therefore `JSON.parse`s the whole line and reads the discriminant from the
   parsed object.
2. **The CLI adds fields between versions.** Every wire interface is a partial
   view; unknown line types survive as `raw` events and unparseable lines as
   `malformed` events. Nothing is dropped silently.

### Process model

One child process per run.

- **Cancellation is honest** — kill the process and the work actually stops.
  `cancel()` sends `SIGTERM`, then `SIGKILL` after a grace period.
- **Multi-turn continuity uses `--resume <session-id>`**, not a long-lived
  process, so a window reload can pick a conversation back up.
- **`completed` never rejects.** A dead CLI is a state the UI renders, not an
  exception six call sites must catch. Spawn failures, non-zero exits, timeouts
  and cancellations all resolve to a summary carrying an outcome.

## Task queue

`TaskQueue` owns _scheduling and state_; it does not know the CLI exists. Work
is delegated to an injected `ITaskExecutor` — `EngineTaskExecutor` in
`packages/extension` is the only class that knows about both.

State transitions are a data table (`TASK_TRANSITIONS` in `shared`), not `if`
chains, so illegal moves throw and the UI can grey out impossible actions:

```
queued → planning → waiting → running → reviewing → completed
              ↘         ↘         ↘          ↘
               └─────────┴─────────┴──────────┴──→ failed / cancelled → queued (retry)
```

`waiting` is the plan-confirmation gate. It exists in the machine now; the UI
that drives it arrives with the Planner in Milestone 3.

## Webview boundary

The webview is a separate JS realm and its input is treated as untrusted:

- One typed protocol (`shared/protocol/messages.ts`) that both sides import, so
  adding a message without handling it is a compile error.
- A runtime discriminant guard on every inbound message.
- Strict CSP with a per-load nonce; `default-src 'none'`, no remote origins.
- The host generates the HTML shell rather than serving Vite's `index.html`,
  which is what makes the per-load nonce possible.

Runs outlive webviews. VS Code disposes a webview when the sidebar is collapsed,
so events are published to a `RunBroadcaster` that the view subscribes to,
rather than posted directly. A torn-down view cannot kill a run.

## Trade-offs taken

**One process per run, not a persistent session process.**
Costs a process spawn (~1–2s of CLI startup) per turn. Buys real cancellation,
crash isolation, and resume-after-reload. The alternative — a long-lived process
per conversation — is faster per turn but makes a hung turn unkillable without
losing the session, and head-of-line-blocks concurrent tasks.

**Hand-rolled DI container instead of InversifyJS/tsyringe.**
~150 lines, no decorators, no `reflect-metadata`, no runtime dependency in
`core`. Wiring is explicit and greppable, and every service can be constructed
directly in a test without the container. Costs some ceremony in the composition
root.

**Writing is enabled through refusal, not through trust.**
`edit`, `refactor`, `test` and `optimize` map to the engine's `edit` mode, which
runs the CLI under `manual`. Spike V1 established what that means in practice:
the CLI announces the change as an ordinary `tool_use` block carrying
`old_string` and `new_string`, and its own write is then refused. So the host
receives a structured diff, renders it, and applies a `WorkspaceEdit` only once
the user accepts. Nothing is parsed out of prose and nothing lands early.

`dontAsk` is deliberately not used for this. Its refusal tells the model it "may
attempt to accomplish this action using other tools", which invites a write
through `Bash` and past an interceptor watching the edit path.

Multi-file agentic work cannot use the same mechanism — the model is told every
edit failed and stops making progress — so Composer runs under `acceptEdits`
with a `git stash create` checkpoint taken first, and reviews against it.

**Only 4 of the 13 planned packages exist.**
`shared`, `core`, `extension`, `ui` are fully implemented. `context`, `git`,
`terminal`, `diff`, `planner`, `review`, `timeline`, `memory` and `mcp` are
deliberately _not_ scaffolded: empty packages with placeholder exports would
count as done in a file listing while being dead weight in the build. Their
boundaries are designed for (see the dependency rule and the engine interface);
they get created when their milestone starts. The one exception is a minimal
`extension/src/context/editor-context.ts`, because the Explain/Refactor commands
need _some_ context to be meaningful in M1 — it is the seed for
`packages/context`.

**`exactOptionalPropertyTypes` is on.**
"Absent" and "present but undefined" are genuinely different in this codebase
(a retried task must have no `errorMessage`, not `errorMessage: undefined`).
Costs some `...(x === undefined ? {} : { x })` spread noise at construction
sites; buys not having to reason about which of the two a check meant.

## Testing strategy

143 tests, all sub-second, no VS Code instance and no API calls:

- `IProcessRunner` is an interface; `FakeProcessRunner` replays recorded CLI
  output, including chunk boundaries that split a JSON line in half.
- `Clock` is injected everywhere; `FakeClock` makes timeouts and debounce
  deterministic. A lint rule bans bare `new Date()`.
- `definitions.test.ts` reads `packages/extension/package.json` and asserts the
  contributed command ids and titles match the catalogue — the manifest and the
  code are two copies of the same information, and this is what stops them
  drifting.

A separate end-to-end smoke test drives the real CLI to confirm the fakes are
not lying about the wire format.
