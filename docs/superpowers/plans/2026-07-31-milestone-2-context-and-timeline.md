# Milestone 2 — Context Engine and Streaming

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Claude Studio send _small, ranked_ context instead of nothing, show every step the agent takes in real time, and stream text token by token.

**Architecture:** A new host-agnostic `packages/context` owns the pure parts — the `IContextSource` interface, ranking, budget enforcement and rendering — while the collectors that need `vscode` live in `packages/extension`. A new `packages/timeline` owns event storage and querying; the sidebar renders it. Token-level streaming comes from the CLI's `--include-partial-messages`, mapped into a new `text_delta` engine event so the existing normalised event union stays the UI's only vocabulary.

**Tech Stack:** TypeScript 5.7 (strict), pnpm workspaces, Vitest, React 18 + Vite, VS Code API, Claude Code CLI 2.1.x.

> **Detail level — read before executing.**
> Tasks 0–8 are written to the full standard: every step has the actual test
> code and the actual implementation. Execute them as written.
>
> Tasks 9–11 are **outlines**, not finished tasks. They name the files,
> interfaces and the exact behaviours to cover, but the test bodies are
> described rather than written. Before starting Task 9, expand it to the same
> standard as Task 1 — writing test code for a Timeline whose event shape may
> shift during Task 8 would mean rewriting it anyway. This is deliberate
> sequencing, not an oversight. Do not treat an outline as ready to hand to a
> subagent.

## Global Constraints

Copied from `CLAUDE.md` and the project spec. Every task's requirements implicitly include these.

- Never call the Anthropic API directly. If the Claude Code CLI can do it, prompt the CLI.
- Dependency direction is `shared ← core ← extension` and `shared ← ui`. Never upward, never circular.
- `packages/core` and `packages/context` must never import `vscode` — enforced by the `no-restricted-imports` ESLint rule. Add `packages/context` to that rule's `files` list in Task 1.
- `packages/ui` must never import `core` or `context` (both reach Node APIs). Shared vocabulary goes in `packages/shared`.
- No `any`. No magic strings. No hardcoded values — every tunable gets a named default in one place.
- Anything that subscribes, spawns or allocates returns `IDisposable` and is owned by a `DisposableStore`.
- No bare `new Date()` — inject `Clock`. Enforced by ESLint `no-restricted-syntax`.
- `exactOptionalPropertyTypes` is on: omit optional keys, never set them to `undefined`.
- Node ≥ 20.10, pnpm 9.15.4, VS Code ≥ 1.90.
- Every task ends with `pnpm verify` green and a commit. Read the output; a partial run is not evidence.
- Write-capable engine modes stay OFF for all of Milestone 2. `MODE_BY_TASK_KIND` keeps mapping every kind to a read-only mode until Milestone 3 ships Review.

---

## File Structure

**New package — `packages/context`** (host-agnostic, pure)

| File            | Responsibility                                                                         |
| --------------- | -------------------------------------------------------------------------------------- |
| `src/types.ts`  | `ContextKind`, `ContextItem`, `ContextRequest`, `ContextResult`, `estimateTokens`      |
| `src/source.ts` | `IContextSource` interface                                                             |
| `src/ranker.ts` | `rankContextItems` — pure, table-driven weights                                        |
| `src/budget.ts` | `applyBudget` — pure, greedy fit                                                       |
| `src/render.ts` | `renderContext` — ranked items → system-prompt appendix                                |
| `src/engine.ts` | `ContextEngine` — runs sources in parallel, isolates failures, ranks, budgets, renders |
| `src/index.ts`  | Public surface                                                                         |

**New package — `packages/timeline`** (host-agnostic)

| File           | Responsibility                                            |
| -------------- | --------------------------------------------------------- |
| `src/types.ts` | `TimelineEntry`, `TimelineFilter`                         |
| `src/store.ts` | `TimelineStore` — append, query, subscribe, retention cap |
| `src/index.ts` | Public surface                                            |

**Modified — `packages/shared`**

| File                            | Change                                                       |
| ------------------------------- | ------------------------------------------------------------ |
| `src/protocol/engine-events.ts` | Add `EngineTextDeltaEvent` to the `EngineEvent` union        |
| `src/protocol/messages.ts`      | Add `HostTimelineMessage`, `WebviewSetTimelineFilterMessage` |
| `src/protocol/context.ts`       | New — `ContextSummary` for the Workspace view                |

**Modified — `packages/core`**

| File                          | Change                                            |
| ----------------------------- | ------------------------------------------------- |
| `src/engine/cli-protocol.ts`  | Add `CliStreamEventLine` wire type                |
| `src/engine/stream-mapper.ts` | Map `stream_event` → `text_delta`                 |
| `src/engine/cli-args.ts`      | Emit `--include-partial-messages` when configured |
| `src/engine/engine-config.ts` | Add `includePartialMessages` with a default       |

**Modified/new — `packages/extension`**

| File                                         | Change                                        |
| -------------------------------------------- | --------------------------------------------- |
| `src/context/sources/active-file-source.ts`  | New                                           |
| `src/context/sources/selection-source.ts`    | New                                           |
| `src/context/sources/diagnostics-source.ts`  | New                                           |
| `src/context/sources/open-editors-source.ts` | New                                           |
| `src/context/sources/git-diff-source.ts`     | New — uses the existing `IProcessRunner`      |
| `src/context/editor-context.ts`              | **Deleted** in Task 7, replaced by the engine |
| `src/commands/register-commands.ts`          | Call `ContextEngine` instead of the M1 seed   |
| `src/composition-root.ts`                    | Register context + timeline services          |

**Modified — `packages/ui`**

| File                               | Change                                                 |
| ---------------------------------- | ------------------------------------------------------ |
| `src/components/timeline-view.tsx` | New — virtualised timeline                             |
| `src/components/markdown.tsx`      | New — safe markdown renderer                           |
| `src/state/store.ts`               | Handle `text_delta`, timeline entries, context summary |

---

## Task 0: Prove the extension actually runs

Milestone 1 was never executed inside VS Code. Everything below assumes it works. Find out first — a broken activation invalidates every later task.

**Files:**

- Create: `docs/superpowers/m1-smoke-report.md`
- Modify: whatever Task 0 uncovers

**Interfaces:**

- Consumes: nothing
- Produces: a verified-working extension host for Tasks 1–11

- [ ] **Step 1: Build and launch**

```bash
pnpm install && pnpm build
```

Open the repo in VS Code, press <kbd>F5</kbd>, choose **Run Claude Studio**.

- [ ] **Step 2: Walk the checklist in the Extension Development Host window**

Record PASS/FAIL for each in `docs/superpowers/m1-smoke-report.md`:

1. Claude Studio icon appears in the activity bar
2. Clicking it renders the sidebar (not a blank panel or a CSP error)
3. The status bar at the bottom of the sidebar shows the detected CLI version
4. Typing a question and pressing Enter streams a reply into Chat
5. The Tasks tab shows the task moving `queued → planning → running → completed`
6. Cancel during a run actually stops it and the task shows `cancelled`
7. Switching tabs with arrow keys works; focus rings are visible
8. `Claude: Explain` with a selection produces a reply that references the selection
9. Toggling VS Code between light and dark theme restyles the sidebar
10. **Open the webview devtools** (`Developer: Open Webview Developer Tools`) and confirm the console is free of CSP violations and React warnings

