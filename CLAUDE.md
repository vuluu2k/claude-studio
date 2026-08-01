# Claude Studio

VS Code extension that uses the **Claude Code CLI** as its AI engine. The CLI is
the brain; the extension is the operating system around it.

Read `ARCHITECTURE.md` before changing structure. It is the contract.

## Hard rules

- **Never call the Anthropic API directly.** If the CLI can do it, prompt the CLI.
- **Dependency direction:** `shared ← core ← extension`, `shared ← ui`. Never upward, never circular.
- **`core` must not import `vscode`** — enforced by ESLint, not convention.
- **`ui` must not import `core`** — `core` pulls in `node:child_process`, which cannot be bundled into a webview. Put shared vocabulary in `shared`.
- **No `any`.** No magic strings. No hardcoded values — config lives in one place per package with explicit defaults.
- **Everything that subscribes, spawns or allocates returns `IDisposable`** and is owned by a `DisposableStore`. A leak is a bug.
- **No file changes without one of:** (a) the user saw the diff and accepted it,
  or (b) the user explicitly enabled a write-capable mode for this workspace and
  a restore point exists. Cmd+K satisfies (a) through mechanism (iv) — the CLI
  runs under `manual`, its own write is refused, and the host applies the edit
  only on accept. Composer satisfies (b) with a `git stash create` checkpoint.
  `edit` mode must never be raised to `acceptEdits` by default, and `plan` and
  `review` must stay read-only whatever the mode picker says.

## Commands

```bash
pnpm verify   # format:check + lint + typecheck (4 packages + tests) + test — the gate
pnpm build    # build every package
pnpm watch    # rebuild on save
```

`pnpm verify` must be green before claiming a milestone is done. Read the actual
output; a partial run is not evidence.

## Working with the CLI integration

The wire format belongs to someone else's tool and changes between versions.

- Verify flags against `claude --help` before using them. Do not trust memory.
- The `result` line puts `type` **last** — always `JSON.parse` the whole line.
- Unknown line types become `raw` events, unparseable lines become `malformed`.
  Never drop a line silently.
- After changing the translation layer, confirm against the **real** CLI, not
  just `FakeProcessRunner`. A passing fake proves the code matches your
  assumption, not that your assumption matches `claude`.

## Milestones

**Read `docs/superpowers/PROGRESS.md` first, every session.** It is the source of
truth for what is done and what is active — checked into git so it is the same on
every machine. Tick a checkbox in the same commit as the work it describes; a
ticked box with no commit behind it will mislead the next machine.

Detailed per-milestone plans live in `docs/superpowers/plans/`. Write the next
milestone's plan only when the current one closes — writing it earlier means
inventing details about code that does not exist yet.

Do not start the next milestone until the current one is complete and verified.
After each: explain the architecture, state the trade-offs, self-review, refactor,
propose next steps.

1. ✅ Architecture, scaffold, `ClaudeEngine`, sidebar, commands, task queue
2. Chat polish, streaming, Timeline, Context Engine
3. Planner, Review, Diff, accept/reject
4. Workspace Memory, MCP, Git, Terminal
5. Multi-agent, performance, polish

## Agents

`.claude/agents/` — `architect` (boundaries), `extension-engineer` (implementation),
`ux-reviewer` (webview UI), `performance` (blocking/leaks), `testing` (adequacy),
`security` (spawn, CSP, data handling).
