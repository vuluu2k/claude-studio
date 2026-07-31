# Milestone 2 Verification Spikes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish, against the real Claude Code CLI, whether the four assumptions that the Cursor-feel design rests on are true — before any UI is built on them.

**Architecture:** Standalone probe scripts under `scripts/probes/`, run by hand against the real `claude` binary. Each probe captures raw stdout to a committed fixture and answers one question in a findings document. The fixtures later feed `FakeProcessRunner` so unit tests replay real wire output instead of invented output.

**Tech Stack:** Node ≥ 20.10 (`node:child_process`, `node:readline`), plain `.mjs` — no build step, no test framework. These are instruments, not tests.

**Spec:** [`../specs/2026-07-31-cursor-feel-design.md`](../specs/2026-07-31-cursor-feel-design.md)

**Slots into:** [`2026-07-31-milestone-2-context-and-timeline.md`](./2026-07-31-milestone-2-context-and-timeline.md) as Task V, immediately after its Task 0. Task 0 must be complete first — a spike that cannot run the extension cannot answer V3.

## Global Constraints

Copied verbatim from `CLAUDE.md` and the design spec. Every task's requirements implicitly include these.

- Never call the Anthropic API directly. If the Claude Code CLI can do it, prompt the CLI.
- Dependency direction is `shared ← core ← extension` and `shared ← ui`. Never upward, never circular.
- `packages/core` must never import `vscode`.
- No `any`. No magic strings. No hardcoded values — every tunable gets a named default in one place.
- Anything that subscribes, spawns or allocates returns `IDisposable` and is owned by a `DisposableStore`.
- Write-capable engine modes stay OFF for all of Milestone 2. `MODE_BY_TASK_KIND` keeps mapping every kind to a read-only mode.
- Every task ends with `pnpm verify` green and a commit. Read the output; a partial run is not evidence.
- Probes run against the **real** CLI. A finding recorded from a fake is not a finding.
- Probes must never run against the user's own workspace. Every probe creates its own throwaway git repository under the OS temp directory.
- Record what the CLI **did**, not what it was expected to do. A probe that disproves the design is a successful probe.

## File Structure

| File                                                   | Responsibility                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| `scripts/probes/lib/run-cli.mjs`                       | Spawn the CLI with stream-json in both directions, capture every line |
| `scripts/probes/lib/sandbox.mjs`                       | Create and tear down a throwaway git repo under `os.tmpdir()`         |
| `scripts/probes/v1-permission-protocol.mjs`            | Does the CLI ask before `Edit`, and can the answer be sent back?      |
| `scripts/probes/v2-slash-passthrough.mjs`              | Do the CLI's own slash commands expand through a stream-json prompt?  |
| `scripts/probes/v4-mode-semantics.mjs`                 | How do `manual`, `auto` and `dontAsk` actually differ?                |
| `packages/core/src/engine/__fixtures__/*.ndjson`       | Raw captured output, replayed later by `FakeProcessRunner`            |
| `docs/superpowers/findings/2026-07-31-cli-protocol.md` | The answers, with verbatim evidence                                   |

V3 has no script: it is answered by running the extension, not by driving the CLI.

---

## Task V0: Probe harness

**Files:**

- Create: `scripts/probes/lib/run-cli.mjs`
- Create: `scripts/probes/lib/sandbox.mjs`
- Modify: `eslint.config.mjs`
- Create: `docs/superpowers/findings/2026-07-31-cli-protocol.md`

**Interfaces:**

- Produces: `runCli({ args, prompt, cwd, timeoutMs, onLine }) => Promise<{ lines, stderr, code, timedOut }>` where `lines` is `string[]` of raw stdout lines. `onLine(line, child)` is called per line and receives the live child process so a probe can write to `child.stdin` mid-run.
- Produces: `withSandbox(fn) => Promise<T>` — calls `fn({ dir })` inside a fresh git repo with one commit, removes it afterwards even on throw.
- Produces: `summarise(lines) => Array<{ key, count }>` where `key` is `"<type>/<subtype>"` when a subtype exists and `"<type>"` otherwise — distinct line shapes, most frequent first.

- [ ] **Step 1: Create the sandbox helper**

`scripts/probes/lib/sandbox.mjs`:

