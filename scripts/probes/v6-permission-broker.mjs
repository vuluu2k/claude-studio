/**
 * V6 — does the permission broker (mechanism iii) actually exist?
 *
 * V1 concluded it does not. That conclusion was wrong, and the way it was wrong
 * is worth stating: V1 ran `--permission-mode manual` and observed that no
 * `control_request` line ever arrived. But it never passed the flag that asks
 * for the channel. Absence of a channel you did not request is not evidence
 * that the channel does not exist.
 *
 * `@anthropic-ai/claude-agent-sdk` 0.3.220 — Anthropic's own SDK, which spawns
 * this same CLI — pushes `--permission-prompt-tool stdio` whenever a
 * `canUseTool` callback is supplied, and then answers `control_request` lines
 * of subtype `can_use_tool` with a `control_response`. The flag is absent from
 * `claude --help`, which is why it was ruled out.
 *
 * This probe asks the real CLI to edit a file and answers the request with
 * allow. Two things decide the verdict:
 *   1. does a `control_request` / `can_use_tool` line arrive at all?
 *   2. after answering allow, is the file actually modified — without the model
 *      being told the edit failed?
 *
 * If both hold, Cursor's accept/reject prompt is reachable directly, and
 * mechanism (iv)'s documented cost — the model receives `is_error: true` and
 * reasons about a failure that did not happen — is avoidable.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { runCli, summarise } from './lib/run-cli.mjs';
import { withSandbox } from './lib/sandbox.mjs';

const PROMPT =
  'Edit probe.txt and change the word alpha to beta. Edit the file, do not just describe the change.';

await withSandbox(async ({ dir }) => {
  const requests = [];
  let answered = 0;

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
      // `manual` is essential, and leaving it out made the first run of this
      // probe meaningless: under the default mode the CLI simply performed the
      // edit, so it never needed to ask anyone and the absence of a
      // `control_request` proved nothing. The broker can only be observed when
      // something would otherwise block.
      '--permission-mode',
      'manual',
      // The flag under test. Undocumented in --help; taken from the SDK bundle.
      '--permission-prompt-tool',
      'stdio',
    ],
    onLine: (line, child) => {
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      if (parsed.type !== 'control_request') {
        return;
      }
      requests.push({
        subtype: parsed.request?.subtype,
        tool: parsed.request?.tool_name,
        input: parsed.request?.input,
      });
      if (parsed.request?.subtype !== 'can_use_tool') {
        return;
      }
      // Answer exactly as the SDK does.
      child.stdin.write(
        `${JSON.stringify({
          type: 'control_response',
          response: {
            subtype: 'success',
            request_id: parsed.request_id,
            response: { behavior: 'allow', updatedInput: parsed.request.input },
          },
        })}\n`,
      );
      answered += 1;
    },
  });

  const after = readFileSync(join(dir, 'probe.txt'), 'utf8');

  console.log('line types:', summarise(result.lines));
  console.log('control requests:', JSON.stringify(requests, null, 2));
  console.log('answered      :', answered);
  console.log('file after    :', JSON.stringify(after));
  console.log(
    'VERDICT       :',
    requests.length === 0
      ? 'no broker — V1 stands'
      : after.includes('beta')
        ? 'BROKER EXISTS and allow applied the edit'
        : 'broker exists but the edit did not land',
  );
});
