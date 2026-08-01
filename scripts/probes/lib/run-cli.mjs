import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/**
 * Spawns the real CLI with stream-json in both directions and captures every
 * stdout line. stdin is deliberately left open so a probe can answer a
 * mid-run request; the timeout is the only thing that ends a stuck process.
 */
export function runCli({ args, prompt, cwd, timeoutMs = 120_000, onLine, stopOnResult = true }) {
  const child = spawn('claude', args, {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    // A probe must record the CLI, not this machine. Ambient plugin hooks
    // inject system/hook_* lines that would contaminate the fixture and
    // mislead every other machine that replays it.
    env: { ...process.env, DISABLE_OMC: '1' },
  });
  const lines = [];
  let stderr = '';
  let finish = () => {};

  createInterface({ input: child.stdout }).on('line', (line) => {
    lines.push(line);
    onLine?.(line, child);
    // stdin stays open so a probe can answer mid-run, so the CLI never exits
    // on its own. `result` is the end of the turn — stop there or every probe
    // pays the full timeout.
    if (stopOnResult && line.includes('"result"')) {
      setTimeout(finish, 500);
    }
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
    finish = () => {
      clearTimeout(timer);
      child.kill('SIGTERM');
      resolve({ lines, stderr, code: null, timedOut: false });
    };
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
