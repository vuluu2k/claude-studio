import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runCli } from './lib/run-cli.mjs';
import { withSandbox } from './lib/sandbox.mjs';

// A word that appears nowhere else, so seeing it proves expansion rather than
// a plausible coincidence from the model.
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
      // NOT --bare: V1 established that it skips auth resolution.
      '--strict-mcp-config',
      '--permission-mode',
      'plan',
    ],
  });

  const transcript = result.lines.join('\n');
  console.log('expanded:', transcript.includes(SENTINEL));
  console.log('timedOut:', result.timedOut, 'exit:', result.code);
  console.log('\n=== assistant text ===');
  for (const line of result.lines) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed.type === 'assistant') {
      for (const block of parsed.message?.content ?? []) {
        if (block.type === 'text' && block.text.trim()) console.log(block.text.slice(0, 500));
      }
    }
    if (parsed.type === 'result') {
      console.log('RESULT is_error:', parsed.is_error, '|', String(parsed.result).slice(0, 300));
    }
  }
});
