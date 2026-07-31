/**
 * Probes whether the configured Claude Code CLI actually exists.
 *
 * Checked once at activation and surfaced in the UI, because "nothing happens
 * when I press send" is the worst possible failure mode for an engine the
 * extension does not own.
 */

import { type IProcessRunner } from '@claude-studio/core';
import { type EngineAvailability, type ILogger } from '@claude-studio/shared';

export interface ProbeOptions {
  readonly processRunner: IProcessRunner;
  readonly executable: string;
  readonly cwd: string;
  readonly logger: ILogger;
  readonly timeoutMs?: number;
}

export async function probeEngine({
  processRunner,
  executable,
  cwd,
  logger,
  timeoutMs = 10_000,
}: ProbeOptions): Promise<EngineAvailability> {
  let stdout = '';
  let handle;
  try {
    handle = processRunner.spawn({ executable, args: ['--version'], cwd });
  } catch (error) {
    return {
      available: false,
      executable,
      problem: error instanceof Error ? error.message : String(error),
    };
  }

  const collector = handle.onStdout((chunk) => {
    stdout += chunk;
  });
  const timer = setTimeout(() => {
    handle.kill('SIGKILL');
  }, timeoutMs);

  try {
    const exit = await handle.exited;
    const version = stdout.trim();
    if (exit.code === 0 && version !== '') {
      logger.info('Claude Code CLI detected', { executable, version });
      return { available: true, executable, version };
    }
    return {
      available: false,
      executable,
      problem: `'${executable} --version' exited with code ${String(exit.code ?? 'null')}`,
    };
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    logger.warn('Claude Code CLI probe failed', { executable, problem });
    return { available: false, executable, problem };
  } finally {
    clearTimeout(timer);
    collector.dispose();
    handle.dispose();
  }
}
