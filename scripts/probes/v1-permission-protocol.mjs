import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { runCli, summarise } from './lib/run-cli.mjs';
import { withSandbox } from './lib/sandbox.mjs';

// Relative to the repo root — run this script from there.
const FIXTURE = 'packages/core/src/engine/__fixtures__/v1-manual-edit.ndjson';
mkdirSync(dirname(FIXTURE), { recursive: true });

const PROMPT =
  'Edit probe.txt and change the word alpha to beta. Edit the file, do not just describe the change.';

await withSandbox(async ({ dir }) => {
  const unusual = [];

  const result = await runCli({
    cwd: dir,
    timeoutMs: 180_000,
    prompt: PROMPT,
    args: [
      '--print',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      // NOT --bare: it skips auth resolution and the run dies with
      // "Not logged in". Hook noise is the lesser evil; stream-mapper already
      // turns unknown line types into `raw` events.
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
      if (!['assistant', 'user', 'system', 'result'].includes(parsed.type)) {
        unusual.push(parsed);
        console.log('--- UNUSUAL:', parsed.type, parsed.subtype ?? '');
        console.log(JSON.stringify(parsed, null, 2).slice(0, 1500));
      }
    },
  });

  writeFileSync(FIXTURE, `${result.lines.join('\n')}\n`);

  console.log('\n=== line shapes ===');
  console.table(summarise(result.lines));
  console.log('unusual line types:', unusual.length);
  console.log('timedOut:', result.timedOut, 'exit:', result.code);
  if (result.stderr) console.log('stderr:', result.stderr.slice(0, 400));
  console.log('\n=== did the file actually change? ===');
  console.log(JSON.stringify(readFileSync(join(dir, 'probe.txt'), 'utf8')));
});
