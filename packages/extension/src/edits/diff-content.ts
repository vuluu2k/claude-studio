/**
 * Virtual documents backing the diff editor.
 *
 * VS Code's diff editor needs two URIs, not two strings. Rather than writing
 * temporary files — which would put a proposal on disk before the user accepted
 * it, defeating the entire point — both sides are served from memory through a
 * `TextDocumentContentProvider`.
 *
 * The registry below is the part worth testing: key derivation, content
 * lifetime, and the fact that a key is released once its diff closes. A
 * registry that never forgot would hold whole file contents for the life of the
 * window.
 */

export const DIFF_SCHEME = 'claude-studio-diff';

export type DiffSide = 'before' | 'after';

/**
 * Encodes which side of which proposal a URI refers to.
 *
 * The path is carried for display only — VS Code shows it in the editor tab, so
 * a user sees `src/a.ts` rather than an opaque id.
 */
export function diffKey(proposalId: string, side: DiffSide): string {
  return `${side}:${proposalId}`;
}

export class DiffContentRegistry {
  readonly #content = new Map<string, string>();

  /** Registers both sides at once; they are only ever useful together. */
  register(proposalId: string, before: string, after: string): void {
    this.#content.set(diffKey(proposalId, 'before'), before);
    this.#content.set(diffKey(proposalId, 'after'), after);
  }

  get(key: string): string | undefined {
    return this.#content.get(key);
  }

  /** Forgets a proposal. Both sides go together; one alone renders nothing. */
  release(proposalId: string): void {
    this.#content.delete(diffKey(proposalId, 'before'));
    this.#content.delete(diffKey(proposalId, 'after'));
  }

  get size(): number {
    return this.#content.size;
  }

  clear(): void {
    this.#content.clear();
  }
}