- [ ] **Step 3: Fix every FAIL before continuing**

Likely suspects, in order of probability:

- `dist/webview/assets/index.js` not found → check `packages/ui/vite.config.ts` `outDir` and the `localResourceRoots` in `sidebar-view-provider.ts`
- Webview blank with a CSP error → the nonce in `webview-html.ts` is not reaching the `<script>` tag
- Nothing streams → run `claude --version` in the same terminal VS Code inherits; check the Claude Studio output channel

Each fix gets a regression test where one is possible.

- [ ] **Step 4: Verify and commit**

```bash
pnpm verify
git add -A
git commit -m "fix: make the extension actually run in a VS Code window

Milestone 1 shipped typechecked and unit-tested but never launched. This
records the first real smoke run and fixes what it turned up."
```

- [ ] **Step 5: Tick Task 0 in `docs/superpowers/PROGRESS.md` and push**

---

## Task 1: Context package foundation

**Files:**

- Create: `packages/context/package.json`, `packages/context/tsconfig.json`
- Create: `packages/context/src/types.ts`, `src/source.ts`, `src/index.ts`
- Create: `packages/context/src/types.test.ts`
- Modify: `tsconfig.json` (add reference), `tsconfig.test.json` (add include), `eslint.config.mjs` (add to the `vscode` import ban)

**Interfaces:**

- Consumes: `@claude-studio/shared`
- Produces:
  - `type ContextKind = 'selection' | 'active-file' | 'diagnostics' | 'open-editor' | 'git-diff' | 'memory'`
  - `interface ContextItem { id: string; kind: ContextKind; label: string; content: string; path?: string; baseScore: number; tokenEstimate: number }`
  - `interface IContextSource { readonly kind: ContextKind; collect(signal: AbortSignal): Promise<ContextItem[]> }`
  - `function estimateTokens(text: string): number`
  - `function createContextItem(input: Omit<ContextItem, 'tokenEstimate'>): ContextItem`

- [ ] **Step 1: Write the failing test**

`packages/context/src/types.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

import { createContextItem, estimateTokens } from './types.js';

describe('estimateTokens', () => {
  it('approximates four characters per token', () => {
    expect(estimateTokens('12345678')).toBe(2);
  });

  it('rounds up so a short string never costs zero budget', () => {
    expect(estimateTokens('a')).toBe(1);
  });

  it('returns zero for empty text', () => {
    expect(estimateTokens('')).toBe(0);
  });
});

describe('createContextItem', () => {
  it('derives the token estimate from the content', () => {
    const item = createContextItem({
      id: 'sel-1',
      kind: 'selection',
      label: 'src/a.ts:1-4',
      content: '12345678',
      baseScore: 1,
    });

    expect(item.tokenEstimate).toBe(2);
  });

  it('omits path entirely when not supplied, rather than setting undefined', () => {
    const item = createContextItem({
      id: 'x',
      kind: 'memory',
      label: 'm',
      content: '',
      baseScore: 1,
    });

    expect(item).not.toHaveProperty('path');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run packages/context
```

Expected: `Failed to resolve import "./types.js"`.

- [ ] **Step 3: Create the package**

`packages/context/package.json` — copy `packages/core/package.json` and change `name` to `@claude-studio/context`, `description` to `Context collection, ranking and budgeting.`, and keep only `@claude-studio/shared` as a dependency.

`packages/context/tsconfig.json` — copy `packages/core/tsconfig.json` verbatim; the `references` to `../shared` is already correct.

- [ ] **Step 4: Write `src/types.ts`**

```ts
/**
 * Context vocabulary.
 *
 * "Context càng nhỏ càng tốt" — every item carries a token estimate so the
 * budget stage can make an informed choice instead of sending everything.
 */

export const CONTEXT_KINDS = [
  'selection',
  'active-file',
  'diagnostics',
  'open-editor',
  'git-diff',
  'memory',
] as const;

export type ContextKind = (typeof CONTEXT_KINDS)[number];

export interface ContextItem {
  readonly id: string;
  readonly kind: ContextKind;
  /** Short human label, shown in the Workspace view. */
  readonly label: string;
  readonly content: string;
  readonly path?: string;
  /** The source's own confidence, 0..1. Ranking multiplies this by a kind weight. */
  readonly baseScore: number;
  readonly tokenEstimate: number;
}

/**
 * Characters per token. A heuristic, not a tokeniser: it is within ~15% for
 * source code, costs nothing, and adds no dependency. The budget carries
 * headroom (see DEFAULT_CONTEXT_BUDGET) to absorb the error.
 */
const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function createContextItem(input: Omit<ContextItem, 'tokenEstimate'>): ContextItem {
  return { ...input, tokenEstimate: estimateTokens(input.content) };
}
```

- [ ] **Step 5: Write `src/source.ts`**

```ts
import { type ContextItem, type ContextKind } from './types.js';

/**
 * A context collector.
 *
 * Implementations live wherever their data does — the VS Code-backed ones in
 * `packages/extension`. `collect` must honour `signal`: the engine gives every
 * source a deadline so one slow collector cannot stall a prompt.
 */
export interface IContextSource {
  readonly kind: ContextKind;
  collect(signal: AbortSignal): Promise<ContextItem[]>;
}
```

`src/index.ts`:

```ts
export * from './source.js';
export * from './types.js';
```

- [ ] **Step 6: Register the package with the toolchain**

In root `tsconfig.json`, add `{ "path": "./packages/context" }` to `references`.

In `tsconfig.test.json`, add `"packages/context/src/**/*.ts"` to `include`.

In `eslint.config.mjs`, change the `vscode` ban to cover the new package:

```js
files: ['packages/shared/**/*.ts', 'packages/core/**/*.ts', 'packages/context/**/*.ts'],
```

- [ ] **Step 7: Run the tests and the full gate**

```bash
pnpm install          # links the new workspace package
npx vitest run packages/context
pnpm verify
```

Expected: 5 new tests pass, `pnpm verify` green.

- [ ] **Step 8: Commit**

```bash
git add packages/context tsconfig.json tsconfig.test.json eslint.config.mjs pnpm-lock.yaml
git commit -m "feat(context): context item vocabulary and source interface"
```

- [ ] **Step 9: Tick Task 1 in PROGRESS.md, commit, push**

---

## Task 2: Ranking

**Files:**

- Create: `packages/context/src/ranker.ts`, `packages/context/src/ranker.test.ts`
- Modify: `packages/context/src/index.ts`

**Interfaces:**

- Consumes: `ContextItem`, `ContextKind` from Task 1
- Produces:
  - `interface RankedItem { readonly item: ContextItem; readonly score: number }`
  - `const DEFAULT_KIND_WEIGHTS: Readonly<Record<ContextKind, number>>`
  - `function rankContextItems(items: readonly ContextItem[], weights?: Readonly<Record<ContextKind, number>>): RankedItem[]`

- [ ] **Step 1: Write the failing test**

