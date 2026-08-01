# Milestone 3 — Cursor Surfaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Claude Studio the conversational surface of Cursor — a chat participant with @-mention context and slash commands, plus a visible permission-mode picker and a git restore point — without any of it being able to write a file.

**Architecture:** VS Code's stable chat participant API supplies the surface; `ChatRequest.references` becomes the highest-priority `IContextSource` in the `packages/context` engine built in Milestone 2. Everything that can be pure is pure and lives below `extension`; the participant handler itself is a thin adapter.

**Tech Stack:** TypeScript 5.7 strict, `vscode.chat` (stable since 1.90), Vitest, the existing `IProcessRunner` and `ContextEngine`.

**Spec:** [`../specs/2026-07-31-cursor-feel-design.md`](../specs/2026-07-31-cursor-feel-design.md)
**Findings:** [`../findings/2026-07-31-cli-protocol.md`](../findings/2026-07-31-cli-protocol.md)

## Blocking precondition

**Spike V3 has not run.** It needs a human to press <kbd>F5</kbd> and confirm three things: that a participant appears in the `@` picker at all, that `references` is non-empty when a file is attached, and that `command` is populated for a declared slash command. The throwaway participant that answers it is already on `main`
(`packages/extension/src/chat/probe-participant.ts`).

Tasks 1–5 below are safe to build regardless: they are pure logic, unit-tested, and useful even if the participant approach is abandoned. **Task 6 must not start until V3 has reported.** If V3 fails, the surface changes but Tasks 1–5 survive — that is why they come first.

## Global Constraints

Copied verbatim from `CLAUDE.md` and the design spec. Every task's requirements implicitly include these.

- Never call the Anthropic API directly. If the Claude Code CLI can do it, prompt the CLI.
- Dependency direction is `shared ← core ← extension`, `shared ← context`, `shared ← ui`. Never upward, never circular. **`core` must not learn about `context`** — Milestone 2 Task 7 established that the two are siblings wired together in the composition root.
- `packages/shared`, `core` and `context` must never import `vscode`.
- No `any`. No magic strings. No hardcoded values — every tunable gets a named default in one place.
- Anything that subscribes, spawns or allocates returns `IDisposable` and is owned by a `DisposableStore`.
- No bare `new Date()` — inject `Clock`.
- `exactOptionalPropertyTypes` is on: omit optional keys, never set them to `undefined`.
- **Nothing in this milestone may write a file.** `MODE_BY_TASK_KIND` keeps every task kind on a read-only engine mode. Writing turns on in Milestone 4, and only because this milestone builds the checkpoint and the picker first.
- Every task ends with `pnpm verify` green and a commit that also ticks its box in `PROGRESS.md`.

## File Structure

| File                                                | Responsibility                                         |
| --------------------------------------------------- | ------------------------------------------------------ |
| `packages/context/src/types.ts`                     | Gains the `reference` kind                             |
| `packages/context/src/ranker.ts`                    | Gains its weight — the highest one                     |
| `packages/extension/src/chat/reference-mapper.ts`   | Narrowed reference → `ContextItem` (pure, unit-tested) |
| `packages/extension/src/chat/reference-source.ts`   | `IContextSource` wrapping one turn's references        |
| `packages/shared/src/protocol/chat-commands.ts`     | The slash command catalogue both sides import          |
| `packages/extension/src/runtime/permission-mode.ts` | Which modes persist, which are session-only (pure)     |
| `packages/extension/src/runtime/checkpoint.ts`      | `git stash create` over `IProcessRunner`               |
| `packages/extension/src/chat/participant.ts`        | The adapter. Replaces `probe-participant.ts`           |
| `packages/extension/src/runtime/mode-status-bar.ts` | Status bar item; the visible half of the picker        |

---

## Task 1: A context kind for what the user picked

Ranking currently has no way to express "the user chose this". All six kinds are things the machine noticed. @-mention needs a kind that outranks every one of them, because a file someone explicitly attached is not a guess.

**Files:**

- Modify: `packages/context/src/types.ts`, `packages/context/src/ranker.ts`
- Modify: `packages/context/src/ranker.test.ts`, `packages/context/src/render.ts`

**Interfaces:**

