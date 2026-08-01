import { describe, expect, it, vi } from 'vitest';

import { safeRegister } from './safe-register.js';

function recordingLogger(): { logger: Parameters<typeof safeRegister>[1]; errors: string[] } {
  const errors: string[] = [];
  const logger = {
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: (message: string) => {
      errors.push(message);
    },
    setLevel: vi.fn(),
    child: () => logger,
  } as unknown as Parameters<typeof safeRegister>[1];
  return { logger, errors };
}

describe('safeRegister', () => {
  it('returns the real disposable when registration succeeds', () => {
    const { logger } = recordingLogger();
    const dispose = vi.fn();

    const result = safeRegister('feature', logger, () => ({ dispose }));
    result.dispose();

    expect(dispose).toHaveBeenCalledOnce();
  });

  it('does not throw when registration fails', () => {
    const { logger } = recordingLogger();

    expect(() =>
      safeRegister('feature', logger, () => {
        throw new Error('vscode.chat is unavailable');
      }),
    ).not.toThrow();
  });

  it('names the feature and the reason, so a failed F5 says which part broke', () => {
    const { logger, errors } = recordingLogger();

    safeRegister('chat participant', logger, () => {
      throw new Error('boom');
    });

    expect(errors[0]).toContain('chat participant');
  });

  it('returns a disposable that is safe to dispose after a failure', () => {
    const { logger } = recordingLogger();

    const result = safeRegister('feature', logger, () => {
      throw new Error('boom');
    });

    expect(() => {
      result.dispose();
    }).not.toThrow();
  });

  it('lets a non-Error throw through to the log without crashing', () => {
    const { logger, errors } = recordingLogger();

    safeRegister('feature', logger, () => {
      // The point of this test is the path where something throws a non-Error.
      // That is legal JavaScript and therefore reachable from a VS Code API.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw 'a string, because JavaScript';
    });

    expect(errors).toHaveLength(1);
  });
});
