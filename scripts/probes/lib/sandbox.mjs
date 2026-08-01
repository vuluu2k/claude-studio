import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Runs `fn` inside a throwaway git repository. Probes must never touch the
 * user's workspace: several of them ask the CLI to edit files on purpose.
 */
export async function withSandbox(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'claude-studio-probe-'));
  try {
    writeFileSync(join(dir, 'probe.txt'), 'the value is alpha\n');
    const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
    git('init', '-q');
    git('config', 'user.email', 'probe@example.com');
    git('config', 'user.name', 'Probe');
    git('add', '.');
    git('commit', '-qm', 'probe fixture');
    return await fn({ dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
