/**
 * The plan-confirmation gate.
 *
 * `waiting` has existed in the task state machine since Milestone 1 with
 * nothing driving it. This is what drives it: a write-shaped task runs read-only
 * first, parks in `waiting` holding its plan, and only proceeds once a human
 * says so.
 *
 * Pure — no `vscode`, no engine. It holds promises and resolves them, which is
 * what makes the interesting behaviour (cancel while waiting, dispose with
 * plans outstanding) testable without an editor.
 */

import { type IDisposable } from '@claude-studio/shared';

export interface PendingPlan {
  readonly taskId: string;
  readonly plan: string;
}

export type PlanVerdict = 'confirmed' | 'cancelled';

export class PlanGate implements IDisposable {
  readonly #pending = new Map<string, (verdict: PlanVerdict) => void>();
  readonly #plans = new Map<string, string>();
  readonly #listeners = new Set<(plans: readonly PendingPlan[]) => void>();

  /** Fires whenever the pending set changes, so a surface can redraw. */
  onDidChange(listener: (plans: readonly PendingPlan[]) => void): IDisposable {
    this.#listeners.add(listener);
    return {
      dispose: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  pending(): readonly PendingPlan[] {
    return [...this.#plans.entries()].map(([taskId, plan]) => ({ taskId, plan }));
  }

  /**
   * Parks a task until someone rules on its plan.
   *
   * A second request for the same task cancels the first: the plan it was
   * holding is stale, and leaving both outstanding would let a user confirm a
   * plan that has already been superseded.
   */
  request(taskId: string, plan: string): Promise<PlanVerdict> {
    this.#pending.get(taskId)?.('cancelled');

    return new Promise<PlanVerdict>((resolve) => {
      this.#pending.set(taskId, resolve);
      this.#plans.set(taskId, plan);
      this.#notify();
    });
  }

  confirm(taskId: string): void {
    this.#settle(taskId, 'confirmed');
  }

  cancel(taskId: string): void {
    this.#settle(taskId, 'cancelled');
  }

  /** Cancels everything outstanding. Nothing may be left hanging on shutdown. */
  dispose(): void {
    for (const taskId of [...this.#pending.keys()]) {
      this.#settle(taskId, 'cancelled');
    }
    this.#listeners.clear();
  }

  #settle(taskId: string, verdict: PlanVerdict): void {
    const resolve = this.#pending.get(taskId);
    if (resolve === undefined) {
      return;
    }
    this.#pending.delete(taskId);
    this.#plans.delete(taskId);
    resolve(verdict);
    this.#notify();
  }

  #notify(): void {
    const plans = this.pending();
    for (const listener of this.#listeners) {
      listener(plans);
    }
  }
}