- Produces: `'reference'` added to `CONTEXT_KINDS`; `DEFAULT_KIND_WEIGHTS.reference`

- [ ] **Step 1: Write the failing test**

Append to `packages/context/src/ranker.test.ts`:

```ts
describe('user-chosen references', () => {
  it('outranks every kind the machine noticed, even at lower confidence', () => {
    const ranked = rankContextItems([item('sel', 'selection', 1), item('ref', 'reference', 0.8)]);

    expect(ranked[0]?.item.id).toBe('ref');
  });

  it('has the highest default weight of any kind', () => {
    const weights = Object.values(DEFAULT_KIND_WEIGHTS);

    expect(DEFAULT_KIND_WEIGHTS.reference).toBe(Math.max(...weights));
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run packages/context/src/ranker.test.ts
```

Expected: a TypeScript error that `'reference'` is not a `ContextKind`. That failure is the point — the kind union is exhaustive, so adding a member breaks every table that must now cover it.

- [ ] **Step 3: Add the kind**

In `packages/context/src/types.ts`, add `'reference'` as the **first** entry of `CONTEXT_KINDS`:

```ts
export const CONTEXT_KINDS = [
  // What the user explicitly attached. Ranked above everything the machine
  // merely noticed — an @-mention is a statement of intent, not a guess.
  'reference',
  'selection',
  'active-file',
  'diagnostics',
  'open-editor',
  'git-diff',
  'memory',
] as const;
```

- [ ] **Step 4: Give it a weight and a heading**

In `packages/context/src/ranker.ts`, add to `DEFAULT_KIND_WEIGHTS`:

```ts
  reference: 2.0,
```

`2.0` — double the next-highest weight. That buys a guarantee that can be stated and tested: a reference keeps priority over a full-confidence selection unless its own confidence falls below half. (An earlier draft said `1.2`, claiming it beat a selection at 0.8 confidence. It does not: `0.8 x 1.2 = 0.96 < 1.0`. The test caught it.)

In `packages/context/src/render.ts`, add to `KIND_HEADINGS` and to `FENCED_KINDS`:

```ts
  reference: 'Attached by the user',
```

```ts
const FENCED_KINDS: ReadonlySet<ContextKind> = new Set<ContextKind>([
  'reference',
  'selection',
  'active-file',
  'git-diff',
  'open-editor',
]);
```

- [ ] **Step 5: Run the tests and the gate**

```bash
npx vitest run packages/context
pnpm verify
```

Expected: 2 new tests pass, nothing else breaks. If `render.ts` or `ranker.ts` fails to compile, a table was missed — fix it rather than casting.

- [ ] **Step 6: Commit**

```bash
git add packages/context docs/superpowers/PROGRESS.md
git commit -m "feat(context): a kind for context the user chose"
```

---

## Task 2: Reference mapper

**Files:**

- Create: `packages/extension/src/chat/reference-mapper.ts`, `reference-mapper.test.ts`

**Design note:** `ChatPromptReference.value` is typed `unknown` because it may be a `Uri`, a `Location`, a string, or an extension's own object. The narrowing happens in the adapter (Task 6); this module takes an already-narrowed shape so it can be tested without VS Code, exactly like `EditorFacade` in Milestone 2.

**Interfaces:**

- Produces:
  - `type NarrowedReference = { kind: 'file'; id: string; path: string; text: string } | { kind: 'range'; id: string; path: string; startLine: number; endLine: number; text: string } | { kind: 'unsupported'; id: string; description: string }`
  - `function mapReference(reference: NarrowedReference): ContextItem | undefined`

- [ ] **Step 1: Write the failing test**

`packages/extension/src/chat/reference-mapper.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

import { mapReference } from './reference-mapper.js';

describe('mapReference', () => {
  it('maps an attached file to a reference item at full confidence', () => {
    const item = mapReference({
      kind: 'file',
      id: 'vscode.file',
      path: 'src/a.ts',
      text: 'const a = 1;',
    });

    expect(item).toMatchObject({
      kind: 'reference',
      label: 'src/a.ts',
      content: 'const a = 1;',
      path: 'src/a.ts',
      baseScore: 1,
    });
  });

  it('labels a range reference with its line numbers, one-based', () => {
    const item = mapReference({
      kind: 'range',
      id: 'vscode.selection',
      path: 'src/a.ts',
      startLine: 4,
      endLine: 9,
      text: 'body',
    });

    expect(item?.label).toBe('src/a.ts:5-10');
  });

  it('drops an unsupported reference rather than sending its shape to the model', () => {
    expect(
      mapReference({ kind: 'unsupported', id: 'some.ext', description: 'opaque' }),
    ).toBeUndefined();
  });

  it('drops an empty file rather than spending budget on nothing', () => {
    expect(mapReference({ kind: 'file', id: 'x', path: 'src/empty.ts', text: '' })).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run packages/extension/src/chat
```