`packages/context/src/ranker.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

import { DEFAULT_KIND_WEIGHTS, rankContextItems } from './ranker.js';
import { createContextItem, type ContextItem } from './types.js';

function item(id: string, kind: ContextItem['kind'], baseScore: number): ContextItem {
  return createContextItem({ id, kind, label: id, content: 'x'.repeat(40), baseScore });
}

describe('rankContextItems', () => {
  it('ranks the selection above the file it came from', () => {
    const ranked = rankContextItems([item('file', 'active-file', 1), item('sel', 'selection', 1)]);

    expect(ranked.map((entry) => entry.item.id)).toEqual(['sel', 'file']);
  });

  it('multiplies the source confidence by the kind weight', () => {
    const [top] = rankContextItems([item('sel', 'selection', 0.5)]);

    expect(top?.score).toBeCloseTo(0.5 * DEFAULT_KIND_WEIGHTS.selection);
  });

  it('lets a confident low-priority item outrank an unconfident high-priority one', () => {
    const ranked = rankContextItems([
      item('sel', 'selection', 0.1),
      item('diag', 'diagnostics', 1),
    ]);

    expect(ranked[0]?.item.id).toBe('diag');
  });

  it('is deterministic for equal scores, ordering by id', () => {
    const ranked = rankContextItems([item('b', 'selection', 1), item('a', 'selection', 1)]);

    expect(ranked.map((entry) => entry.item.id)).toEqual(['a', 'b']);
  });

  it('accepts custom weights so ranking is configurable, not hardcoded', () => {
    const ranked = rankContextItems([item('sel', 'selection', 1), item('git', 'git-diff', 1)], {
      ...DEFAULT_KIND_WEIGHTS,
      'git-diff': 10,
    });

    expect(ranked[0]?.item.id).toBe('git');
  });

  it('returns an empty array for no input', () => {
    expect(rankContextItems([])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run packages/context/src/ranker.test.ts
```

Expected: FAIL, cannot resolve `./ranker.js`.

- [ ] **Step 3: Implement `src/ranker.ts`**

```ts
/**
 * Context ranking.
 *
 * Weights are a data table rather than an `if` chain so they are testable and,
 * later, configurable per workspace. Ranking is pure: same input, same order,
 * every time — a prompt that silently reorders is impossible to debug.
 */

import { type ContextItem, type ContextKind } from './types.js';

export interface RankedItem {
  readonly item: ContextItem;
  readonly score: number;
}

/**
 * What the user is looking at beats what they have open. Diagnostics beat
 * background files because a visible error is almost always the reason for
 * the question.
 */
export const DEFAULT_KIND_WEIGHTS: Readonly<Record<ContextKind, number>> = {
  selection: 1.0,
  memory: 0.9,
  'active-file': 0.8,
  diagnostics: 0.7,
  'git-diff': 0.6,
  'open-editor': 0.4,
};

export function rankContextItems(
  items: readonly ContextItem[],
  weights: Readonly<Record<ContextKind, number>> = DEFAULT_KIND_WEIGHTS,
): RankedItem[] {
  return items
    .map((item) => ({ item, score: item.baseScore * weights[item.kind] }))
    .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
}
```

Add `export * from './ranker.js';` to `src/index.ts`.

- [ ] **Step 4: Run the tests**

```bash
npx vitest run packages/context/src/ranker.test.ts
```

Expected: 6 passed.

- [ ] **Step 5: Verify and commit**

```bash
pnpm verify
git add packages/context
git commit -m "feat(context): table-driven ranking"
```

- [ ] **Step 6: Tick Task 2 in PROGRESS.md, commit, push**

---

## Task 3: Budget and rendering

**Files:**

- Create: `packages/context/src/budget.ts`, `src/budget.test.ts`, `src/render.ts`, `src/render.test.ts`
- Modify: `packages/context/src/index.ts`

**Interfaces:**

- Consumes: `RankedItem` from Task 2
- Produces:
  - `const DEFAULT_CONTEXT_BUDGET: number` (value `8000`)
  - `interface BudgetResult { included: readonly RankedItem[]; dropped: readonly RankedItem[]; tokensUsed: number }`
  - `function applyBudget(ranked: readonly RankedItem[], maxTokens: number): BudgetResult`
  - `function renderContext(included: readonly RankedItem[]): string`

- [ ] **Step 1: Write the failing budget test**

`packages/context/src/budget.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

import { applyBudget } from './budget.js';
import { type RankedItem } from './ranker.js';
import { createContextItem } from './types.js';

function ranked(id: string, tokens: number, score: number): RankedItem {
  return {
    item: createContextItem({
      id,
      kind: 'open-editor',
      label: id,
      content: 'x'.repeat(tokens * 4),
      baseScore: 1,
    }),
    score,
  };
}

describe('applyBudget', () => {
  it('includes everything when it all fits', () => {
    const result = applyBudget([ranked('a', 10, 1), ranked('b', 10, 0.5)], 100);

    expect(result.included).toHaveLength(2);
    expect(result.dropped).toHaveLength(0);
    expect(result.tokensUsed).toBe(20);
  });

  it('drops the lowest-scoring items first', () => {
    const result = applyBudget([ranked('keep', 10, 1), ranked('drop', 10, 0.1)], 10);

    expect(result.included.map((entry) => entry.item.id)).toEqual(['keep']);
    expect(result.dropped.map((entry) => entry.item.id)).toEqual(['drop']);
  });

  it('keeps filling with smaller items after skipping one that does not fit', () => {
    const result = applyBudget([ranked('huge', 100, 1), ranked('small', 5, 0.9)], 10);

    expect(result.included.map((entry) => entry.item.id)).toEqual(['small']);
    expect(result.dropped.map((entry) => entry.item.id)).toEqual(['huge']);
  });

  it('drops everything when the budget is zero', () => {
    const result = applyBudget([ranked('a', 1, 1)], 0);

    expect(result.included).toHaveLength(0);
    expect(result.tokensUsed).toBe(0);
  });

  it('handles an empty input', () => {
    expect(applyBudget([], 100)).toEqual({ included: [], dropped: [], tokensUsed: 0 });
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run packages/context/src/budget.test.ts
```

- [ ] **Step 3: Implement `src/budget.ts`**

```ts
/**
 * Budget enforcement.
 *
 * Greedy by score, skipping items that do not fit rather than stopping — a
 * single huge file must not starve out five small, highly-relevant ones.
 */

import { type RankedItem } from './ranker.js';

/**
 * Default context allowance in tokens. Conservative on purpose: the CLI adds
 * its own system prompt, CLAUDE.md and tool definitions on top of whatever we
 * send, and the token estimate is a heuristic.
 */
export const DEFAULT_CONTEXT_BUDGET = 8000;

export interface BudgetResult {
  readonly included: readonly RankedItem[];
  readonly dropped: readonly RankedItem[];
  readonly tokensUsed: number;
}

export function applyBudget(ranked: readonly RankedItem[], maxTokens: number): BudgetResult {
  const included: RankedItem[] = [];
  const dropped: RankedItem[] = [];
  let tokensUsed = 0;

  for (const entry of ranked) {
    if (tokensUsed + entry.item.tokenEstimate <= maxTokens) {
      included.push(entry);
      tokensUsed += entry.item.tokenEstimate;
    } else {
      dropped.push(entry);
    }
  }

  return { included, dropped, tokensUsed };
}
```

- [ ] **Step 4: Write the failing render test**

`packages/context/src/render.test.ts`:

````ts
import { describe, expect, it } from 'vitest';

