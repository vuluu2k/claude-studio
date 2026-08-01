/**
 * V8 — the assembled engine against the real CLI.
 *
 * V6 and V7 drove the CLI by hand. The unit tests drive `CliClaudeEngine`
 * against `FakeProcessRunner`. Neither proves the two agree: a passing fake
 * shows the code matches the assumption, not that the assumption matches
 * `claude`. This runs the real engine, with the real process runner, against
 * the real CLI, and checks the file on disk afterwards.
 *
 * Run from the repo root after `pnpm build`.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CliClaudeEngine,
  NodeProcessRunner,
  createEngineConfig,
} from '../../packages/core/dist/index.js';
import { createIdGenerator, systemClock } from '../../packages/shared/dist/index.js';

import { withSandbox } from './lib/sandbox.mjs';

const PROMPT =
  'Edit probe.txt and change the word alpha to beta. Edit the file, do not just describe the change.';

async function run({ dir, answer, label }) {
  const asked = [];
  const engine = new CliClaudeEngine({
    processRunner: new NodeProcessRunner(),
    clock: systemClock,
    ids: createIdGenerator(),
    getConfig: () => createEngineConfig(dir),
    permissionBroker: (request) => {
      asked.push({ tool: request.toolName, input: request.input });
      return Promise.resolve(answer(request));
    },
  });

  const engineRun = engine.edit({ prompt: PROMPT });
  const kinds = [];
  for await (const event of engineRun.events) {
    kinds.push(event.kind);
  }
  await engineRun.completed;
  engine.dispose();

  const after = readFileSync(join(dir, 'probe.txt'), 'utf8');
  console.log(`\n--- ${label}`);
  console.log('requests :', JSON.stringify(asked.map((a) => a.tool)));
  console.log('edit seen:', asked[0]?.input?.new_string ?? '(none)');
  console.log('file     :', JSON.stringify(after));
  console.log('raw events:', kinds.filter((kind) => kind === 'raw').length);
  return { asked, after };
}

await withSandbox(async ({ dir }) => {
  const allowed = await run({
    dir,
    label: 'accept',
    answer: () => ({ behavior: 'allow' }),
  });
  console.log(
    'VERDICT  :',
    allowed.asked.length > 0 && allowed.after.includes('beta')
      ? 'the engine asked, and allow applied the edit'
      : 'FAILED — the assembled engine does not match the hand-driven probe',
  );
});

await withSandbox(async ({ dir }) => {
  const denied = await run({
    dir,
    label: 'reject',
    answer: () => ({
      behavior: 'deny',
      message: 'The user reviewed this change and chose not to apply it.',
    }),
  });
  console.log(
    'VERDICT  :',
    denied.asked.length > 0 && !denied.after.includes('beta')
      ? 'deny left the file untouched'
      : 'FAILED — a rejected edit still landed',
  );
});