Expected: `Failed to resolve import "./reference-mapper.js"`.

- [ ] **Step 3: Implement**

`packages/extension/src/chat/reference-mapper.ts`:

```ts
import { createContextItem, type ContextItem } from '@claude-studio/context';

/**
 * A `ChatPromptReference` after the vscode-facing adapter has narrowed it.
 *
 * The API types `value` as `unknown` — it may be a Uri, a Location, a string,
 * or another extension's object. Narrowing happens at the seam so this module
 * stays testable without a VS Code instance.
 */
export type NarrowedReference =
  | { readonly kind: 'file'; readonly id: string; readonly path: string; readonly text: string }
  | {
      readonly kind: 'range';
      readonly id: string;
      readonly path: string;
      readonly startLine: number;
      readonly endLine: number;
      readonly text: string;
    }
  | { readonly kind: 'unsupported'; readonly id: string; readonly description: string };

/**
 * Returns `undefined` for anything that would waste budget: a reference shape
 * we cannot read, or an empty file. Dropping is right — an unsupported
 * reference rendered as its own JSON teaches the model nothing about the code.
 */
export function mapReference(reference: NarrowedReference): ContextItem | undefined {
  if (reference.kind === 'unsupported' || reference.text.trim() === '') {
    return undefined;
  }

  const label =
    reference.kind === 'range'
      ? `${reference.path}:${String(reference.startLine + 1)}-${String(reference.endLine + 1)}`
      : reference.path;

  return createContextItem({
    id: `reference:${reference.id}:${label}`,
    kind: 'reference',
    label,
    content: reference.text,
    path: reference.path,
    // The user picked it. There is nothing to be unsure about.
    baseScore: 1,
  });
}
```

- [ ] **Step 4: Run the tests and commit**

```bash
npx vitest run packages/extension/src/chat
pnpm verify
git add packages/extension docs/superpowers/PROGRESS.md
git commit -m "feat(extension): map chat prompt references onto context items"
```

---

## Task 3: Reference source

**Files:**

- Create: `packages/extension/src/chat/reference-source.ts`, `reference-source.test.ts`

**Interfaces:**

- Produces: `class ReferenceSource implements IContextSource` — constructor `(references: readonly NarrowedReference[])`

**Design note:** one instance per turn, not a long-lived service. References belong to a single request, and a source that remembered the last turn's attachments would silently leak them into the next one.

- [ ] **Step 1: Write the failing test**

`packages/extension/src/chat/reference-source.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

import { ReferenceSource } from './reference-source.js';

const signal = new AbortController().signal;

describe('ReferenceSource', () => {
  it('yields one item per readable reference', async () => {
    const source = new ReferenceSource([
      { kind: 'file', id: 'a', path: 'src/a.ts', text: 'A' },
      { kind: 'file', id: 'b', path: 'src/b.ts', text: 'B' },
    ]);

    expect(await source.collect(signal)).toHaveLength(2);
  });

  it('silently skips references it cannot read', async () => {
    const source = new ReferenceSource([
      { kind: 'file', id: 'a', path: 'src/a.ts', text: 'A' },
      { kind: 'unsupported', id: 'b', description: 'opaque' },
    ]);

    const items = await source.collect(signal);

    expect(items).toHaveLength(1);
    expect(items[0]?.path).toBe('src/a.ts');
  });

  it('produces nothing when the user attached nothing', async () => {
    expect(await new ReferenceSource([]).collect(signal)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

- [ ] **Step 3: Implement**

`packages/extension/src/chat/reference-source.ts`:

```ts
import { type ContextItem, type IContextSource } from '@claude-studio/context';

