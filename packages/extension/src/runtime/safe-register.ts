import { type ILogger } from '@claude-studio/shared';
// Type-only, and written in the fully erased form on purpose: the mixed
// `import { type X }` syntax still emits a runtime import of 'vscode', which
// does not exist under vitest and would make this file untestable.
import type { Disposable } from 'vscode';

/**
 * Registers a feature without letting it take activation down with it.
 *
 * Activation is all-or-nothing by default: one constructor throwing means
 * `createRuntime` throws, VS Code reports "extension activation failed", and the
 * user sees nothing at all — no sidebar, no commands, and no clue which part
 * broke.
 *
 * That matters most for features standing on assumptions this project has not
 * yet tested in a real window. Losing the chat participant should cost the chat
 * participant, not the editor integration next to it.
 *
 * The failure is logged loudly rather than swallowed. A feature that silently
 * did not register is worse than one that visibly failed.
 */
export function safeRegister(
  name: string,
  logger: ILogger,
  register: () => Disposable,
): Disposable {
  try {
    return register();
  } catch (error) {
    logger.error(`failed to register '${name}' — the rest of Claude Studio is still active`, {
      feature: name,
      reason: error instanceof Error ? error.message : String(error),
    });
    return { dispose: () => undefined };
  }
}
