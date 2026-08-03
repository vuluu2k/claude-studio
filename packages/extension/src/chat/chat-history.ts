/**
 * The history panel's data source.
 *
 * Two tiers, because neither alone is enough:
 *
 * - The **index** is Studio's own record of chats started here. It is written
 *   when a run reports its session id and is therefore exact — it never depends
 *   on parsing anything.
 * - The **transcripts** on disk are the CLI's, and cover conversations Studio
 *   never saw (a `claude` run in the terminal). They are read defensively; see
 *   `transcript.ts` for why.
 *
 * The index wins on conflict. When both know a session, the index's title is
 * the one the user watched being created, and the disk's is reconstructed.
 *
 * The filesystem is injected rather than imported so the merge rules — which
 * tier wins, what happens when the directory is absent — are testable without
 * a home directory.
 */

import { type ChatMessagePayload, type ChatSummary, type ILogger } from '@claude-studio/shared';

import { lastActivity, parseTranscript, projectSlug, transcriptTitle } from './transcript.js';

export interface TranscriptFileSystem {
  /** File names in a directory. Rejects when it does not exist. */
  readonly readDirectory: (path: string) => Promise<readonly string[]>;
  readonly readFile: (path: string) => Promise<string>;
  /** Epoch ms of the last write, used to order chats we do not parse. */
  readonly modifiedAt: (path: string) => Promise<number>;
}

/** What the index remembers about a chat. Deliberately small: it is persisted. */
export interface IndexedChat {
  readonly title: string;
  readonly updatedAt: number;
}

/** Persistence for the index. `vscode.Memento` satisfies this. */
export interface ChatIndexStore {
  readonly get: (key: string) => Record<string, IndexedChat> | undefined;
  readonly update: (key: string, value: Record<string, IndexedChat>) => Thenable<void>;
}

const INDEX_KEY = 'claudeStudio.chatIndex';

/**
 * Cap on indexed chats.
 *
 * `workspaceState` is a synchronous key-value store VS Code loads at startup;
 * an unbounded index would grow for the life of the workspace and be paid for
 * on every window open. Older chats are still on disk and still listed from
 * there — trimming the index loses the exact title, not the conversation.
 */
const MAX_INDEXED = 200;

/** Cap on transcripts read per listing, newest first. */
const MAX_SCANNED = 100;

export interface ChatHistoryDeps {
  readonly fs: TranscriptFileSystem;
  /** `~/.claude/projects`. Injected so tests never touch a real home directory. */
  readonly projectsRoot: string;
  /** The workspace the sidebar is open on; picks which project directory to read. */
  readonly cwd: string;
  readonly store: ChatIndexStore;
  readonly logger: ILogger;
}

export class ChatHistory {
  readonly #deps: ChatHistoryDeps;
  readonly #logger: ILogger;
  /**
   * Sessions the current chat has produced.
   *
   * A single chat can span several session ids — every resumed run reports one —
   * and only the first is the conversation's real beginning. Tracking which ids
   * belong to the open chat is what stops one conversation appearing in the
   * history list as six.
   */
  #currentChat: string | undefined;

  constructor(deps: ChatHistoryDeps) {
    this.#deps = deps;
    this.#logger = deps.logger.child('history');
  }