import { mapReference, type NarrowedReference } from './reference-mapper.js';

/**
 * The user's @-mentions, as a context source.
 *
 * Constructed per turn: references belong to one request, and a source that
 * remembered the previous turn's attachments would leak them into the next.
 */
export class ReferenceSource implements IContextSource {
  readonly kind = 'reference' as const;

  constructor(private readonly references: readonly NarrowedReference[]) {}

  // Takes the signal to match IContextSource; the references are already in
  // memory by the time the handler runs, so there is nothing to abandon.
  collect(_signal: AbortSignal): Promise<ContextItem[]> {
    const items = this.references
      .map((reference) => mapReference(reference))
      .filter((item): item is ContextItem => item !== undefined);

    return Promise.resolve(items);
  }
}
```

- [ ] **Step 4: Run the tests and commit**

```bash
npx vitest run packages/extension/src/chat
pnpm verify
git add packages/extension docs/superpowers/PROGRESS.md
git commit -m "feat(extension): per-turn context source for @-mentioned references"
```

---

## Task 4: Slash command catalogue

**Files:**

- Create: `packages/shared/src/protocol/chat-commands.ts`
- Modify: `packages/shared/src/index.ts`, `packages/extension/package.json`
- Modify: `packages/core/src/commands/definitions.test.ts`

**Design note:** the manifest and the code are two copies of the same information. `definitions.test.ts` already reads `packages/extension/package.json` and asserts the contributed command ids match the catalogue; extend that same test rather than inventing a second mechanism.

**Interfaces:**

- Produces: `CHAT_COMMANDS: readonly { name: string; description: string; mode: EngineModeName }[]`, where `EngineModeName` is the string union `'plan' | 'execute' | 'edit' | 'review'` already exported from `core`. Declared in `shared` so both the manifest test and the participant can read it without either depending on the other.

- [ ] **Step 1: Write the catalogue**

`packages/shared/src/protocol/chat-commands.ts`:

```ts
/**
 * Slash commands Claude Studio contributes to its chat participant.
 *
 * These are the Studio verbs. Anything else beginning with `/` is forwarded to
 * the CLI unchanged — spike V2 confirmed the CLI expands its own commands from
 * a stream-json prompt, so there is nothing to reimplement.
 *
 * The manifest is a second copy of this list; `definitions.test.ts` is what
 * stops the two drifting.
 */

export interface ChatCommandDefinition {
  readonly name: string;
  readonly description: string;
  /** The engine mode this command runs under. All read-only in Milestone 3. */
  readonly mode: 'plan' | 'review';
}

export const CHAT_COMMANDS: readonly ChatCommandDefinition[] = [
  { name: 'plan', description: 'Investigate and propose an ordered plan', mode: 'plan' },
  { name: 'review', description: 'Read and critique the code', mode: 'review' },
  { name: 'explain', description: 'Explain the attached code', mode: 'plan' },
] as const;
```

Only read-only modes appear here. `/edit` arrives in Milestone 4 with the mechanism that makes it safe; adding it now would put a write verb in the picker with nothing behind it.

Export it from `packages/shared/src/index.ts` alongside the other protocol modules.

- [ ] **Step 2: Write the failing manifest test**

Append to `packages/core/src/commands/definitions.test.ts`, mirroring the existing command-id assertions:

```ts
describe('chat participant manifest', () => {
  it('contributes exactly the commands in the catalogue', () => {
    const manifest = readManifest();
    const contributed = (manifest.contributes?.chatParticipants ?? [])
      .flatMap((participant) => participant.commands ?? [])
      .map((command) => command.name)
      .sort();

    expect(contributed).toEqual(CHAT_COMMANDS.map((command) => command.name).sort());
  });

  it('gives every contributed command the catalogue description', () => {
    const manifest = readManifest();
    const contributed = new Map(
      (manifest.contributes?.chatParticipants ?? [])
        .flatMap((participant) => participant.commands ?? [])
        .map((command) => [command.name, command.description]),
    );

    for (const command of CHAT_COMMANDS) {
      expect(contributed.get(command.name)).toBe(command.description);
    }
  });
});
```

Extend the `readManifest` return type at the top of the file with:

```ts
    readonly chatParticipants?: readonly {
      readonly id: string;
      readonly commands?: readonly { readonly name: string; readonly description: string }[];
    }[];