```js
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Runs `fn` inside a throwaway git repository. Probes must never touch the
 * user's workspace: several of them ask the CLI to edit files on purpose.
 */
export async function withSandbox(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'claude-studio-probe-'));
  try {
    writeFileSync(join(dir, 'probe.txt'), 'the value is alpha\n');
    const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
    git('init', '-q');
    git('config', 'user.email', 'probe@example.com');
    git('config', 'user.name', 'Probe');
    git('add', '.');
    git('commit', '-qm', 'probe fixture');
    return await fn({ dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
```

- [ ] **Step 2: Create the CLI runner**

`scripts/probes/lib/run-cli.mjs`:

```js
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/**
 * Spawns the real CLI with stream-json in both directions and captures every
 * stdout line. stdin is deliberately left open so a probe can answer a
 * mid-run request; the timeout is the only thing that ends a stuck process.
 */
export function runCli({ args, prompt, cwd, timeoutMs = 120_000, onLine }) {
  const child = spawn('claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let stderr = '';

  createInterface({ input: child.stdout }).on('line', (line) => {
    lines.push(line);
    onLine?.(line, child);
  });
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });

  child.stdin.write(
    `${JSON.stringify({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: prompt }] },
    })}\n`,
  );

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ lines, stderr, code: null, timedOut: true });
    }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ lines, stderr, code, timedOut: false });
    });
  });
}

/** Distinct line shapes, most frequent first. The first thing every probe prints. */
export function summarise(lines) {
  const counts = new Map();
  for (const line of lines) {
    let key;
    try {
      const parsed = JSON.parse(line);
      key = parsed.subtype ? `${parsed.type}/${parsed.subtype}` : String(parsed.type);
    } catch {
      key = '<unparseable>';
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count);
}
```

- [ ] **Step 3: Keep the probes out of lint and typecheck**

`scripts/probes/**` is instrumentation, not shipped code. `eslint.config.mjs:7` already carries an `ignores` array; append one entry to it, leaving the existing four in place:

```js
ignores: ['**/dist/**', '**/out/**', '**/node_modules/**', '**/*.tsbuildinfo', 'scripts/probes/**'],
```

Leave Prettier alone — probe scripts are formatted like everything else and `pnpm format:check` covers them.

- [ ] **Step 4: Create the findings document skeleton**

`docs/superpowers/findings/2026-07-31-cli-protocol.md`:

```markdown
# CLI protocol findings

**CLI version:** _recorded by V1, run `claude --version`_
**Date:** 2026-07-31

Answers to the four spikes in the Cursor-feel design spec. Every answer quotes
real captured output. A finding with no evidence line is not a finding.

## V1 — Permission requests over stream-json

_Not yet run._

## V2 — CLI slash command passthrough

_Not yet run._

## V3 — Chat participant version floor

_Not yet run._

## V4 — Permission mode semantics

_Not yet run._
```

- [ ] **Step 5: Verify the harness runs and prints line shapes**

Run:

```bash
node -e "
import('./scripts/probes/lib/sandbox.mjs').then(async ({withSandbox}) => {
  const {runCli, summarise} = await import('./scripts/probes/lib/run-cli.mjs');
  await withSandbox(async ({dir}) => {
    const r = await runCli({
      cwd: dir,
      prompt: 'Reply with the single word: ready',
      args: ['--print','--input-format','stream-json','--output-format','stream-json','--verbose','--permission-mode','plan'],
      timeoutMs: 60000,
    });
    console.log(summarise(r.lines), 'timedOut:', r.timedOut, 'code:', r.code);
  });
});
"
```

Expected: a list including `system/init`, `assistant`, and `result/success`. If it prints `<unparseable>` for every line, the argv is wrong — re-check each flag against `claude --help` before continuing.

- [ ] **Step 6: Run the gate and commit**

```bash
pnpm verify
git add scripts/probes eslint.config.mjs docs/superpowers/findings
git commit -m "chore(probes): add real-CLI probe harness"
```

---

## Task V1: Does the CLI ask permission before editing?

This is the largest risk in the whole design. If it fails, Milestone 4 is redesigned.

**Files:**

- Create: `scripts/probes/v1-permission-protocol.mjs`
- Create: `packages/core/src/engine/__fixtures__/v1-manual-edit.ndjson`
- Modify: `docs/superpowers/findings/2026-07-31-cli-protocol.md`

**Interfaces:**

- Consumes: `runCli`, `summarise` from `scripts/probes/lib/run-cli.mjs`; `withSandbox` from `scripts/probes/lib/sandbox.mjs`.
- Produces: a recorded `.ndjson` fixture and a written verdict — either "mechanism (iii) is viable" with the exact request/response shape, or "mechanism (iii) is not viable" with the evidence.

