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
      timeoutMs: 150_000,
      prompt: PROMPT,
      args: [
        '--print',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--strict-mcp-config',
        '--permission-mode',
        mode,
      ],
    });

    const after = readFileSync(join(dir, 'probe.txt'), 'utf8').trim();
    // V1 established that system/init.permissionMode does not reflect the flag,
    // so the only trustworthy signals are what changed and what was refused.
    let reportedMode = '(none)';
    let deniedMessage = '';
    for (const line of result.lines) {
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (parsed.type === 'system' && parsed.subtype === 'init') {
        reportedMode = String(parsed.permissionMode);
      }
      for (const block of parsed.message?.content ?? []) {
        if (block.type === 'tool_result' && block.is_error) {
          deniedMessage = String(block.content).slice(0, 120);
        }
      }
    }

    console.log(`\n=== ${mode} ===`);
    console.log('wrote file    :', after.includes('beta'));
    console.log('file after    :', JSON.stringify(after));
    console.log('init reported :', reportedMode);
    console.log('denied with   :', deniedMessage || '(nothing denied)');
    console.log('timed out     :', result.timedOut);
    console.table(summarise(result.lines));
  });
}