import { type RankedItem } from './ranker.js';
import { renderContext } from './render.js';
import { createContextItem, type ContextKind } from './types.js';

function ranked(kind: ContextKind, label: string, content: string): RankedItem {
  return { item: createContextItem({ id: label, kind, label, content, baseScore: 1 }), score: 1 };
}

describe('renderContext', () => {
  it('returns an empty string when nothing was included', () => {
    expect(renderContext([])).toBe('');
  });

  it('groups items under a heading per kind', () => {
    const output = renderContext([
      ranked('selection', 'a.ts:1-3', 'const a = 1;'),
      ranked('diagnostics', 'a.ts:2', 'error: unused'),
    ]);

    expect(output).toContain('## Workspace context');
    expect(output).toContain('### Selection');
    expect(output).toContain('### Diagnostics');
    expect(output).toContain('const a = 1;');
  });

  it('fences code-bearing kinds so the model does not read them as instructions', () => {
    expect(renderContext([ranked('selection', 'a.ts', 'const a = 1;')])).toContain('```');
  });

  it('preserves the ranked order it was given', () => {
    const output = renderContext([
      ranked('selection', 'first', 'AAA'),
      ranked('selection', 'second', 'BBB'),
    ]);

    expect(output.indexOf('AAA')).toBeLessThan(output.indexOf('BBB'));
  });
});
````

- [ ] **Step 5: Implement `src/render.ts`**

```ts
/**
 * Renders ranked context as a system-prompt appendix.
 *
 * Kept out of the user prompt so the two can be cached and budgeted
 * separately, and so context can never be mistaken for the user's request.
 */

import { type RankedItem } from './ranker.js';
import { type ContextKind } from './types.js';

const KIND_HEADINGS: Readonly<Record<ContextKind, string>> = {
  selection: 'Selection',
  'active-file': 'Active file',
  diagnostics: 'Diagnostics',
  'git-diff': 'Uncommitted changes',
  'open-editor': 'Other open editors',
  memory: 'Workspace conventions',
};

/** Kinds whose content is code and must be fenced. */
const FENCED_KINDS: ReadonlySet<ContextKind> = new Set<ContextKind>([
  'selection',
  'active-file',
  'git-diff',
  'open-editor',
]);

export function renderContext(included: readonly RankedItem[]): string {
  if (included.length === 0) {
    return '';
  }

  const sections: string[] = ['## Workspace context'];
  let currentKind: ContextKind | undefined;

  for (const { item } of included) {
    if (item.kind !== currentKind) {
      currentKind = item.kind;
      sections.push(`### ${KIND_HEADINGS[item.kind]}`);
    }
    sections.push(`**${item.label}**`);
    sections.push(FENCED_KINDS.has(item.kind) ? `\`\`\`\n${item.content}\n\`\`\`` : item.content);
  }

  return sections.join('\n\n');
}
```

Add both modules to `src/index.ts`.

- [ ] **Step 6: Run the tests**

```bash
npx vitest run packages/context
```

Expected: 9 new tests pass (5 budget, 4 render).

- [ ] **Step 7: Verify and commit**

```bash
pnpm verify
git add packages/context
git commit -m "feat(context): token budget enforcement and prompt rendering"
```

- [ ] **Step 8: Tick Task 3 in PROGRESS.md, commit, push**

---

## Task 4: ContextEngine orchestrator

**Files:**

- Create: `packages/context/src/engine.ts`, `packages/context/src/engine.test.ts`
- Modify: `packages/context/src/index.ts`

**Interfaces:**

- Consumes: `IContextSource`, `rankContextItems`, `applyBudget`, `renderContext`
- Produces:
  - `interface ContextResult { text: string; included: readonly RankedItem[]; dropped: readonly RankedItem[]; tokensUsed: number; failedSources: readonly ContextKind[] }`
  - `class ContextEngine { constructor(deps: ContextEngineDeps); collect(request?: ContextRequest): Promise<ContextResult> }`
  - `interface ContextEngineDeps { sources: readonly IContextSource[]; clock: Clock; logger?: ILogger; sourceTimeoutMs?: number }`
  - `interface ContextRequest { maxTokens?: number }`

- [ ] **Step 1: Write the failing test**

`packages/context/src/engine.test.ts`:

```ts
import { FakeClock, createDeferred, nullLogger } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { ContextEngine } from './engine.js';
import { type IContextSource } from './source.js';
import { createContextItem, type ContextItem, type ContextKind } from './types.js';

function source(kind: ContextKind, items: ContextItem[]): IContextSource {
  return { kind, collect: () => Promise.resolve(items) };
}

function item(id: string, kind: ContextKind, content = 'x'.repeat(40)): ContextItem {
  return createContextItem({ id, kind, label: id, content, baseScore: 1 });
}

function engineWith(sources: readonly IContextSource[], sourceTimeoutMs = 1000): ContextEngine {
  return new ContextEngine({
    sources,
    clock: new FakeClock(),
    logger: nullLogger,
    sourceTimeoutMs,
  });
}