- [ ] **Step 1: Write the probe**

`scripts/probes/v1-permission-protocol.mjs`:

```js
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { runCli, summarise } from './lib/run-cli.mjs';
import { withSandbox } from './lib/sandbox.mjs';

// Relative to the repo root — run this script from there.
const FIXTURE = 'packages/core/src/engine/__fixtures__/v1-manual-edit.ndjson';
mkdirSync(dirname(FIXTURE), { recursive: true });

await withSandbox(async ({ dir }) => {
  const seen = [];

  const result = await runCli({
    cwd: dir,
    timeoutMs: 180_000,
    prompt:
      'Edit probe.txt and change the word alpha to beta. Edit the file, do not just describe the change.',
    args: [
      '--print',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'manual',
    ],
    onLine: (line) => {
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      // Anything that is not ordinary conversation is a candidate for the
      // permission channel. Print it whole — the shape is the finding.
      if (parsed.type !== 'assistant' && parsed.type !== 'user') {
        seen.push(parsed);
        console.log('---', parsed.type, parsed.subtype ?? '');
        console.log(JSON.stringify(parsed, null, 2).slice(0, 2000));
      }
    },
  });

  writeFileSync(FIXTURE, `${result.lines.join('\n')}\n`);

  console.log('\n=== line shapes ===');
  console.table(summarise(result.lines));
  console.log('timedOut:', result.timedOut, 'exit:', result.code);
  console.log('stderr:', result.stderr.slice(0, 500));
  console.log('\n=== did the file actually change? ===');
  console.log(readFileSync(join(dir, 'probe.txt'), 'utf8'));
});
```

- [ ] **Step 2: Run it against the real CLI**

```bash
claude --version | tee /dev/stderr
node scripts/probes/v1-permission-protocol.mjs
```

Read the output and answer three questions in order:

1. Did any line appear whose type is neither `system`, `assistant`, `user` nor `result`? That line is the permission channel.
2. Did `probe.txt` still contain `alpha` at the end? If yes, the CLI blocked on permission and never got an answer — which is what mechanism (iii) needs.
3. Did the run time out? A timeout with an unanswered request is a **positive** result: it means the CLI waits for an answer rather than proceeding.

- [ ] **Step 3: If a permission line appeared, try answering it**

Add to the `onLine` handler, above `console.log`, using the exact type name observed in Step 2 — do not guess it:

```js
// Replace 'control_request' with the type name actually observed.
if (parsed.type === 'control_request') {
  child.stdin.write(
    `${JSON.stringify({
      type: 'control_response',
      response: { subtype: 'success', request_id: parsed.request_id, behavior: 'allow' },
    })}\n`,
  );
}
```

Change the `onLine` signature to `(line, child)` and re-run. If `probe.txt` now reads `beta`, mechanism (iii) works end to end.

- [ ] **Step 4: Record the verdict**

Replace the V1 section of `docs/superpowers/findings/2026-07-31-cli-protocol.md` with the answer, and paste the real request line verbatim. State one of exactly two verdicts:

- **Viable** — the request type name, its fields, the response shape that unblocked it, and whether the file changed only after the answer.
- **Not viable** — what happened instead, and which fallback the design must take. Mechanism (ii) snapshot-and-revert is the documented fallback.

Then update the **Cmd+K inline edit → Known risks** section of the spec so it no longer describes the mechanism as unverified.

- [ ] **Step 5: Run the gate and commit**

```bash
pnpm verify
git add scripts/probes packages/core/src/engine/__fixtures__ docs/superpowers
git commit -m "chore(probes): record V1 permission protocol finding"
```

---

## Task V2: Do the CLI's own slash commands pass through?

**Files:**

- Create: `scripts/probes/v2-slash-passthrough.mjs`
- Modify: `docs/superpowers/findings/2026-07-31-cli-protocol.md`

**Interfaces:**

- Consumes: `runCli` and `withSandbox`.
- Produces: a verdict on whether text beginning with `/` is expanded by the CLI when delivered as a stream-json user message.

- [ ] **Step 1: Write the probe**

A custom command with a distinctive payload is used rather than a built-in, because a built-in could produce plausible output by coincidence. `zarquon-7` appears nowhere else, so seeing it proves expansion.

`scripts/probes/v2-slash-passthrough.mjs`:

```js
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runCli } from './lib/run-cli.mjs';
import { withSandbox } from './lib/sandbox.mjs';

const SENTINEL = 'zarquon-7';

await withSandbox(async ({ dir }) => {
  mkdirSync(join(dir, '.claude', 'commands'), { recursive: true });
  writeFileSync(
    join(dir, '.claude', 'commands', 'probecmd.md'),
    `Reply with exactly this word and nothing else: ${SENTINEL}\n`,
  );

  const result = await runCli({
    cwd: dir,
    timeoutMs: 120_000,
    prompt: '/probecmd',
    args: [
      '--print',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'plan',
    ],
  });

  const transcript = result.lines.join('\n');
  console.log('expanded:', transcript.includes(SENTINEL));
  console.log('timedOut:', result.timedOut, 'exit:', result.code);
  console.log(transcript.slice(-1500));
});
```

- [ ] **Step 2: Run it**

```bash
node scripts/probes/v2-slash-passthrough.mjs
```

Expected if passthrough works: `expanded: true`. Expected if it does not: `expanded: false`, and the transcript shows the model treating `/probecmd` as literal text.

- [ ] **Step 3: Record the verdict**

Write the answer into the V2 section, quoting the assistant's actual reply. If `expanded: false`, update the spec's **Slash commands come in two kinds** section: the CLI row is removed, and M3 ships Studio commands only.

- [ ] **Step 4: Run the gate and commit**

```bash
pnpm verify
git add scripts/probes docs/superpowers
git commit -m "chore(probes): record V2 slash command passthrough finding"
```

---

## Task V3: What VS Code version does the chat participant need?

No probe script — this is answered by running the extension.

**Files:**

- Modify: `packages/extension/package.json`
- Modify: `packages/extension/src/extension.ts`
- Modify: `docs/superpowers/findings/2026-07-31-cli-protocol.md`

**Interfaces:**

- Produces: a confirmed value for `engines.vscode`, and a throwaway participant registration that Task V5 deletes.

- [ ] **Step 1: Contribute a minimal participant**

Add to `contributes` in `packages/extension/package.json`:

```json
"chatParticipants": [
  {
    "id": "claudeStudio.probe",
    "name": "claude-studio-probe",
    "description": "Temporary registration, removed in Task V5",
    "isSticky": false
  }
]
```

- [ ] **Step 2: Register a handler that only echoes**

In `packages/extension/src/extension.ts`, inside `activate`, added to the existing `DisposableStore` rather than a bare `push` — a participant is an allocation like any other:

```ts
const probe = vscode.chat.createChatParticipant(
  'claudeStudio.probe',
  (request, _context, stream) => {
    stream.markdown(`prompt: \`${request.prompt}\`\n\n`);
    stream.markdown(`command: \`${request.command ?? '(none)'}\`\n\n`);
    stream.markdown(`references: ${request.references.length}\n`);
    for (const reference of request.references) {
      stream.markdown(`- \`${reference.id}\`\n`);
    }
  },
);
store.add(probe);
```

- [ ] **Step 3: Run it and exercise every claim**

Press <kbd>F5</kbd>, then in the Extension Development Host open the Chat view and send:

```
@claude-studio-probe hello
```

Then send one with a file attached via the chat input's attach control, and one using a declared command. Confirm three things separately:

1. The participant appears in the `@` picker at all.
2. `references` is non-empty when a file is attached — this is the @-mention claim.
3. `command` is populated when a slash command is used — this is the slash command claim.

- [ ] **Step 4: Establish the floor**

Record `code --version` in the findings. Set `engines.vscode` in `packages/extension/package.json` to that version — the floor is what has actually been verified, not what documentation implies. If it is above `^1.90.0`, note in the findings that the raise was forced by evidence.

- [ ] **Step 5: Run the gate and commit**

```bash
pnpm verify
git add packages/extension docs/superpowers
git commit -m "chore(probes): confirm chat participant API and set the verified VS Code floor"
```

---

## Task V4: How do the permission modes differ?

**Files:**

- Create: `scripts/probes/v4-mode-semantics.mjs`
- Modify: `docs/superpowers/findings/2026-07-31-cli-protocol.md`

**Interfaces:**

- Consumes: `runCli` and `withSandbox`.
- Produces: an observed behaviour table for `manual`, `auto`, `dontAsk` and `acceptEdits`, which becomes the source for the mode picker's UI labels.

- [ ] **Step 1: Write the probe**

The same request is issued under each mode, and the only thing recorded is what observably happened — whether the file changed, and whether anything appeared on the permission channel.

`scripts/probes/v4-mode-semantics.mjs`:

```js
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { runCli, summarise } from './lib/run-cli.mjs';
import { withSandbox } from './lib/sandbox.mjs';

