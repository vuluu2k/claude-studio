/**
 * One conversation's webview, and the messages in and out of it.
 *
 * This used to be the body of `SidebarViewProvider`, which was fine while there
 * was one panel. Chats that open as editor tabs need the same routing several
 * times over, so the routing moved here and the provider became the thing that
 * owns a sidebar view.
 *
 * The engine stays single: one task queue, one broadcaster, one permission
 * broker. Concurrency belongs to the machine rather than to a tab. What each
 * host does is *filter* — it shows the runs it started and nothing else, which
 * is the whole difference between two chats and one chat drawn twice.
 */

import { type CommandBus, type TaskQueue } from '@claude-studio/core';
import {
  DisposableStore,
  type ChatMessagePayload,
  type ChatSummary,
  type ComposerCommand,
  type ContextSuggestion,
  type HostCapabilities,
  type HostToWebviewMessage,
  type IDisposable,
  type ILogger,
  type ModelOption,
  type PermissionDecisionId,
  type ReviewDecisionId,
  type WebviewToHostMessage,
  PROTOCOL_VERSION,
  isWebviewToHostMessage,
} from '@claude-studio/shared';

import { type RunBroadcaster } from '../runtime/run-broadcaster.js';
import { deriveTaskTitle } from '../runtime/task-title.js';
import { type ChatHostId, type ChatOwnership } from './chat-ownership.js';

/**
 * The part of a webview this needs.
 *
 * Narrower than `vscode.Webview` because a `WebviewView` and a `WebviewPanel`
 * only agree on this much, and because it is what makes the routing testable.
 */
export interface ChatWebview {
  readonly postMessage: (message: HostToWebviewMessage) => Thenable<boolean>;
  readonly onDidReceiveMessage: (handler: (message: unknown) => void) => IDisposable;
}

export interface ChatHostDeps {
  readonly taskQueue: TaskQueue;
  readonly commandBus: CommandBus;
  readonly broadcaster: RunBroadcaster;
  readonly logger: ILogger;
  readonly getCapabilities: () => HostCapabilities;
  /** Applies a review decision. Injected so the host stays a transport. */
  readonly decideReview: (decision: ReviewDecisionId, path?: string) => void;
  /** Answers the write a run is blocked on, optionally narrowed to some lines. */
  readonly decidePermission: (
    requestId: string,
    decision: PermissionDecisionId,
    rejectedLines: readonly string[],
  ) => void;
  /** Ranked files and symbols for an @-mention query. */
  readonly searchFiles: (query: string) => Promise<readonly ContextSuggestion[]>;
  /**
   * Resolves once the new value is readable through `getEngineSettings`. The
   * model is stored in workspace configuration, and that write is asynchronous:
   * echoing before it lands sends the webview the value it just replaced.
   */
  readonly setEngineSetting: (setting: 'model' | 'permissionMode', value: string) => Promise<void>;
  readonly getEngineSettings: () => {
    readonly model: string;
    readonly models: readonly ModelOption[];
    readonly permissionMode: string;
    readonly permissionModes: readonly string[];
    readonly commands: readonly ComposerCommand[];
  };
  /** Past conversations for the history panel, newest first. */
  readonly listChats: () => Promise<readonly ChatSummary[]>;
  /** The messages of one past conversation. Empty when the transcript is unreadable. */
  readonly readChat: (sessionId: string) => Promise<readonly ChatMessagePayload[]>;
  /** Closes the current chat's index entry so the next run opens a fresh one. */
  readonly startNewChat: () => void;
  /**
   * Reveals a file beside the panel, scrolled to a zero-based line.
   *
   * `focus` decides whether the caret goes with it. Defaulting to no keeps a
   * blocked permission prompt in front of the user while they peek.
   */
  readonly openAtLine: (path: string, line: number, focus?: boolean) => Promise<void>;
  /** Brings this chat's surface to the front. */
  readonly reveal: () => void | Promise<void>;
  /** Absolute path of the workspace, for relativising a dropped file's URI. */
  readonly workspaceRoot?: string;
}