describe('ContextEngine', () => {
  it('collects from every source and renders the result', async () => {
    const engine = engineWith([
      source('selection', [item('sel', 'selection')]),
      source('diagnostics', [item('diag', 'diagnostics')]),
    ]);

    const result = await engine.collect();

    expect(result.included).toHaveLength(2);
    expect(result.text).toContain('## Workspace context');
    expect(result.failedSources).toEqual([]);
  });

  it('ranks the selection first in the rendered output', async () => {
    const engine = engineWith([
      source('open-editor', [item('other', 'open-editor', 'OTHER')]),
      source('selection', [item('sel', 'selection', 'SELECTED')]),
    ]);

    const result = await engine.collect();

    expect(result.text.indexOf('SELECTED')).toBeLessThan(result.text.indexOf('OTHER'));
  });

  it('drops items that do not fit the budget and reports them', async () => {
    const engine = engineWith([
      source('selection', [item('sel', 'selection', 'x'.repeat(400))]),
      source('open-editor', [item('big', 'open-editor', 'x'.repeat(4000))]),
    ]);

    const result = await engine.collect({ maxTokens: 200 });

    expect(result.included.map((entry) => entry.item.id)).toEqual(['sel']);
    expect(result.dropped.map((entry) => entry.item.id)).toEqual(['big']);
  });

  it('survives a source that throws, and names it', async () => {
    const engine = engineWith([
      source('selection', [item('sel', 'selection')]),
      { kind: 'git-diff', collect: () => Promise.reject(new Error('not a git repo')) },
    ]);

    const result = await engine.collect();

    expect(result.included).toHaveLength(1);
    expect(result.failedSources).toEqual(['git-diff']);
  });

  it('abandons a source that exceeds its deadline instead of stalling the prompt', async () => {
    const clock = new FakeClock();
    const never = createDeferred<ContextItem[]>();
    const engine = new ContextEngine({
      sources: [
        source('selection', [item('sel', 'selection')]),
        { kind: 'git-diff', collect: () => never.promise },
      ],
      clock,
      logger: nullLogger,
      sourceTimeoutMs: 500,
    });

    const collected = engine.collect();
    clock.advance(500);
    const result = await collected;

    expect(result.included.map((entry) => entry.item.id)).toEqual(['sel']);
    expect(result.failedSources).toEqual(['git-diff']);
  });

  it('returns an empty string when no source produced anything', async () => {
    const result = await engineWith([source('selection', [])]).collect();

    expect(result.text).toBe('');
    expect(result.tokensUsed).toBe(0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run packages/context/src/engine.test.ts
```

- [ ] **Step 3: Implement `src/engine.ts`**

```ts
/**
 * Context orchestration.
 *
 * Runs every source in parallel behind its own deadline. One slow or broken
 * source must never stall or fail a prompt — it is dropped, named in
 * `failedSources`, and the rest of the context still goes out.
 */

import { type Clock, type ILogger, nullLogger } from '@claude-studio/shared';

import { applyBudget, DEFAULT_CONTEXT_BUDGET } from './budget.js';
import { rankContextItems, type RankedItem } from './ranker.js';
import { renderContext } from './render.js';
import { type IContextSource } from './source.js';
import { type ContextItem, type ContextKind } from './types.js';

export interface ContextEngineDeps {
  readonly sources: readonly IContextSource[];
  readonly clock: Clock;
  readonly logger?: ILogger;
  /** Per-source deadline. Default 2s: context must never be why a prompt feels slow. */
  readonly sourceTimeoutMs?: number;
}

export interface ContextRequest {
  readonly maxTokens?: number;
}

export interface ContextResult {
  readonly text: string;
  readonly included: readonly RankedItem[];
  readonly dropped: readonly RankedItem[];
  readonly tokensUsed: number;
  readonly failedSources: readonly ContextKind[];
}

const DEFAULT_SOURCE_TIMEOUT_MS = 2000;

export class ContextEngine {
  readonly #deps: ContextEngineDeps;
  readonly #logger: ILogger;

  constructor(deps: ContextEngineDeps) {
    this.#deps = deps;
    this.#logger = (deps.logger ?? nullLogger).child('context');
  }

  async collect(request: ContextRequest = {}): Promise<ContextResult> {
    const timeoutMs = this.#deps.sourceTimeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS;
    const failedSources: ContextKind[] = [];

    const collected = await Promise.all(
      this.#deps.sources.map(async (source): Promise<ContextItem[]> => {
        try {
          return await this.#withDeadline(source, timeoutMs);
        } catch (error) {
          failedSources.push(source.kind);
          this.#logger.warn('context source failed', {
            kind: source.kind,
            reason: error instanceof Error ? error.message : String(error),
          });
          return [];
        }
      }),
    );

    const ranked = rankContextItems(collected.flat());
    const budget = applyBudget(ranked, request.maxTokens ?? DEFAULT_CONTEXT_BUDGET);

    this.#logger.debug('context collected', {
      included: budget.included.length,
      dropped: budget.dropped.length,
      tokensUsed: budget.tokensUsed,
    });

    return {
      text: renderContext(budget.included),
      included: budget.included,
      dropped: budget.dropped,
      tokensUsed: budget.tokensUsed,
      failedSources,
    };
  }

  async #withDeadline(source: IContextSource, timeoutMs: number): Promise<ContextItem[]> {
    const controller = new AbortController();
    const timer = this.#deps.clock.setTimeout(() => {
      controller.abort(
        new Error(`context source '${source.kind}' exceeded ${String(timeoutMs)}ms`),
      );
    }, timeoutMs);

    try {
      return await Promise.race([
        source.collect(controller.signal),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener(
            'abort',
            () => {
              reject(controller.signal.reason as Error);
            },
            { once: true },
          );
        }),
      ]);
    } finally {
      timer.dispose();
    }
  }
}
```

Add `export * from './engine.js';` to `src/index.ts`.

- [ ] **Step 4: Run the tests**

```bash
npx vitest run packages/context
```

Expected: 6 new tests pass.

- [ ] **Step 5: Verify and commit**

```bash
pnpm verify
git add packages/context
git commit -m "feat(context): ContextEngine with per-source deadlines and failure isolation"
```

- [ ] **Step 6: Tick Task 4 in PROGRESS.md, commit, push**

---

## Task 5: VS Code context sources

**Files:**

- Create: `packages/extension/src/context/sources/selection-source.ts`
- Create: `packages/extension/src/context/sources/active-file-source.ts`
- Create: `packages/extension/src/context/sources/diagnostics-source.ts`
- Create: `packages/extension/src/context/sources/open-editors-source.ts`
- Create: `packages/extension/src/context/sources/sources.test.ts`
- Create: `packages/extension/src/context/vscode-facade.ts`
- Modify: `packages/extension/package.json` (add `@claude-studio/context`)

**Interfaces:**

- Consumes: `IContextSource`, `createContextItem` from `@claude-studio/context`
- Produces:
  - `interface EditorFacade` — the narrow slice of `vscode` the sources use, so they are testable without VS Code
  - `class SelectionSource implements IContextSource`
  - `class ActiveFileSource implements IContextSource`
  - `class DiagnosticsSource implements IContextSource`
  - `class OpenEditorsSource implements IContextSource`

**Design note:** the sources take an `EditorFacade` rather than calling `vscode` directly. That is the only way to unit-test them, and it keeps the `vscode` surface this milestone depends on visible in one file.

- [ ] **Step 1: Define the facade in `vscode-facade.ts`**

```ts
/**
 * The narrow slice of the VS Code API the context sources need.
 *
 * Sources depend on this rather than on `vscode` directly so they can be
 * unit-tested, and so the API surface Milestone 2 relies on is visible in one
 * place instead of scattered across five files.
 */

export interface EditorDocument {
  readonly relativePath: string;
  readonly languageId: string;
  readonly text: string;
  readonly lineCount: number;
}

export interface EditorSelection {
  readonly startLine: number;
  readonly endLine: number;
  readonly text: string;
  readonly isEmpty: boolean;
}