```

- [ ] **Step 3: Run it and watch it fail**

```bash
npx vitest run packages/core/src/commands/definitions.test.ts
```

Expected: FAIL — the manifest still carries the V3 probe's `ping` command.

- [ ] **Step 4: Replace the probe contribution with the real one**

In `packages/extension/package.json`, replace the whole `//chatParticipants` comment and `chatParticipants` array from spike V3 with:

```json
    "chatParticipants": [
      {
        "id": "claudeStudio.chat",
        "name": "claude",
        "fullName": "Claude Studio",
        "description": "Ask Claude about this workspace",
        "isSticky": true,
        "commands": [
          { "name": "plan", "description": "Investigate and propose an ordered plan" },
          { "name": "review", "description": "Read and critique the code" },
          { "name": "explain", "description": "Explain the attached code" }
        ]
      }
    ],
```

- [ ] **Step 5: Run the tests and commit**

```bash
pnpm verify
git add packages/shared packages/core packages/extension docs/superpowers/PROGRESS.md
git commit -m "feat(shared): slash command catalogue, pinned to the manifest by test"
```

---

## Task 5: Permission mode policy and the git checkpoint

Two pieces, one task: the policy is meaningless without the restore point it demands, and the restore point has no caller without the policy.

**Files:**

- Create: `packages/extension/src/runtime/permission-mode.ts`, `permission-mode.test.ts`
- Create: `packages/extension/src/runtime/checkpoint.ts`, `checkpoint.test.ts`

**Interfaces:**

- Produces:
  - `const PERSISTABLE_MODES: ReadonlySet<CliPermissionMode>` — `plan`, `manual`, `acceptEdits`
  - `const REQUIRES_CHECKPOINT: ReadonlySet<CliPermissionMode>` — `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`
  - `function canEnableMode(mode, options: { hasRestorePoint: boolean }): { allowed: boolean; reason?: string }`
  - `function createCheckpoint(runner: IProcessRunner, cwd: string): Promise<string | undefined>`

- [ ] **Step 1: Write the failing policy test**

`packages/extension/src/runtime/permission-mode.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

import { canEnableMode, PERSISTABLE_MODES, REQUIRES_CHECKPOINT } from './permission-mode.js';

describe('canEnableMode', () => {
  it('allows read-only modes with no restore point', () => {
    expect(canEnableMode('plan', { hasRestorePoint: false }).allowed).toBe(true);
  });

  it('allows manual with no restore point, because every edit is reviewed', () => {
    expect(canEnableMode('manual', { hasRestorePoint: false }).allowed).toBe(true);
  });

  it('refuses an unreviewed-write mode with no restore point, and says why', () => {
    const verdict = canEnableMode('acceptEdits', { hasRestorePoint: false });

    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toContain('restore point');
  });

  it('allows an unreviewed-write mode once a restore point exists', () => {
    expect(canEnableMode('acceptEdits', { hasRestorePoint: true }).allowed).toBe(true);
  });

  it('never lets bypassPermissions persist as a workspace default', () => {
    expect(PERSISTABLE_MODES.has('bypassPermissions')).toBe(false);
  });

  it('requires a checkpoint for every mode that writes without review', () => {
    for (const mode of ['acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'] as const) {
      expect(REQUIRES_CHECKPOINT.has(mode)).toBe(true);
    }
    expect(REQUIRES_CHECKPOINT.has('manual')).toBe(false);
    expect(REQUIRES_CHECKPOINT.has('plan')).toBe(false);
  });
});
```

- [ ] **Step 2: Implement the policy**

`packages/extension/src/runtime/permission-mode.ts`:

```ts
import { type CliPermissionMode } from '@claude-studio/core';

/**
 * Which permission modes may be remembered as a workspace default.
 *
 * The three strong modes are session-only on purpose: you can select any of
 * them, but nothing dangerous survives closing the window silently.
 */
export const PERSISTABLE_MODES: ReadonlySet<CliPermissionMode> = new Set<CliPermissionMode>([
  'plan',
  'manual',
  'acceptEdits',
]);

/**
 * Modes whose edits land without the user seeing them first.
 *
 * `manual` is deliberately absent. Spike V4 established that it blocks the
 * write and asks; every edit under it is reviewed one at a time, which
 * satisfies the rule without a net. Requiring git for `manual` would break
 * Cmd+K in any directory that is not a repository.
 */
export const REQUIRES_CHECKPOINT: ReadonlySet<CliPermissionMode> = new Set<CliPermissionMode>([
  'acceptEdits',
  'auto',
  'dontAsk',
  'bypassPermissions',
]);

export interface ModeVerdict {
  readonly allowed: boolean;
  readonly reason?: string;
}

export function canEnableMode(
  mode: CliPermissionMode,
  options: { readonly hasRestorePoint: boolean },
): ModeVerdict {
  if (!REQUIRES_CHECKPOINT.has(mode) || options.hasRestorePoint) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: `'${mode}' applies edits without review, and this workspace has no restore point. Initialise a git repository with at least one commit first.`,
  };
}
```

- [ ] **Step 3: Write the failing checkpoint test**

`packages/extension/src/runtime/checkpoint.test.ts`:

```ts
import { FakeProcessRunner } from '@claude-studio/core';
import { describe, expect, it } from 'vitest';

import { createCheckpoint } from './checkpoint.js';

describe('createCheckpoint', () => {
  it('creates a commit object without touching the working tree', async () => {
    const runner = new FakeProcessRunner();

    const created = createCheckpoint(runner, '/repo');
    runner.lastHandle.emitStdout('9f2c1ab0000000000000000000000000000000aa\n');
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await created).toBe('9f2c1ab0000000000000000000000000000000aa');
    expect(runner.lastHandle.spec.args).toEqual(['stash', 'create']);
    expect(runner.lastHandle.spec.cwd).toBe('/repo');
  });

  it('returns undefined outside a git repository', async () => {
    const runner = new FakeProcessRunner();

    const created = createCheckpoint(runner, '/tmp');
    runner.lastHandle.emitStderr('fatal: not a git repository');
    runner.lastHandle.emitExit({ code: 128, signal: null });

    expect(await created).toBeUndefined();
  });

  it('returns undefined when the tree is clean, because there is nothing to restore', async () => {
    const runner = new FakeProcessRunner();

    const created = createCheckpoint(runner, '/repo');
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await created).toBeUndefined();
  });
});
```

- [ ] **Step 4: Implement the checkpoint**

`packages/extension/src/runtime/checkpoint.ts`:

```ts
import { type IProcessRunner } from '@claude-studio/core';

/**
 * A restore point taken before a run that may write unreviewed.
 *
 * `git stash create` builds a commit object and prints its sha without
 * touching the working tree or pushing onto the stash stack. That matters: a
 * safety net the user can feel is not a safety net, and `git stash push` would
 * yank their changes out from under them.
 *
 * Returns `undefined` when there is nothing to restore — a clean tree, or not a
 * repository at all. The caller turns that into a refusal, never a crash.
 */
export async function createCheckpoint(
  runner: IProcessRunner,
  cwd: string,
): Promise<string | undefined> {
  const handle = runner.spawn({ executable: 'git', args: ['stash', 'create'], cwd });

  let stdout = '';
  const subscription = handle.onStdout((chunk) => {
    stdout += chunk;
  });

  try {
    const exit = await handle.exited;
    const sha = stdout.trim();
    return exit.code === 0 && sha !== '' ? sha : undefined;
  } finally {
    subscription.dispose();
    handle.dispose();
  }
}
```

- [ ] **Step 5: Run the tests and commit**

```bash
npx vitest run packages/extension/src/runtime
pnpm verify
git add packages/extension docs/superpowers/PROGRESS.md
git commit -m "feat(extension): permission mode policy and git restore points"
```

---

## Task 6: The participant and the status bar

**DO NOT START until spike V3 has reported.** Everything above is verified by unit tests; this task is verified by a human at <kbd>F5</kbd>, and building it before V3 means building on the one assumption the design has not tested.

**Files:**

- Create: `packages/extension/src/chat/participant.ts`
- Create: `packages/extension/src/runtime/mode-status-bar.ts`
- Delete: `packages/extension/src/chat/probe-participant.ts`
- Modify: `packages/extension/src/composition-root.ts`

