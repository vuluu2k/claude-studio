/**
 * Which session the next prompt should continue.
 *
 * Without this the sidebar starts a brand-new CLI session for every message,
 * so a follow-up like "what about the other one?" reaches a model that has
 * never seen the first question — and every turn pays full process startup and
 * re-sends its context from scratch.
 *
 * Pure, because the rules about which sessions are safe to resume are the part
 * worth pinning down.
 */

import type { TaskSnapshot } from '@claude-studio/shared';

/**
 * A cancelled run was killed mid-turn. Its session may hold a half-finished
 * exchange, and resuming into that asks the model to continue something the
 * user explicitly stopped. A failed run is different: the conversation still
 * happened, and the error is often exactly what the next question is about.
 */
const UNSAFE_TO_RESUME = new Set<TaskSnapshot['state']>(['cancelled']);

/**
 * @param since Ignore anything older. "New chat" sets this to now, which is
 * what makes the button mean what it says: without it the next message would
 * quietly resume the conversation the user just asked to leave.
 */
export function resumableSessionId(tasks: readonly TaskSnapshot[], since = 0): string | undefined {
  return [...tasks]
    .filter(
      (task) =>
        task.sessionId !== undefined &&
        task.sessionId !== '' &&
        task.updatedAt >= since &&
        !UNSAFE_TO_RESUME.has(task.state),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]?.sessionId;
}