export interface EditorDiagnostic {
  readonly relativePath: string;
  readonly line: number;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

export interface EditorFacade {
  activeDocument(): EditorDocument | undefined;
  activeSelection(): EditorSelection | undefined;
  visibleDocuments(): readonly EditorDocument[];
  diagnostics(): readonly EditorDiagnostic[];
  workspaceRoot(): string | undefined;
}
```

- [ ] **Step 2: Write the failing tests**

`packages/extension/src/context/sources/sources.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

import { type EditorFacade } from '../vscode-facade.js';
import { ActiveFileSource } from './active-file-source.js';
import { DiagnosticsSource } from './diagnostics-source.js';
import { OpenEditorsSource } from './open-editors-source.js';
import { SelectionSource } from './selection-source.js';

const signal = new AbortController().signal;

function facade(overrides: Partial<EditorFacade> = {}): EditorFacade {
  return {
    activeDocument: () => undefined,
    activeSelection: () => undefined,
    visibleDocuments: () => [],
    diagnostics: () => [],
    workspaceRoot: () => '/repo',
    ...overrides,
  };
}

describe('SelectionSource', () => {
  it('produces one item for a non-empty selection', async () => {
    const source = new SelectionSource(
      facade({
        activeDocument: () => ({
          relativePath: 'src/a.ts',
          languageId: 'typescript',
          text: 'full',
          lineCount: 10,
        }),
        activeSelection: () => ({ startLine: 2, endLine: 4, text: 'const a = 1;', isEmpty: false }),
      }),
    );

    const [item] = await source.collect(signal);

    expect(item).toMatchObject({
      kind: 'selection',
      label: 'src/a.ts:3-5',
      content: 'const a = 1;',
    });
  });

  it('produces nothing when the selection is empty', async () => {
    const source = new SelectionSource(
      facade({ activeSelection: () => ({ startLine: 0, endLine: 0, text: '', isEmpty: true }) }),
    );

    expect(await source.collect(signal)).toEqual([]);
  });

  it('produces nothing when no editor is open', async () => {
    expect(await new SelectionSource(facade()).collect(signal)).toEqual([]);
  });
});

describe('ActiveFileSource', () => {
  it('includes the whole file when it is small', async () => {
    const source = new ActiveFileSource(
      facade({
        activeDocument: () => ({
          relativePath: 'src/a.ts',
          languageId: 'typescript',
          text: 'small file',
          lineCount: 1,
        }),
      }),
    );

    const [item] = await source.collect(signal);

    expect(item?.content).toBe('small file');
    expect(item?.baseScore).toBe(1);
  });

  it('truncates a large file and lowers its confidence', async () => {
    const source = new ActiveFileSource(
      facade({
        activeDocument: () => ({
          relativePath: 'src/big.ts',
          languageId: 'typescript',
          text: 'x'.repeat(50_000),
          lineCount: 2000,
        }),
      }),
    );

    const [item] = await source.collect(signal);

    expect(item!.content.length).toBeLessThan(50_000);
    expect(item!.content).toContain('truncated');
    expect(item!.baseScore).toBeLessThan(1);
  });
});

describe('DiagnosticsSource', () => {
  it('reports errors above warnings and caps the count', async () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      relativePath: 'src/a.ts',
      line: index,
      severity: 'warning' as const,
      message: `w${String(index)}`,
    }));
    const source = new DiagnosticsSource(
      facade({
        diagnostics: () => [
          ...many,
          { relativePath: 'src/a.ts', line: 99, severity: 'error', message: 'boom' },
        ],
      }),
    );

    const [item] = await source.collect(signal);

    expect(item!.content.split('\n')[0]).toContain('boom');
    expect(item!.content.split('\n').length).toBeLessThanOrEqual(20);
  });

  it('produces nothing when the workspace is clean', async () => {
    expect(await new DiagnosticsSource(facade()).collect(signal)).toEqual([]);
  });
});

describe('OpenEditorsSource', () => {
  it('lists other visible files without their full contents', async () => {
    const source = new OpenEditorsSource(
      facade({
        activeDocument: () => ({
          relativePath: 'src/a.ts',
          languageId: 'typescript',
          text: 'a',
          lineCount: 1,
        }),
        visibleDocuments: () => [
          { relativePath: 'src/a.ts', languageId: 'typescript', text: 'a', lineCount: 1 },
          { relativePath: 'src/b.ts', languageId: 'typescript', text: 'b', lineCount: 1 },
        ],
      }),
    );

    const [item] = await source.collect(signal);

    expect(item!.content).toContain('src/b.ts');
    expect(item!.content).not.toContain('src/a.ts');
  });
});
```

- [ ] **Step 3: Run and watch them fail**

```bash
npx vitest run packages/extension/src/context
```

- [ ] **Step 4: Implement the four sources**

Each is small. `selection-source.ts`:

```ts
import { createContextItem, type ContextItem, type IContextSource } from '@claude-studio/context';

import { type EditorFacade } from '../vscode-facade.js';

/** The strongest signal there is: what the user actually highlighted. */
export class SelectionSource implements IContextSource {
  readonly kind = 'selection' as const;

  constructor(private readonly editor: EditorFacade) {}

  collect(): Promise<ContextItem[]> {
    const document = this.editor.activeDocument();
    const selection = this.editor.activeSelection();
    if (!document || !selection || selection.isEmpty) {
      return Promise.resolve([]);
    }

    return Promise.resolve([
      createContextItem({
        id: `selection:${document.relativePath}`,
        kind: 'selection',
        label: `${document.relativePath}:${String(selection.startLine + 1)}-${String(selection.endLine + 1)}`,
        content: selection.text,
        path: document.relativePath,
        baseScore: 1,
      }),
    ]);
  }
}
```

`active-file-source.ts` — same shape, with truncation:

```ts
const MAX_FILE_CHARS = 20_000;

// ...inside collect():
const truncated = document.text.length > MAX_FILE_CHARS;
const content = truncated
  ? `${document.text.slice(0, MAX_FILE_CHARS)}\n… (truncated, ${String(document.lineCount)} lines total)`
  : document.text;
// A truncated file is less trustworthy context, so it competes at a lower score.
const baseScore = truncated ? 0.6 : 1;
```

`diagnostics-source.ts` — sort errors first, cap at `MAX_DIAGNOSTICS = 20`, emit one item whose content is one line per diagnostic.

`open-editors-source.ts` — filter out the active document, emit a single item listing the remaining paths (paths only; contents would blow the budget for no benefit).

- [ ] **Step 5: Add the dependency and run the tests**

```bash
pnpm --filter claude-studio add @claude-studio/context@workspace:*
npx vitest run packages/extension/src/context
```

Expected: 9 new tests pass.

- [ ] **Step 6: Verify and commit**

```bash
pnpm verify
git add packages/extension
git commit -m "feat(extension): editor-backed context sources behind a testable facade"
```

- [ ] **Step 7: Tick Task 5 in PROGRESS.md, commit, push**

---

## Task 6: Git diff context source

**Files:**

- Create: `packages/extension/src/context/sources/git-diff-source.ts`
- Create: `packages/extension/src/context/sources/git-diff-source.test.ts`

**Interfaces:**

- Consumes: `IProcessRunner` from `@claude-studio/core`, `FakeProcessRunner` for tests
- Produces: `class GitDiffSource implements IContextSource` — constructor `(processRunner: IProcessRunner, cwd: string)`

**Design note:** reuse the existing `IProcessRunner` rather than adding a git library or reaching for the VS Code git extension API. It is already abstracted, already faked in tests, and `git diff` is one command.

- [ ] **Step 1: Write the failing test**

```ts
import { FakeProcessRunner } from '@claude-studio/core';
import { describe, expect, it } from 'vitest';

import { GitDiffSource } from './git-diff-source.js';

const signal = new AbortController().signal;

