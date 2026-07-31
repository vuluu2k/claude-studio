# Claude Studio

An AI engineering workspace for VS Code that uses the **Claude Code CLI** as its
engine.

Claude Code does the thinking — planning, editing, tools, git, tests. Claude
Studio gives it a workspace: context collection, a task queue, a streaming
timeline, review, and diff. No Anthropic API key is used or needed; the CLI's
own auth, permissions, MCP servers and hooks apply.

## Requirements

- **Claude Code CLI** on your `PATH` (`claude --version`), 2.1.x or newer
- **Node.js** ≥ 20.10
- **pnpm** ≥ 9 (`corepack enable pnpm`)
- **VS Code** ≥ 1.90

## Getting started

```bash
pnpm install
pnpm build
```

Then press <kbd>F5</kbd> in VS Code and pick **Run Claude Studio**. A second VS
Code window opens with the extension loaded; the Claude Studio icon appears in
the activity bar.

For iterative work use **Run Claude Studio (watch)**, which rebuilds the
extension bundle and webview on save.

## Commands

All commands live under the **Claude** category in the command palette.

| Command                     | What it does                                     |
| --------------------------- | ------------------------------------------------ |
| `Claude: Ask`               | Ask about the workspace                          |
| `Claude: Edit`              | Propose a change to the selection or active file |
| `Claude: Explain`           | Explain the selected code                        |
| `Claude: Refactor`          | Propose a refactor                               |
| `Claude: Generate Test`     | Propose tests matching the repo's conventions    |
| `Claude: Optimize`          | Find performance problems and propose fixes      |
| `Claude: Review`            | Review current changes                           |
| `Claude: Continue`          | Continue the most recent session                 |
| `Claude: Resume`            | Resume a specific session by id                  |
| `Claude: Cancel`            | Cancel running tasks                             |
| `Claude: Search Context`    | Locate something in the workspace                |
| `Claude: Workspace Summary` | Summarise the workspace                          |
| `Claude: Fix Diagnostics`   | Diagnose the active file's problems              |
| `Claude: Explain Error`     | Explain an error or the current diagnostics      |

Default keybindings: <kbd>⌘⌥A</kbd> ask, <kbd>⌘⌥E</kbd> edit,
<kbd>⌘⌥Esc</kbd> cancel.

## Settings

| Setting                                     | Default  | Purpose                                          |
| ------------------------------------------- | -------- | ------------------------------------------------ |
| `claudeStudio.engine.executable`            | `claude` | Path to the CLI                                  |
| `claudeStudio.engine.model`                 | `""`     | `opus` / `sonnet` / full id; empty = CLI default |
| `claudeStudio.engine.runTimeoutMs`          | `600000` | Force-kill a run after this long                 |
| `claudeStudio.engine.additionalDirectories` | `[]`     | Extra readable dirs (`--add-dir`)                |
| `claudeStudio.engine.strictMcpConfig`       | `false`  | Ignore ambient MCP config                        |
| `claudeStudio.engine.includeHookEvents`     | `false`  | Show hook lifecycle in the Timeline              |
| `claudeStudio.tasks.concurrency`            | `1`      | Parallel agent tasks                             |
| `claudeStudio.logLevel`                     | `info`   | Output channel verbosity                         |

## Development

```bash
pnpm verify        # format:check + lint + typecheck (4 packages + tests) + test
pnpm test:watch    # vitest in watch mode
pnpm build         # build every package
pnpm watch         # rebuild on save
```

`pnpm verify` is the gate. It must be green before a milestone is considered
done.

## Status

Progress is tracked in git so it is identical on every machine:
**[`docs/superpowers/PROGRESS.md`](./docs/superpowers/PROGRESS.md)**. Start there
after a `git pull` — it says which milestone is active, which plan to open, and
which step to continue from. Plans live in `docs/superpowers/plans/`.

**Milestone 1 complete** — architecture, extension scaffold, `ClaudeEngine`,
sidebar, command system, task queue.

Write-capable engine modes are intentionally disabled until Milestone 3 ships
the Review pipeline: every task currently runs in the CLI's read-only `plan`
permission mode, so nothing is written to disk without a review UI to approve
it. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the reasoning and the full set
of trade-offs.

| Milestone | Scope                                             | State   |
| --------- | ------------------------------------------------- | ------- |
| 1         | Architecture, scaffold, engine, sidebar, commands | ✅ done |
| 2         | Chat polish, streaming, Timeline, Context Engine  | next    |
| 3         | Planner, Review, Diff, accept/reject              | planned |
| 4         | Workspace Memory, MCP, Git, Terminal              | planned |
| 5         | Multi-agent, performance, polish                  | planned |
