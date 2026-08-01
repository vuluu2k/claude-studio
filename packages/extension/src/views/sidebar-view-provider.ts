/**
 * Hosts the sidebar webview and routes messages in both directions.
 *
 * The provider owns *transport*, not behaviour: inbound messages are turned
 * into calls on the task queue or the command bus, and outbound messages come
 * from the broadcaster. That keeps this class small enough to read in one sitting.
 */

import { type CommandBus, type TaskQueue } from '@claude-studio/core';
import {
  DisposableStore,
  type HostCapabilities,
  type HostToWebviewMessage,
  type ILogger,
  PROTOCOL_VERSION,
  type ComposerCommand,
  type PermissionDecisionId,
  type ReviewDecisionId,
  type SidebarViewId,
  type WebviewToHostMessage,
  isSidebarViewId,
  isWebviewToHostMessage,
} from '@claude-studio/shared';
import * as vscode from 'vscode';

import { type RunBroadcaster } from '../runtime/run-broadcaster.js';
import { deriveTaskTitle } from '../runtime/task-title.js';
import { createNonce, renderWebviewHtml } from './webview-html.js';

export const SIDEBAR_VIEW_TYPE = 'claudeStudio.sidebar';

export interface SidebarViewProviderDeps {
  readonly extensionUri: vscode.Uri;
  readonly taskQueue: TaskQueue;
  readonly commandBus: CommandBus;
  readonly broadcaster: RunBroadcaster;
  readonly logger: ILogger;
  readonly getCapabilities: () => HostCapabilities;
  /** Applies a review decision. Injected so the provider stays a transport. */
  readonly decideReview: (decision: ReviewDecisionId, path?: string) => void;
  /** Answers the write the CLI is currently blocked on. */
  readonly decidePermission: (requestId: string, decision: PermissionDecisionId) => void;
  /** Ranked workspace-relative paths for an @-mention query. */
  readonly searchFiles: (query: string) => Promise<readonly string[]>;
  readonly setEngineSetting: (setting: 'model' | 'permissionMode', value: string) => void;
  readonly getEngineSettings: () => {
    readonly model: string;
    readonly models: readonly string[];
    readonly permissionMode: string;
    readonly permissionModes: readonly string[];
    readonly commands: readonly ComposerCommand[];
  };
}

export class SidebarViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  readonly #deps: SidebarViewProviderDeps;
  readonly #logger: ILogger;
  /** Disposables tied to the *current* webview, recreated on every resolve. */
  readonly #viewStore = new DisposableStore();
  readonly #store = new DisposableStore();
  #view: vscode.WebviewView | undefined;
  #activeView: SidebarViewId = 'chat';
  /** Set once the webview has acknowledged the protocol; gates outbound posts. */
  #ready = false;

  constructor(deps: SidebarViewProviderDeps) {
    this.#deps = deps;
    this.#logger = deps.logger.child('sidebar');
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    // A previous webview may still be registered if VS Code recreated the view.
    this.#viewStore.clear();
    this.#view = view;
    this.#ready = false;

    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.#deps.extensionUri, 'dist', 'webview')],
    };
    view.webview.html = renderWebviewHtml({
      webview: view.webview,
      extensionUri: this.#deps.extensionUri,
      nonce: createNonce(),
    });

    this.#viewStore.add(
      view.webview.onDidReceiveMessage((message: unknown) => {
        this.#onMessage(message);
      }),
    );
    this.#viewStore.add(
      this.#deps.broadcaster.onMessage((message) => {
        this.#post(message);
      }),
    );
    this.#viewStore.add(
      this.#deps.taskQueue.onDidChange((tasks) => {
        this.#post({ type: 'host/tasksChanged', tasks });
      }),
    );
    this.#viewStore.add(
      view.onDidDispose(() => {
        // Runs keep going; only the transport goes away.
        this.#view = undefined;
        this.#ready = false;
        this.#viewStore.clear();
      }),
    );
  }

  /** Focuses the sidebar and selects `viewId`. */
  async show(viewId: SidebarViewId): Promise<void> {
    this.#activeView = viewId;
    if (!this.#view) {
      await vscode.commands.executeCommand(`${SIDEBAR_VIEW_TYPE}.focus`);
    }
    this.#view?.show(true);
    this.#post({ type: 'host/viewChanged', view: viewId });
  }

  notify(severity: 'info' | 'warning' | 'error', message: string): void {
    this.#post({ type: 'host/notice', severity, message });
  }

  /**
   * Re-sends capabilities and tasks.
   *
   * Needed because the CLI availability probe spawns a process and therefore
   * finishes *after* the webview has already been handed its initial state.
   * Without this the sidebar would sit on a stale "engine unavailable" until
   * the window reloaded.
   */
  refreshState(): void {
    this.#post({
      type: 'host/init',
      capabilities: this.#deps.getCapabilities(),
      activeView: this.#activeView,
      tasks: this.#deps.taskQueue.snapshots,
    });
    // Sent with init, not only on request. The composer's model and mode
    // dropdowns and its slash-command menu are all driven by this message, and
    // a webview that never asked for it rendered three empty controls.
    this.#post({ type: 'host/engineSettings', ...this.#deps.getEngineSettings() });
  }

  dispose(): void {
    this.#viewStore.dispose();
    this.#store.dispose();
  }

  #onMessage(raw: unknown): void {
    if (!isWebviewToHostMessage(raw)) {
      this.#logger.warn('discarded unrecognised webview message', {
        received: typeof raw === 'object' && raw !== null ? Object.keys(raw) : typeof raw,
      });
      return;
    }
    void this.#handle(raw);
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
        void this.#deps.searchFiles(message.query).then((files) => {
          this.#post({ type: 'host/fileResults', files });
        });
        return;
      }

      case 'webview/setEngineSetting': {
        this.#deps.setEngineSetting(message.setting, message.value);
        this.#post({ type: 'host/engineSettings', ...this.#deps.getEngineSettings() });
        return;
      }

      case 'webview/permissionDecision': {
        this.#deps.decidePermission(message.requestId, message.decision);
        return;
      }

      case 'webview/reviewDecision': {
        // The provider does not own review state; it forwards and lets the
        // Composer publish whatever the new truth is.
        this.#deps.decideReview(message.decision, message.path);
        return;
      }

      case 'webview/requestState': {
        this.#post({ type: 'host/tasksChanged', tasks: this.#deps.taskQueue.snapshots });
        this.#post({ type: 'host/engineSettings', ...this.#deps.getEngineSettings() });
        return;
      }

      case 'webview/selectView': {
        this.#activeView = isSidebarViewId(message.view) ? message.view : 'chat';
        this.#post({ type: 'host/viewChanged', view: this.#activeView });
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
        });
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

  #post(message: HostToWebviewMessage): void {
    if (!this.#view || !this.#ready) {
      return;
    }
    // postMessage rejects if the view died between the check and the call.
    void this.#view.webview.postMessage(message).then(undefined, () => undefined);
  }
}
