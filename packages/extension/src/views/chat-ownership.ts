/**
 * Which conversation a run belongs to.
 *
 * Once chats can sit side by side, "what is happening" stops being a single
 * answer. The task queue and the broadcaster are still one of each — that is
 * right, the engine's concurrency is a property of the machine, not of a tab —
 * so the split has to happen at the point of display, and it needs a record of
 * who started what.
 *
 * Unclaimed tasks are the interesting case. A run started from the command
 * palette or a keybinding has no chat behind it, and dropping those would make
 * `Claude: Ask` produce silence. One host is nominated to adopt them.
 *
 * Pure and tiny on purpose: getting this wrong shows a user someone else's
 * conversation, so it should be readable in one sitting.
 */

export type ChatHostId = string;

export class ChatOwnership {
  readonly #byTask = new Map<string, ChatHostId>();
  /** Adopts tasks nobody claimed. The sidebar, in practice. */
  #fallback: ChatHostId | undefined;

  /** Nominates the host that shows runs no chat started. */
  setFallback(hostId: ChatHostId): void {
    this.#fallback = hostId;
  }

  claim(hostId: ChatHostId, taskId: string): void {
    this.#byTask.set(taskId, hostId);
  }

  /**
   * True when `hostId` should show `taskId`.
   *
   * A claimed task belongs to exactly one host. An unclaimed one belongs to the
   * fallback — and to nobody at all when there is no fallback, which is better
   * than showing it everywhere: duplicated across three panels, a single run
   * looks like three.
   */
  owns(hostId: ChatHostId, taskId: string): boolean {
    const owner = this.#byTask.get(taskId);
    return owner === undefined ? this.#fallback === hostId : owner === hostId;
  }

  /**
   * Forgets a host's claims when its panel closes.
   *
   * The tasks themselves are left running. Closing a tab is not a cancellation,
   * and the runs stay in the queue where a command can still reach them.
   */
  release(hostId: ChatHostId): void {
    for (const [taskId, owner] of [...this.#byTask]) {
      if (owner === hostId) {
        this.#byTask.delete(taskId);
      }
    }
    if (this.#fallback === hostId) {
      this.#fallback = undefined;
    }
  }
}
