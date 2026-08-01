/**
 * End-to-end smoke test against the real Claude Code CLI.
 *
 * The unit suite drives the engine through FakeProcessRunner, which proves the
 * code matches our assumption about the wire format — not that the assumption
 * matches `claude`. This closes that gap. Run it after any change to the
 * translation layer (`cli-args`, `ndjson`, `stream-mapper`).
 *
 *   pnpm build && node scripts/smoke.mjs
 */

import {
  CliClaudeEngine,
  NodeProcessRunner,
  createEngineConfig,
} from '../packages/core/dist/index.js';
import { createIdGenerator, systemClock, nullLogger } from '../packages/shared/dist/index.js';

const engine = new CliClaudeEngine({
  processRunner: new NodeProcessRunner(),
  clock: systemClock,
  ids: createIdGenerator(),
  logger: nullLogger,
  getConfig: () => createEngineConfig(process.cwd(), { model: 'sonnet' }),
});

const run = engine.plan({ prompt: 'Reply with exactly: ready. Do not use any tools.' });

// `events` is an AsyncIterable, so drain it concurrently with `completed`.
const kinds = new Map();
const drained = (async () => {
  for await (const event of run.events) {
    kinds.set(event.kind, (kinds.get(event.kind) ?? 0) + 1);
  }
})();

const summary = await run.completed;
await drained;

const deltas = kinds.get('text_delta') ?? 0;
const malformed = kinds.get('malformed') ?? 0;

console.log('event kinds :', Object.fromEntries(kinds));
console.log('outcome     :', summary.outcome);
console.log('text_delta  :', deltas);
console.log('malformed   :', malformed);

const failures = [];
if (summary.outcome !== 'success') failures.push(`outcome was ${summary.outcome}`);
if (deltas === 0) failures.push('no text_delta events — --include-partial-messages is not landing');
if (malformed > 0) failures.push(`${malformed} malformed line(s) — the wire format moved`);

if (failures.length > 0) {
  console.error('\nSMOKE FAILED:');
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('\nSMOKE OK');