export class ChatHost implements IDisposable {
  readonly #deps: ChatHostDeps;
  readonly #logger: ILogger;
  readonly #store = new DisposableStore();
  readonly #webview: ChatWebview;
  readonly #id: ChatHostId;
  readonly #ownership: ChatOwnership;
  /**
   * Permission requests this chat has shown.
   *
   * `host/permissionResolved` names only a request, so without this a chat
   * could not tell whether a withdrawal was about its own question.
   */
  readonly #shownPrompts = new Set<string>();
  /** Set once the webview has acknowledged the protocol; gates outbound posts. */
  #ready = false;

  constructor(options: {
    readonly id: ChatHostId;
    readonly deps: ChatHostDeps;
    readonly webview: ChatWebview;
    readonly ownership: ChatOwnership;
  }) {
    this.#deps = options.deps;
    this.#id = options.id;
    this.#webview = options.webview;
    this.#ownership = options.ownership;
    this.#logger = options.deps.logger.child(`chat:${options.id}`);

    this.#store.add(
      options.webview.onDidReceiveMessage((message: unknown) => {
        this.#onMessage(message);
      }),
    );
    this.#store.add(
      options.deps.broadcaster.onMessage((message) => {
        this.#post(message);
      }),
    );
    this.#store.add(
      options.deps.taskQueue.onDidChange((tasks) => {
        this.#post({ type: 'host/tasksChanged', tasks });
      }),
    );
  }

  notify(severity: 'info' | 'warning' | 'error', message: string): void {
    this.#post({ type: 'host/notice', severity, message });
  }

  /**
   * Re-sends capabilities and tasks.
   *
   * Needed because the CLI availability probe spawns a process and therefore
   * finishes *after* the webview has already been handed its initial state.
   * Without this a chat would sit on a stale "engine unavailable" until reload.
   */
  refreshState(): void {
    this.#post({
      type: 'host/init',
      capabilities: this.#deps.getCapabilities(),
      tasks: this.#deps.taskQueue.snapshots,
      ...(this.#deps.workspaceRoot === undefined
        ? {}
        : { workspaceRoot: this.#deps.workspaceRoot }),
    });
    // Sent with init, not only on request. The composer's model and mode
    // dropdowns and its slash-command menu are all driven by this message, and
    // a webview that never asked for it rendered three empty controls.
    this.#post({ type: 'host/engineSettings', ...this.#deps.getEngineSettings() });
  }

  dispose(): void {
    this.#ready = false;
    this.#ownership.release(this.#id);
    this.#store.dispose();
  }

  #onMessage(raw: unknown): void {
    if (!isWebviewToHostMessage(raw)) {
      this.#logger.warn('discarded unrecognised webview message', {
        received: typeof raw === 'object' && raw !== null ? Object.keys(raw) : typeof raw,
      });
      return;
    }
    void this.#handle(raw).catch((error: unknown) => {
      this.#logger.error('failed to handle a webview message', error, { type: raw.type });
    });
  }

  async #handle(message: WebviewToHostMessage): Promise<void> {
    switch (message.type) {
      case 'webview/ready': {
        if (message.protocolVersion !== PROTOCOL_VERSION) {
          this.#logger.error(
            `webview protocol ${String(message.protocolVersion)} does not match host ${String(PROTOCOL_VERSION)}; rebuild the UI package`,
          );
          return;
        }
        this.#ready = true;
        this.refreshState();
        return;
      }

      case 'webview/searchFiles': {
        void this.#deps.searchFiles(message.query).then((suggestions) => {
          this.#post({ type: 'host/fileResults', suggestions });
        });
        return;
      }

      case 'webview/setEngineSetting': {
        await this.#deps.setEngineSetting(message.setting, message.value);
        this.#post({ type: 'host/engineSettings', ...this.#deps.getEngineSettings() });
        return;
      }

      case 'webview/permissionDecision': {
        this.#deps.decidePermission(
          message.requestId,
          message.decision,
          message.rejectedLines ?? [],
        );
        return;
      }

      case 'webview/reviewDecision': {
        // This host does not own review state; it forwards and lets the
        // Composer publish whatever the new truth is.
        this.#deps.decideReview(message.decision, message.path);
        return;
      }

      case 'webview/openReviewLine': {
        await this.#deps.openAtLine(message.path, message.line, message.focus);
        return;
      }

      case 'webview/listChats': {
        this.#post({ type: 'host/chatList', chats: await this.#deps.listChats() });
        return;
      }

      case 'webview/openChat': {
        const messages = await this.#deps.readChat(message.sessionId);
        this.#post({
          type: 'host/chatOpened',
          sessionId: message.sessionId,
          messages,
          // A transcript that read back empty is reported as unrestored rather
          // than as an empty conversation: the webview draws a different thing
          // for "nothing was said" and "we could not read what was said".
          restored: messages.length > 0,
        });
        return;
      }

      case 'webview/newChat': {
        this.#deps.startNewChat();
        return;
      }

      case 'webview/requestState': {
        this.#post({ type: 'host/tasksChanged', tasks: this.#deps.taskQueue.snapshots });
        this.#post({ type: 'host/engineSettings', ...this.#deps.getEngineSettings() });
        return;
      }

      case 'webview/submitPrompt': {
        const prompt = message.prompt.trim();
        if (prompt === '') {
          return;
        }
        const taskId = this.#deps.taskQueue.enqueue({
          kind: 'ask',
          title: deriveTaskTitle(prompt),
          prompt,
          ...(message.resumeSessionId === undefined
            ? {}
            : { resumeSessionId: message.resumeSessionId }),
          ...(message.attachments === undefined || message.attachments.length === 0
            ? {}
            : { attachments: message.attachments }),
        });
        // Claimed before the acknowledgement, so the first event this run emits
        // already has an owner to be routed to.
        this.#ownership.claim(this.#id, taskId);
        this.#post({ type: 'host/runStarted', requestId: message.requestId, taskId });
        return;
      }

      case 'webview/cancelTask': {
        this.#deps.taskQueue.cancel(message.taskId);
        return;
      }

      case 'webview/retryTask': {
        try {
          this.#deps.taskQueue.retry(message.taskId);
        } catch (error) {
          this.notify('error', error instanceof Error ? error.message : String(error));
        }
        return;
      }

      case 'webview/executeCommand': {
        try {
          await this.#deps.commandBus.executeById(message.commandId, undefined);
        } catch (error) {
          this.notify('error', error instanceof Error ? error.message : String(error));
        }
        return;
      }

      case 'webview/log': {
        this.#logger.child('webview')[message.level](message.message);
        return;
      }
    }
  }

  /**
   * True when this chat should see `message`.
   *
   * Everything tied to a run is filtered; everything else — settings, the
   * command list, a notice — is addressed to whoever is looking and goes to all
   * of them.
   */
  #concerns(message: HostToWebviewMessage): boolean {
    switch (message.type) {
      case 'host/engineEvent':
      case 'host/runFinished':
        return this.#ownership.owns(this.#id, message.taskId);

      case 'host/permissionRequested': {
        // The prompt names a run, not a task. The queue is the only place that
        // relates the two, and it already holds both.
        const task = this.#deps.taskQueue.snapshots.find(
          (candidate) => candidate.runId === message.runId,
        );
        const mine = task !== undefined && this.#ownership.owns(this.#id, task.id);
        if (mine) {
          this.#shownPrompts.add(message.prompt.requestId);
        }
        return mine;
      }

      case 'host/permissionResolved':
        // Withdrawn from whoever showed it. A chat that never displayed the
        // question has nothing to take down.
        return this.#shownPrompts.delete(message.requestId);

      default:
        return true;
    }
  }

  #post(message: HostToWebviewMessage): void {
    if (!this.#ready || !this.#concerns(message)) {
      return;
    }
    if (message.type === 'host/tasksChanged') {
      // Filtered rather than dropped: the list is this chat's own history of
      // what it ran, and an empty one would hide work that is still going.
      void this.#webview.postMessage({
        ...message,
        tasks: message.tasks.filter((task) => this.#ownership.owns(this.#id, task.id)),
      });
      return;
    }
    void this.#webview.postMessage(message);
  }
}
