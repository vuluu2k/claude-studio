import { describe, expect, it } from 'vitest';

import { NodeProcessRunner } from './node-process-runner.js';

/**
 * These spawn a real process, deliberately: the whole point of `unsetEnv` is
 * what the *child* sees, and a fake runner would only prove that the option was
 * passed along. `node -p` is the smallest thing that can report its own
 * environment back.
 */
async function envSeenByChild(
  expression: string,
  spec: { readonly env?: Record<string, string>; readonly unsetEnv?: readonly string[] },
): Promise<string> {
  const handle = new NodeProcessRunner().spawn({
    executable: process.execPath,
    args: ['-p', expression],
    cwd: process.cwd(),
    ...spec,
  });
  let out = '';
  handle.onStdout((chunk) => {
    out += chunk;
  });
  await handle.exited;
  handle.dispose();
  return out.trim();
}

describe('NodeProcessRunner environment', () => {
  it('hides a variable the caller asked to unset', async () => {
    process.env['CS_PROBE_KEY'] = 'secret';
    try {
      const seen = await envSeenByChild('String(process.env.CS_PROBE_KEY)', {
        unsetEnv: ['CS_PROBE_KEY'],
      });

      // `undefined`, not an empty string: the CLI distinguishes the two when
      // deciding whether an API key is configured.
      expect(seen).toBe('undefined');
    } finally {
      delete process.env['CS_PROBE_KEY'];
    }
  });

  it('still passes the rest of the environment through', async () => {
    process.env['CS_PROBE_KEEP'] = 'kept';
    process.env['CS_PROBE_DROP'] = 'dropped';
    try {
      const seen = await envSeenByChild('String(process.env.CS_PROBE_KEEP)', {
        unsetEnv: ['CS_PROBE_DROP'],
      });

      expect(seen).toBe('kept');
    } finally {
      delete process.env['CS_PROBE_KEEP'];
      delete process.env['CS_PROBE_DROP'];
    }
  });

  it('lets unsetEnv win over an addition of the same name', async () => {
    const seen = await envSeenByChild('String(process.env.CS_PROBE_CONFLICT)', {
      env: { CS_PROBE_CONFLICT: 'added' },
      unsetEnv: ['CS_PROBE_CONFLICT'],
    });

    expect(seen).toBe('undefined');
  });

  it('adds what it was given when nothing is unset', async () => {
    const seen = await envSeenByChild('String(process.env.CS_PROBE_ADDED)', {
      env: { CS_PROBE_ADDED: 'here' },
    });

    expect(seen).toBe('here');
  });
});
