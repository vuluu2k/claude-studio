/**
 * Which view the sidebar should open on.
 *
 * The spec calls this progressive disclosure, and it is the mitigation for a
 * risk taken deliberately: keeping every workspace surface while wanting the
 * product to feel like Cursor. Ten views in a switcher is a menu; opening on
 * the one that needs an answer is a product.
 *
 * Pure, so the ordering is a table anyone can read rather than a chain of `if`s
 * buried in a component.
 */

import type { SidebarViewId, TaskSnapshot } from '@claude-studio/shared';

export interface DisclosureInput {
  readonly reviewPending: number;
  readonly tasks: readonly TaskSnapshot[];
  /** What the user last chose. Their choice outranks every rule below. */
  readonly userSelected?: SidebarViewId;
}

/** States that mean a task is mid-flight rather than finished. */
const ACTIVE_TASK_STATES = new Set(['planning', 'waiting', 'running', 'reviewing']);

export function preferredView(input: DisclosureInput): SidebarViewId {
  // An explicit choice is never overridden. A sidebar that jumps away from
  // where someone navigated is not helpful, it is rude.
  if (input.userSelected !== undefined) {
    return input.userSelected;
  }

  // Edits awaiting a decision block everything else: nothing else the user
  // could do matters more than files that are about to change.
  if (input.reviewPending > 0) {
    return 'review';
  }

  if (input.tasks.some((task) => ACTIVE_TASK_STATES.has(task.state))) {
    return 'tasks';
  }

  return 'chat';
}