describe('GitDiffSource', () => {
  it('runs git diff in the workspace root and returns the patch', async () => {
    const runner = new FakeProcessRunner();
    const source = new GitDiffSource(runner, '/repo');

    const collected = source.collect(signal);
    runner.lastHandle.emitStdout('diff --git a/a.ts b/a.ts\n+added line\n');
    runner.lastHandle.emitExit({ code: 0, signal: null });
    const [item] = await collected;

    expect(runner.lastHandle.spec.args).toContain('diff');
    expect(runner.lastHandle.spec.cwd).toBe('/repo');
    expect(item).toMatchObject({ kind: 'git-diff' });
    expect(item!.content).toContain('+added line');
  });

  it('produces nothing when the tree is clean', async () => {
    const runner = new FakeProcessRunner();
    const source = new GitDiffSource(runner, '/repo');

    const collected = source.collect(signal);
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await collected).toEqual([]);
  });

  it('produces nothing outside a git repository instead of failing the prompt', async () => {
    const runner = new FakeProcessRunner();
    const source = new GitDiffSource(runner, '/tmp');

    const collected = source.collect(signal);
    runner.lastHandle.emitStderr('fatal: not a git repository');
    runner.lastHandle.emitExit({ code: 128, signal: null });

    expect(await collected).toEqual([]);
  });

  it('truncates a very large diff', async () => {
    const runner = new FakeProcessRunner();
    const source = new GitDiffSource(runner, '/repo');

    const collected = source.collect(signal);
    runner.lastHandle.emitStdout('x'.repeat(40_000));
    runner.lastHandle.emitExit({ code: 0, signal: null });
    const [item] = await collected;

    expect(item!.content).toContain('truncated');
    expect(item!.content.length).toBeLessThan(40_000);
  });

  it('kills the child when the engine deadline aborts', async () => {
    const runner = new FakeProcessRunner();
    const controller = new AbortController();
    const source = new GitDiffSource(runner, '/repo');

    const collected = source.collect(controller.signal);
    controller.abort(new Error('deadline'));

    expect(await collected).toEqual([]);
    expect(runner.lastHandle.signals).toContain('SIGTERM');
  });
});
```

- [ ] **Step 2: Run and watch it fail**

- [ ] **Step 3: Implement `git-diff-source.ts`**

Key decisions to encode:

- Args: `['diff', '--no-color', '--unified=3']` — no `--stat`, the model needs the hunks.
- A non-zero exit is **not** an error. Outside a repo, or with no changes, return `[]`. Context collection must never fail a prompt.
- Honour `signal` by killing the child (`onAbort` from `@claude-studio/shared`).
- `MAX_DIFF_CHARS = 20_000`, then the same `… (truncated)` marker the file source uses.
- `baseScore` 0.9 when the diff is small, 0.5 when truncated.

- [ ] **Step 4: Run the tests**

```bash
npx vitest run packages/extension/src/context
```

Expected: 5 new tests pass.

- [ ] **Step 5: Verify and commit**

```bash
pnpm verify
git add packages/extension
git commit -m "feat(extension): git diff context source over the existing process runner"
```

- [ ] **Step 6: Tick Task 6 in PROGRESS.md, commit, push**

---

## Task 7: Wire the engine in and delete the M1 seed

**Files:**

- Create: `packages/extension/src/context/vscode-editor-facade.ts`
- Modify: `packages/extension/src/composition-root.ts`
- Modify: `packages/extension/src/commands/register-commands.ts`
- Delete: `packages/extension/src/context/editor-context.ts`
- Modify: `packages/core/src/di/tokens.ts` (add `contextEngine`)

**Interfaces:**

- Consumes: everything from Tasks 1–6
- Produces: `Tokens.contextEngine` resolving to a `ContextEngine` with all five sources registered

- [ ] **Step 1: Implement `VsCodeEditorFacade`**

The only new `vscode`-touching file. It implements `EditorFacade` from Task 5 by reading `vscode.window.activeTextEditor`, `vscode.window.visibleTextEditors`, `vscode.languages.getDiagnostics()` and `vscode.workspace.asRelativePath`. Move the severity mapping out of the deleted `editor-context.ts`.

- [ ] **Step 2: Register in the composition root**

```ts
container.registerSingleton(
  Tokens.contextEngine,
  (resolver) =>
    new ContextEngine({
      sources: [
        new SelectionSource(editorFacade),
        new ActiveFileSource(editorFacade),
        new DiagnosticsSource(editorFacade),
        new OpenEditorsSource(editorFacade),
        new GitDiffSource(resolver.get(Tokens.processRunner), configuration.engine.cwd),
      ],
      clock: resolver.get(Tokens.clock),
      logger: resolver.get(Tokens.logger),
    }),
);
```

- [ ] **Step 3: Replace the call site in `register-commands.ts`**

`runPromptCommand` currently calls `renderEditorContext(collectEditorContext())` synchronously. Replace with:

```ts
const context = await contextEngine.collect();
// ...
...(context.text === '' ? {} : { systemPromptAppend: context.text }),
```

Add `contextEngine` to `RegisterCommandsDeps`.

- [ ] **Step 4: Delete the seed**

```bash
git rm packages/extension/src/context/editor-context.ts
```

Confirm nothing still imports it:

```bash
grep -rn "editor-context" packages/ && echo "STILL REFERENCED — fix before continuing"
```

- [ ] **Step 5: Verify and commit**

```bash
pnpm verify
git add -A
git commit -m "feat(extension): route commands through the Context Engine

Replaces the Milestone 1 seed collector. Prompts now carry ranked, budgeted
context instead of an unranked dump of the active file."
```

- [ ] **Step 6: Manual check in a real window**

Press <kbd>F5</kbd>, select some code, run `Claude: Explain`, and confirm from the output channel (`claudeStudio.logLevel: debug`) that a context line reports `included`/`dropped`/`tokensUsed`.

- [ ] **Step 7: Tick Task 7 in PROGRESS.md, commit, push**

---

## Task 8: Token-level streaming

**Files:**

- Modify: `packages/shared/src/protocol/engine-events.ts`
- Modify: `packages/core/src/engine/cli-protocol.ts`, `src/engine/stream-mapper.ts`, `src/engine/stream-mapper.test.ts`
- Modify: `packages/core/src/engine/cli-args.ts`, `src/engine/cli-args.test.ts`, `src/engine/engine-config.ts`
- Modify: `packages/ui/src/state/store.ts`, `src/state/store.test.ts`

**Interfaces:**

- Consumes: the existing `EngineEvent` union
- Produces: `interface EngineTextDeltaEvent { kind: 'text_delta'; text: string }` added to `EngineEvent`

**Verified:** `claude --help` on 2.1.220 lists `--include-partial-messages` — "Include partial message chunks as they arrive (only works with --print and --output-format=stream-json)". Confirm the exact `stream_event` line shape by capturing real output before writing the mapper:

```bash
printf '%s' '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"Count to five"}]}}' \
  | claude -p --input-format stream-json --output-format stream-json --verbose \
      --include-partial-messages --model sonnet \
  | grep '"type":"stream_event"' | head -3
```

- [ ] **Step 1: Capture the real wire format with the command above**

Paste two representative lines into the test as fixtures. Do not write the mapper from memory.

- [ ] **Step 2: Write the failing mapper test**

```ts
it('maps a content_block_delta stream event to a text delta', () => {
  const events = mapCliLine(
    JSON.stringify({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } },
    }),
  );

  expect(events).toEqual([{ kind: 'text_delta', text: 'Hel' }]);
});

