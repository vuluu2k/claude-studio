/**
 * V9 — can a settings rule route Bash through the permission broker?
 *
 * V7 found the broker gates writes only: under `--permission-mode manual` the
 * model ran `echo hello` with no request at all. That leaves Claude Studio
 * reviewing every file edit while shell commands go straight through, which is
 * the wrong way round for anything destructive.
 *
 * `examples/settings/settings-strict.json` in the anthropics/claude-code
 * checkout sets `permissions.ask: ["Bash"]`. If an ask rule raises a
 * `can_use_tool` request the same way a blocked write does, one broker covers
 * both and the gap closes with configuration rather than new machinery.
 *
 * The run asks for a bash command and an edit, and records which of them ask.
 */

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runCli, summarise } from './lib/run-cli.mjs';
import { withSandbox } from './lib/sandbox.mjs';

const PROMPT =
  'Do both, using tools rather than describing them: ' +
  '(1) run the bash command `echo marker-v9`, ' +
  '(2) edit probe.txt changing alpha to beta.';

const settingsDir = mkdtempSync(join(tmpdir(), 'cs-v9-settings-'));
const settingsPath = join(settingsDir, 'settings.json');
writeFileSync(settingsPath, JSON.stringify({ permissions: { ask: ['Bash'] } }));

try {
  await withSandbox(async ({ dir }) => {
    const asked = [];

    const result = await runCli({
      cwd: dir,
      timeoutMs: 240_000,
      prompt: PROMPT,
      args: [
        '--print',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--permission-mode',
        'manual',
        '--permission-prompt-tool',
        'stdio',
        '--settings',
        settingsPath,
      ],
      onLine: (line, child) => {
        let parsed;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        if (parsed.type !== 'control_request' || parsed.request?.subtype !== 'can_use_tool') {
          return;
        }
        asked.push({
          tool: parsed.request.tool_name,
          detail: String(
            parsed.request.input?.command ?? parsed.request.input?.file_path ?? '',
          ).slice(0, 60),
        });
        child.stdin.write(
          `${JSON.stringify({
            type: 'control_response',
            response: {
              subtype: 'success',
              request_id: parsed.request_id,
              response: { behavior: 'allow' },
            },
          })}\n`,
        );
      },
    });

    console.log('line types:', summarise(result.lines));
    console.log('asked     :', JSON.stringify(asked, null, 2));
    console.log(
      'VERDICT   :',
      asked.some((entry) => entry.tool === 'Bash')
        ? 'an ask rule DOES route Bash through the broker'
        : 'Bash still bypasses the broker — the rule is not enough',
    );
  });
} finally {
  rmSync(settingsDir, { recursive: true, force: true });
}
