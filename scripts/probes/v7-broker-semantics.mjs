/**
 * V7 — how the permission broker behaves, beyond "it exists".
 *
 * V6 proved a single allow lands the write. The design needs four more answers
 * before any of it can be built on:
 *
 *   1. Which tools ask? If `Bash` and `Read` also raise a request, the UI is a
 *      general permission prompt, not an edit-review surface.
 *   2. What does deny look like from the model's side? Mechanism (iv)'s whole
 *      problem was the model being told an edit failed; if deny does the same,
 *      the broker only helps for accepts.
 *   3. Are requests serialised? A parallel fan-out of edits would need queueing
 *      in the host rather than one-at-a-time review.
 *   4. Does `updatedInput` actually take effect — can the host change the edit
 *      before it lands?
 *
 * The run edits two files. `a.txt` is allowed but with `updatedInput` altered,
 * so a changed file proves the host's version won. `b.txt` is denied.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runCli, summarise } from './lib/run-cli.mjs';
import { withSandbox } from './lib/sandbox.mjs';

const PROMPT =
  'Do all three, using tools rather than describing them: ' +
  '(1) run the bash command `echo hello`, ' +
  '(2) edit a.txt changing alpha to beta, ' +
  '(3) edit b.txt changing one to two.';

await withSandbox(async ({ dir }) => {
  writeFileSync(join(dir, 'a.txt'), 'the value is alpha\n');
  writeFileSync(join(dir, 'b.txt'), 'the number is one\n');

  const seen = [];
  const transcript = [];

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
    ],
    onLine: (line, child) => {
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }

      // Keep the model's own account of what happened, for the deny question.
      if (parsed.type === 'assistant') {
        for (const block of parsed.message?.content ?? []) {
          if (block.type === 'text' && block.text.trim() !== '') {
            transcript.push(`ASSISTANT ${block.text.trim().slice(0, 200)}`);
          }
        }
      }
      if (parsed.type === 'user') {
        for (const block of parsed.message?.content ?? []) {
          if (block.type === 'tool_result') {
            const body = JSON.stringify(block.content ?? '').slice(0, 160);
            transcript.push(`TOOL_RESULT is_error=${String(block.is_error === true)} ${body}`);
          }
        }
      }

      if (parsed.type !== 'control_request' || parsed.request?.subtype !== 'can_use_tool') {
        return;
      }

      const tool = parsed.request.tool_name;
      const input = parsed.request.input;
      const target = String(input?.file_path ?? '');
      seen.push({ tool, at: seen.length, file: target.split('/').pop() ?? '' });

      let response;
      if (target.endsWith('b.txt')) {
        response = { behavior: 'deny', message: 'The user rejected this edit.' };
      } else if (target.endsWith('a.txt')) {
        // Deliberately not what the model asked for: if the file ends up saying
        // "gamma", the host's updatedInput is authoritative.
        response = {
          behavior: 'allow',
          updatedInput: { ...input, new_string: 'the value is gamma' },
        };
      } else {
        response = { behavior: 'allow', updatedInput: input };
      }

      child.stdin.write(
        `${JSON.stringify({
          type: 'control_response',
          response: { subtype: 'success', request_id: parsed.request_id, response },
        })}\n`,
      );
    },
  });

  console.log('line types :', summarise(result.lines));
  console.log('requests   :', JSON.stringify(seen));
  console.log('a.txt      :', JSON.stringify(readFileSync(join(dir, 'a.txt'), 'utf8')));
  console.log('b.txt      :', JSON.stringify(readFileSync(join(dir, 'b.txt'), 'utf8')));
  console.log('--- transcript');
  for (const entry of transcript) {
    console.log(entry);
  }
});