  get #directory(): string {
    return `${this.#deps.projectsRoot}/${projectSlug(this.#deps.cwd)}`;
  }

  #index(): Record<string, IndexedChat> {
    return this.#deps.store.get(INDEX_KEY) ?? {};
  }

  /**
   * Records that a chat is alive under `sessionId`.
   *
   * Called as runs report their ids. The first id of a chat is the one kept:
   * later ones are resumptions of the same conversation, and indexing them
   * separately is what turns one chat into a list of near-duplicates.
   */
  record(sessionId: string, title: string, updatedAt: number): void {
    if (sessionId === '') {
      return;
    }
    this.#currentChat ??= sessionId;
    const key = this.#currentChat;

    const index = { ...this.#index() };
    const existing = index[key];
    index[key] = {
      // The title is set once, from the prompt that opened the chat. Letting a
      // later turn rename it means a long conversation is filed under whatever
      // its last question happened to be.
      title: existing?.title ?? title,
      updatedAt,
    };

    void this.#deps.store.update(INDEX_KEY, trim(index));
  }

  /** Ends the current chat so the next run opens a new index entry. */
  startNewChat(): void {
    this.#currentChat = undefined;
  }

  async list(): Promise<readonly ChatSummary[]> {
    const index = this.#index();
    const summaries = new Map<string, ChatSummary>();

    for (const [sessionId, chat] of Object.entries(index)) {
      summaries.set(sessionId, {
        sessionId,
        title: chat.title,
        updatedAt: chat.updatedAt,
        origin: 'studio',
      });
    }

    for (const found of await this.#scanDisk()) {
      // Present in both: keep the indexed one, but take the disk's timestamp if
      // it is newer, since a chat continued from the terminal moved on without
      // Studio hearing about it.
      const known = summaries.get(found.sessionId);
      if (known === undefined) {
        summaries.set(found.sessionId, found);
      } else if (found.updatedAt > known.updatedAt) {
        summaries.set(found.sessionId, { ...known, updatedAt: found.updatedAt });
      }
    }

    return [...summaries.values()].sort((left, right) => right.updatedAt - left.updatedAt);
  }

  async read(sessionId: string): Promise<readonly ChatMessagePayload[]> {
    if (!isSessionId(sessionId)) {
      // The id reaches here from the webview, and it is about to become a path
      // segment. Anything that is not the shape the CLI generates is refused
      // rather than sanitised: there is no legitimate caller this rejects.
      this.#logger.warn('refused a transcript read for a malformed session id');
      return [];
    }
    try {
      const raw = await this.#deps.fs.readFile(`${this.#directory}/${sessionId}.jsonl`);
      return parseTranscript(raw.split('\n'));
    } catch (error) {
      this.#logger.info('transcript unreadable', {
        sessionId,
        reason: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
  }

  async #scanDisk(): Promise<readonly ChatSummary[]> {
    let names: readonly string[];
    try {
      names = await this.#deps.fs.readDirectory(this.#directory);
    } catch {
      // No project directory: this workspace has never been opened by the CLI.
      // Ordinary on a fresh clone, and not worth a notification.
      return [];
    }

    const sessions = names
      .filter((name) => name.endsWith('.jsonl'))
      .map((name) => name.slice(0, -'.jsonl'.length))
      .filter(isSessionId);

    const dated = await Promise.all(
      sessions.map(async (sessionId) => ({
        sessionId,
        modifiedAt: await this.#deps.fs
          .modifiedAt(`${this.#directory}/${sessionId}.jsonl`)
          .catch(() => 0),
      })),
    );

    // Newest first, then capped: reading every transcript in a long-lived
    // project would mean parsing tens of megabytes to draw ten rows.
    const newest = dated.sort((left, right) => right.modifiedAt - left.modifiedAt);
    const scanned = newest.slice(0, MAX_SCANNED);
    if (newest.length > scanned.length) {
      this.#logger.info('transcript scan capped', {
        found: newest.length,
        read: scanned.length,
      });
    }

    const summaries = await Promise.all(
      scanned.map(async ({ sessionId, modifiedAt }): Promise<ChatSummary | undefined> => {
        const messages = await this.read(sessionId);
        const title = transcriptTitle(messages);
        if (title === undefined) {
          // Nothing was said, or nothing survived parsing. Either way the row
          // would be a bare id, so it is left out rather than shown blank.
          return undefined;
        }
        return {
          sessionId,
          title,
          updatedAt: lastActivity(messages) ?? modifiedAt,
          origin: 'cli',
        };
      }),
    );

    return summaries.filter((summary): summary is ChatSummary => summary !== undefined);
  }
}

/** The CLI names transcripts after a UUID; nothing else is a session id. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function isSessionId(value: string): boolean {
  return SESSION_ID.test(value);
}

function trim(index: Record<string, IndexedChat>): Record<string, IndexedChat> {
  const entries = Object.entries(index);
  if (entries.length <= MAX_INDEXED) {
    return index;
  }
  return Object.fromEntries(
    entries.sort(([, left], [, right]) => right.updatedAt - left.updatedAt).slice(0, MAX_INDEXED),
  );
}