it('ignores stream events that are not text deltas', () => {
  expect(
    mapCliLine(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } })),
  ).toEqual([]);
});
```

- [ ] **Step 3: Add `text_delta` to the event union and the mapper**

Adding a member to `EngineEvent` makes every exhaustive `switch` a compile error until handled — that is the point. Fix them all: `stream-mapper.ts`, `ui/src/state/store.ts`.

- [ ] **Step 4: Add the config flag**

`engine-config.ts`: `includePartialMessages: boolean`, default `true`. `cli-args.ts`: push `--include-partial-messages` when set. Add a `cli-args.test.ts` case asserting the flag is gated on config, matching the existing `strictMcpConfig` test.

- [ ] **Step 5: Handle deltas in the UI reducer**

`text_delta` appends to the trailing entry exactly like `text` does. A full `text` event that arrives after deltas for the same block must **replace**, not duplicate. Add a store test:

```ts
it('does not duplicate text when a final text event follows its deltas', () => {
  const state = applyAll([
    engineEvent({ kind: 'text_delta', text: 'Hel' }, 1),
    engineEvent({ kind: 'text_delta', text: 'lo' }, 2),
    engineEvent({ kind: 'text', text: 'Hello' }, 3),
  ]);

  expect(state.entries).toHaveLength(1);
  expect(state.entries[0]?.text).toBe('Hello');
});
```

- [ ] **Step 6: Verify, then confirm against the real CLI**

```bash
pnpm verify
node scripts/smoke.mjs    # move the M1 scratchpad smoke script into the repo as part of this task
```

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(engine): token-level streaming via --include-partial-messages"
```

- [ ] **Step 8: Tick Task 8 in PROGRESS.md, commit, push**

---

## Milestone 2 gate

- [ ] `pnpm verify` green, output read
- [ ] Extension exercised in a real VS Code window: context reaches the prompt, text arrives token by token
- [ ] `ARCHITECTURE.md` updated — new packages in the diagram and the dependency rule, new trade-offs recorded
- [ ] `README.md` status table updated
- [ ] `PROGRESS.md` Milestone 2 fully ticked, current position moved to Milestone 3
- [ ] Pushed to `origin/main`
- [ ] All four verification spikes reported ([plan](./2026-07-31-milestone-2-verification-spikes.md))
- [ ] Write the Milestone 3 plan at `docs/superpowers/plans/<date>-milestone-3-cursor-surfaces.md`

**Do not start Milestone 3 before every box above is ticked.**

---

## Deferred to Milestone 5

Tasks 9–11 below were written as outlines for this milestone. The Cursor-feel
spec ([`../specs/2026-07-31-cursor-feel-design.md`](../specs/2026-07-31-cursor-feel-design.md))
moved Timeline out of Milestone 2 and into Milestone 5, because it is a tier-two
workspace surface rather than part of the Cursor interaction layer. They are kept
here verbatim rather than deleted — they are still the starting point when M5
begins, and they must be expanded to full task standard before then.

**Nothing in this section is in scope for Milestone 2.**

---

## Task 9: Timeline store

**Files:**

- Create: `packages/timeline/package.json`, `tsconfig.json`, `src/types.ts`, `src/store.ts`, `src/store.test.ts`, `src/index.ts`
- Modify: root `tsconfig.json`, `tsconfig.test.json`

**Interfaces:**

- Consumes: `EngineEvent`, `Clock`, `Emitter` from `@claude-studio/shared`
- Produces:
  - `interface TimelineEntry { id: string; taskId: string; runId: string; seq: number; timestamp: number; event: EngineEvent }`
  - `interface TimelineFilter { taskId?: string; kinds?: readonly EngineEventKind[] }`
  - `class TimelineStore { append(entry): void; query(filter?): readonly TimelineEntry[]; onDidAppend: Event<TimelineEntry>; clear(taskId?): void; dispose(): void }`

- [ ] **Step 1: Write the failing test covering append, query, filter, retention and disposal**

At minimum: appends in order; filters by `taskId`; filters by event kind; drops the oldest past `maxEntries`; `onDidAppend` fires per entry and stops after `dispose()`; `clear(taskId)` removes only that task's entries.

- [ ] **Step 2: Run and watch it fail**

- [ ] **Step 3: Implement the store**

`maxEntries` defaults to `5000` with the same reasoning as the UI cap: an unbounded event log is a leak. Keep entries in a single array and slice on overflow — the query volumes here do not justify an index.

- [ ] **Step 4: Verify and commit**

```bash
pnpm verify
git add packages/timeline tsconfig.json tsconfig.test.json pnpm-lock.yaml
git commit -m "feat(timeline): event store with filtering and retention cap"
```

- [ ] **Step 5: Tick Task 9 in PROGRESS.md, commit, push**

---

## Task 10: Timeline view

**Files:**

- Create: `packages/ui/src/components/timeline-view.tsx`
- Modify: `packages/ui/src/app.tsx`, `src/state/store.ts`, `src/styles.css`
- Modify: `packages/shared/src/protocol/views.ts` (set `timeline.availableFrom` to 1 now that it ships)
- Modify: `packages/extension/src/views/sidebar-view-provider.ts`

**Interfaces:**

- Consumes: `TimelineEntry` from Task 9
- Produces: `<TimelineView entries filter onFilterChange />`

The spec's example is the target output:

```
Reading package.json
Reading tsconfig.json
Searching UserService
Planning changes
Editing Login.vue
Running tests
Done
```

- [ ] **Step 1: Write the failing reducer test for timeline entries**

- [ ] **Step 2: Implement the view**

Requirements, each of which is a review point:

- Virtualised. Thousands of entries must not mean thousands of DOM nodes. Render a windowed slice based on scroll position — do not add a virtualisation dependency for a flat list of fixed-height rows.
- Realtime, following the tail, with the same "stop following when the user scrolls up" behaviour as `ChatView`.
- Filter chips by event kind, defaulting to hiding `hook` and `raw`.
- Each row shows elapsed time relative to the run's `init` event.

- [ ] **Step 3: Flip `timeline.availableFrom` from 2 to 1**

This is what removes the `RoadmapView` placeholder for the tab.

- [ ] **Step 4: Verify, then check it in a real window under load**

Ask something that triggers many tool calls (`Claude: Workspace Summary`) and confirm the timeline stays smooth while streaming.

- [ ] **Step 5: Commit and tick Task 10 in PROGRESS.md, push**

---

## Task 11: Markdown rendering in Chat

**Files:**

- Create: `packages/ui/src/components/markdown.tsx`, `src/components/markdown.test.tsx`
- Modify: `packages/ui/src/components/chat-view.tsx`, `src/styles.css`

**Interfaces:**

- Produces: `<Markdown source={string} />`

**Security constraint (blocking):** model output is untrusted. `dangerouslySetInnerHTML` is forbidden. Render to React elements, never to an HTML string.

- [ ] **Step 1: Decide the approach and record it in the commit message**

Two acceptable options:

1. `react-markdown` + `rehype-highlight`. Safe by default, ~40 kB gzipped added to the webview bundle.
2. A small hand-rolled renderer for the subset that matters — fenced code, inline code, bold, lists, links. Zero dependencies, more code to own.

Given the bundle is currently 50 kB gzipped, option 1 nearly doubles it for a sidebar. Prefer option 2 unless the subset proves insufficient in review.

- [ ] **Step 2: Write the failing tests**

Cover: fenced code becomes a `<pre><code>`; the language tag is applied as a class; inline code, bold and lists render; **a raw HTML string in the source is rendered as visible text, not as HTML**; an unterminated fence at the end of a stream does not throw (this happens constantly while streaming).

- [ ] **Step 3: Implement, keeping the streaming case correct**

The renderer is called on every delta. It must be cheap and must tolerate half-finished markdown.

- [ ] **Step 4: Verify and commit**

- [ ] **Step 5: Tick Task 11 in PROGRESS.md, commit, push**
