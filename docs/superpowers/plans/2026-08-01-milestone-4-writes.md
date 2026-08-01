# Milestone 4 — Writes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Claude Studio change files — through mechanism (iv), where the CLI's write stays blocked, the host renders the proposed edit, and the host applies it only if the user accepts.

**Architecture:** The CLI emits a `tool_use` block carrying `file_path`, `old_string` and `new_string` **before** attempting the write, and the write is refused. That block is a structured diff handed over for free. `packages/diff` turns it into hunks; the extension renders them and applies a `WorkspaceEdit` on accept.

**Tech Stack:** TypeScript 5.7 strict, `vscode.WorkspaceEdit`, `createTextEditorDecorationType`, Vitest.

**Spec:** [`../specs/2026-07-31-cursor-feel-design.md`](../specs/2026-07-31-cursor-feel-design.md)
**Findings:** [`../findings/2026-07-31-cli-protocol.md`](../findings/2026-07-31-cli-protocol.md)

## What Milestone 4 is allowed to change

This is the milestone that weakens the project's oldest rule, and it does so deliberately rather than by drift. The rule becomes:

> **No file changes without one of: (a) the user saw the diff and accepted it, or (b) the user explicitly enabled a write-capable mode for this workspace, and a restore point exists.**

Three tests defend it (Task 6). Nothing else in the repo may relax it further.

## Global Constraints

- Never call the Anthropic API directly.
- Dependency direction is `shared ← core ← extension`, `shared ← context`, `shared ← diff`, `shared ← ui`. `core` must not learn about `context` or `diff`.
- `shared`, `core`, `context` and `diff` must never import `vscode`.
- No `any`. No magic strings. No hardcoded values.
- Anything that subscribes, spawns or allocates returns `IDisposable`.
- **Cmd+K runs under `manual`, never `dontAsk`.** Spike V4 found that `dontAsk` tells the model it "may attempt to accomplish this action using other tools", inviting it to write through `Bash` and past an interceptor watching only the edit path.
- **The interceptor watches `Write` as well as `Edit`.** Under `dontAsk` the model reached for `Write`.
- Every task ends with `pnpm verify` green and a commit that ticks its box.

## File Structure

| File                                                     | Responsibility                                     |
| -------------------------------------------------------- | -------------------------------------------------- |
| `packages/diff/src/types.ts`                             | `ProposedEdit`, `DiffHunk`                         |
| `packages/diff/src/hunks.ts`                             | old/new text → hunks (pure)                        |
| `packages/diff/src/tool-edit.ts`                         | `tool_use` input → `ProposedEdit` (pure)           |
| `packages/extension/src/edits/edit-collector.ts`         | Collects proposed edits off an `EngineRun`         |
| `packages/extension/src/edits/inline-edit.ts`            | Cmd+K: decorations, accept/reject, `WorkspaceEdit` |
| `packages/extension/src/runtime/engine-task-executor.ts` | `MODE_BY_TASK_KIND` flips                          |

---

## Task 1: The diff package

**Files:** create `packages/diff/{package.json,tsconfig.json}`, `src/{types,hunks,tool-edit,index}.ts` and tests; register in root `tsconfig.json`, `tsconfig.test.json`, `eslint.config.mjs`.

**Interfaces:**

- `interface ProposedEdit { toolUseId: string; tool: 'Edit' | 'Write'; path: string; oldText: string; newText: string; replaceAll: boolean }`
- `interface DiffHunk { startLine: number; removed: readonly string[]; added: readonly string[] }`
- `function computeHunks(oldText: string, newText: string): DiffHunk[]`
- `function toProposedEdit(toolUseId: string, name: string, input: unknown): ProposedEdit | undefined`

- [ ] **Step 1: Write the failing tests** — see Task 1 test code in the repository history; every case below must exist:
      identical text yields no hunks; a single changed line yields one hunk with one removed and one added line;
      a pure insertion yields a hunk with no removed lines; a pure deletion yields a hunk with no added lines;
      `toProposedEdit` accepts an `Edit` input, accepts a `Write` input (whose `old_string` is absent and whose
      `new_string` is the whole file), rejects an unrelated tool, and rejects malformed input rather than throwing.
- [ ] **Step 2: Run and watch them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: `pnpm verify`, commit**

---

## Task 2: Collect proposed edits from a run

**Files:** `packages/extension/src/edits/edit-collector.ts` + test.

- `class EditCollector` — subscribes to an `EngineRun`'s events, converts every `tool_use` for `Edit`/`Write` into a `ProposedEdit`, and exposes them in arrival order.
- Must ignore other tools, and must not throw on malformed input.
- Test with a `FakeProcessRunner`-driven run replaying the V1 fixture.

---

## Task 3: Cmd+K inline edit

**Files:** `packages/extension/src/edits/inline-edit.ts`, manifest command + keybinding.

- Command `claudeStudio.inlineEdit`, bound to <kbd>Cmd+K</kbd> when `editorTextFocus`.
- Takes the selection, asks for an instruction, runs the engine in `edit` mode under `manual`.
- Renders each `ProposedEdit` as red/green decorations in the buffer.
- <kbd>Tab</kbd> applies a `WorkspaceEdit`; <kbd>Esc</kbd> discards; <kbd>Cmd+.</kbd> cancels the run.
- Every session is an `IDisposable`; decoration types are disposed with it.

---

## Task 4: Composer review

**Files:** webview panel listing every `ProposedEdit` of a run, with accept/reject per file and for all.
Uses mechanism (ii): writes are allowed, a checkpoint is taken first, review happens against the checkpoint.

---

## Task 5: Make the mode picker real

`registerModeStatusBar` already tracks a mode and nothing consumes it. Wire `current()` into the engine
configuration so selecting a mode changes what the CLI is allowed to do, and delete the "inert" notice
Milestone 3 added. Flip `MODE_BY_TASK_KIND` so `edit`, `refactor`, `test` and `optimize` reach write modes.

---

## Task 6: Change the rule, and defend it

- Update `CLAUDE.md` and `PROGRESS.md` to the two-condition rule stated above.
- Three tests that must fail loudly if a default is flipped:
  1. A collector built from default config proposes rather than applies.
  2. Enabling `acceptEdits` / `auto` / `dontAsk` / `bypassPermissions` in a non-git workspace fails, and `manual` succeeds.
  3. A write-capable mode plus a path outside the workspace root is refused.

---

## Milestone 4 gate

- [ ] `pnpm verify` green, output read
- [ ] Cmd+K exercised in a real VS Code window: diff appears, Tab applies, Esc leaves the file untouched
- [ ] No path applies an unreviewed edit without a restore point
- [ ] `CLAUDE.md` and `PROGRESS.md` carry the new rule
- [ ] `ARCHITECTURE.md` updated
- [ ] Pushed
