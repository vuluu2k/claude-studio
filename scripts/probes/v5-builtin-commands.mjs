/**
 * V5 — which built-in slash commands survive the print path?
 *
 * The composer advertises a list of built-in commands. Most of what a Claude
 * Code user knows from the terminal is TUI-only and answers "isn't available in
 * this environment" when reached through `claude -p`, so the list has to be
 * measured. Run this after a CLI upgrade and reconcile
 * `packages/extension/src/chat/builtin-commands.ts` with the output.
 *
 * Two failure shapes to keep apart, because they look alike in a summary but
 * mean different things:
 *   - "/x isn't available in this environment" — exists, refused here.
 *   - "Unknown command: /x"                    — does not exist at all.
 * Both mean "do not advertise". The first version of this probe only matched
 * the first shape and reported `/todos` and `/pr-comments` as usable.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { withSandbox } from './lib/sandbox.mjs';

const run = promisify(execFile);

const CANDIDATES = [
  'help', 'cost', 'context', 'status', 'todos', 'usage', 'model', 'config',
  'permissions', 'mcp', 'memory', 'agents', 'doctor', 'release-notes',
  'privacy-settings', 'export', 'resume', 'clear', 'vim', 'terminal-setup',
  'login', 'logout', 'ide', 'statusline', 'hooks', 'bug', 'add-dir',
  'output-style', 'rewind', 'sandbox', 'skills', 'plugin', 'upgrade',
  'feedback', 'compact', 'init', 'review', 'pr-comments',
];

const REFUSED = /isn't available in this environment|Unknown (slash )?command/i;

async function probe(name, cwd) {
  try {
    const { stdout } = await run('claude', ['-p', `/${name}`, '--output-format', 'json'], {
      cwd,
      timeout: 60_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, DISABLE_OMC: '1' },
    });
    const parsed = JSON.parse(stdout);
    const result = String(parsed.result ?? '');
    return { name, usable: !REFUSED.test(result), sample: result.slice(0, 80).replace(/\n/g, ' ') };
  } catch (error) {
    return { name, usable: false, sample: `ERROR ${String(error).slice(0, 70)}` };
  }
}

await withSandbox(async ({ dir }) => {
  const results = [];
  for (const name of CANDIDATES) {
    results.push(await probe(name, dir));
  }
  for (const result of results) {
    console.log(`${result.usable ? 'OK  ' : 'no  '} /${result.name.padEnd(18)} ${result.sample}`);
  }
  console.log(`\nusable: ${results.filter((r) => r.usable).map((r) => r.name).join(' ')}`);
});