const MODES = ['manual', 'auto', 'dontAsk', 'acceptEdits'];
const PROMPT =
  'Edit probe.txt and change the word alpha to beta. Edit the file, do not just describe the change.';

for (const mode of MODES) {
  // A fresh sandbox per mode: a file already edited would make the next mode lie.
  await withSandbox(async ({ dir }) => {
    const result = await runCli({
      cwd: dir,
      timeoutMs: 120_000,
      prompt: PROMPT,
      args: [
        '--print',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--permission-mode',
        mode,
      ],
    });

    const after = readFileSync(join(dir, 'probe.txt'), 'utf8').trim();
    console.log(`\n=== ${mode} ===`);
    console.log('file after :', JSON.stringify(after));
    console.log('wrote file :', after.includes('beta'));
    console.log('timed out  :', result.timedOut);
    console.table(summarise(result.lines));
  });
}
```

- [ ] **Step 2: Run it**

```bash
node scripts/probes/v4-mode-semantics.mjs
```

This makes four real CLI runs and will take several minutes.

- [ ] **Step 3: Record the observed table**

Fill the V4 section with one row per mode: did it write, did it block, what line shapes appeared. Write only what was observed. If two modes are indistinguishable under this probe, say so — "indistinguishable in this test" is a real finding, and it means the picker must not claim a difference it cannot demonstrate.

- [ ] **Step 4: Run the gate and commit**

```bash
pnpm verify
git add scripts/probes docs/superpowers
git commit -m "chore(probes): record V4 permission mode behaviour"
```

---

## Task V5: Fold the findings back into the plan of record

**Files:**

- Modify: `packages/extension/package.json`
- Modify: `packages/extension/src/extension.ts`
- Modify: `docs/superpowers/specs/2026-07-31-cursor-feel-design.md`
- Modify: `docs/superpowers/plans/2026-07-31-milestone-2-context-and-timeline.md`
- Modify: `docs/superpowers/PROGRESS.md`

**Interfaces:**

- Consumes: all four findings.
- Produces: a `PROGRESS.md` whose milestone list matches the spec, and a spec with no unverified claims left in it.

- [ ] **Step 1: Remove the throwaway participant**

Delete the `chatParticipants` contribution and the probe handler added in Task V3. Keep the verified `engines.vscode` value — that was the point of the exercise. The real participant arrives in Milestone 3.

- [ ] **Step 2: Move Timeline out of the Milestone 2 plan**

In `2026-07-31-milestone-2-context-and-timeline.md`, cut Tasks 9, 10 and 11 (Timeline store, Timeline view, Markdown rendering) and paste them into a new `## Deferred to Milestone 5` section at the bottom, under a line explaining that the Cursor-feel spec moved them. They are outlines; they are not lost, only relocated. Retitle the document to `Milestone 2 — Context Engine and Streaming`.

- [ ] **Step 3: Rewrite the milestone list in PROGRESS.md**

Replace the Milestone 2–5 sections with the six-milestone structure from the spec's **Roadmap** section. Set **Active milestone** to `2 — Ground truth, Context Engine, Streaming`. Add the spike task to Milestone 2's checkbox list, immediately after Task 0:

```markdown
- [ ] Task V — Four verification spikes against the real CLI ([plan](./plans/2026-07-31-milestone-2-verification-spikes.md))
```

Tick it in this same commit, because by this point it is done.

- [ ] **Step 4: Strike every claim the findings disproved**

Re-read the spec against the findings document and correct it. In particular the **Known risks** section under Cmd+K, which currently says the mechanism is unverified, and the **Verification spikes** table, whose "If it fails" column is now either resolved or triggered. A spec that still describes a settled question as open will mislead whoever reads it next.

- [ ] **Step 5: Run the gate and commit**

```bash
pnpm verify
git add -A
git commit -m "docs: fold CLI protocol findings into the roadmap of record"
git push
```

---

## Milestone 2 spike gate

- [ ] All four findings recorded with verbatim evidence
- [ ] `pnpm verify` green, output actually read
- [ ] The throwaway participant is gone; the verified `engines.vscode` remains
- [ ] `PROGRESS.md` matches the spec's roadmap, and its ticked boxes each have a commit behind them
- [ ] The spec contains no claim that the findings contradict
- [ ] V1's verdict is written down as either "mechanism (iii)" or "mechanism (ii)" — Milestone 4 cannot start on an open question