**Interfaces:**

- Consumes: `ContextEngine` (Milestone 2), `ReferenceSource`, `CHAT_COMMANDS`, `canEnableMode`, `createCheckpoint`
- Produces: `registerChatParticipant(deps): vscode.Disposable`, `registerModeStatusBar(deps): vscode.Disposable`

- [ ] **Step 1: Narrow references at the seam**

The adapter converts `readonly ChatPromptReference[]` into `NarrowedReference[]`, which is the only place `vscode.Uri` and `vscode.Location` are inspected:

```ts
async function narrow(reference: vscode.ChatPromptReference): Promise<NarrowedReference> {
  const value: unknown = reference.value;

  if (value instanceof vscode.Uri) {
    const document = await vscode.workspace.openTextDocument(value);
    return {
      kind: 'file',
      id: reference.id,
      path: vscode.workspace.asRelativePath(value, false),
      text: document.getText(),
    };
  }

  if (value instanceof vscode.Location) {
    const document = await vscode.workspace.openTextDocument(value.uri);
    return {
      kind: 'range',
      id: reference.id,
      path: vscode.workspace.asRelativePath(value.uri, false),
      startLine: value.range.start.line,
      endLine: value.range.end.line,
      text: document.getText(value.range),
    };
  }

  return { kind: 'unsupported', id: reference.id, description: typeof value };
}
```

- [ ] **Step 2: Build the handler**

The handler resolves the mode from `request.command` via `CHAT_COMMANDS`, builds a per-turn `ContextEngine` that includes a `ReferenceSource`, streams the engine's output into `stream.markdown`, and forwards an unrecognised `/command` verbatim as prompt text — V2 established the CLI expands its own.

Every subscription it opens goes into a `DisposableStore` disposed when the turn ends.

- [ ] **Step 3: Build the status bar**

`vscode.window.createStatusBarItem` showing `Claude: <mode>`, with a `QuickPick` of all six `CLI_PERMISSION_MODES` on click. Selecting a mode runs `canEnableMode` first, taking a checkpoint via `createCheckpoint` when `REQUIRES_CHECKPOINT` demands one, and refuses with the verdict's `reason` when there is no restore point. Only `PERSISTABLE_MODES` are written to workspace state.

Labels come from the V4 findings table. Do not describe a difference between `auto` and `acceptEdits`: the spike could not demonstrate one.

- [ ] **Step 4: Swap the probe for the real participant**

```bash
git rm packages/extension/src/chat/probe-participant.ts
grep -rn "probe-participant\|claudeStudio.probe" packages/ && echo "STILL REFERENCED — fix before continuing"
```

- [ ] **Step 5: Verify in a real window**

Press <kbd>F5</kbd>. In the Extension Development Host:

1. `@claude ask something` — a reply streams in.
2. Attach a file, ask about it — the output channel shows the reference reaching the context engine, and the reply demonstrates the file was read.
3. `@claude /review` — runs in review mode.
4. `@claude /init` — forwarded to the CLI, which expands its own command.
5. Click the status bar item, pick `acceptEdits` in a non-git directory — refused, with the reason shown.

- [ ] **Step 6: Commit and close the milestone**

```bash
pnpm verify
git add -A
git commit -m "feat(extension): chat participant, @-mention context and the mode picker"
git push
```

---

## Milestone 3 gate

- [ ] Spike V3 reported before Task 6 began
- [ ] `pnpm verify` green, output actually read
- [ ] Exercised in a real VS Code window: all five checks in Task 6 Step 5
- [ ] The V3 probe participant is gone; nothing references it
- [ ] `MODE_BY_TASK_KIND` still maps every kind to a read-only mode — **this milestone must not have enabled writing**
- [ ] `ARCHITECTURE.md` updated: the chat surface, the reference source, the mode picker
- [ ] `PROGRESS.md` Milestone 3 fully ticked, current position moved to Milestone 4
- [ ] Pushed to `origin/main`
- [ ] Write the Milestone 4 plan at `docs/superpowers/plans/<date>-milestone-4-writes.md`

**Do not start Milestone 4 before every box above is ticked.** Milestone 4 turns writing on, and the checkpoint and picker built here are what make that safe.
