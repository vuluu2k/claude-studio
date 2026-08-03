/**
 * Chats that open as editor tabs.
 *
 * A sidebar is a narrow column and one conversation at a time. Putting a chat
 * in the editor area buys the width a diff wants and, more importantly, buys
 * *plurality* — VS Code already knows how to name tabs, close them, split them
 * and restore them, so none of that has to be built here.
 *
 * Each panel is its own conversation with its own session. What keeps them
 * apart is `ChatOwnership`, not separate engines: a second CLI process per tab
 * would multiply the cost of having two questions open at once.
 */

import { DisposableStore, type IDisposable, type ILogger } from '@claude-studio/shared';
import * as vscode from 'vscode';

import { ChatHost, type ChatHostDeps } from './chat-host.js';
import { type ChatOwnership } from './chat-ownership.js';
import { createNonce, renderWebviewHtml } from './webview-html.js';

export const CHAT_PANEL_VIEW_TYPE = 'claudeStudio.chatPanel';

export interface ChatPanelManagerDeps {
  readonly extensionUri: vscode.Uri;
  readonly ownership: ChatOwnership;
  readonly logger: ILogger;
  /**
   * Built per panel rather than shared.
   *
   * `reveal` differs for each one — a panel brings *itself* forward — and a
   * closure that revealed the sidebar instead would surface the wrong chat
   * every time a run of this one was blocked.
   */
  readonly createHostDeps: (reveal: () => void) => ChatHostDeps;
}

export class ChatPanelManager implements IDisposable {
  readonly #deps: ChatPanelManagerDeps;
  readonly #store = new DisposableStore();
  readonly #panels = new Map<string, vscode.WebviewPanel>();
  #counter = 0;

  constructor(deps: ChatPanelManagerDeps) {
    this.#deps = deps;
  }

  /** Opens a new conversation in the editor area and focuses it. */
  open(): void {
    this.#counter += 1;
    const id = `panel-${String(this.#counter)}`;

    const panel = vscode.window.createWebviewPanel(
      CHAT_PANEL_VIEW_TYPE,
      'Claude',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(this.#deps.extensionUri, 'dist', 'webview')],
        // Kept alive when the tab is in the background: a chat that reset its
        // transcript every time the user looked at a file would be useless.
        retainContextWhenHidden: true,
      },
    );

    panel.webview.html = renderWebviewHtml({
      webview: panel.webview,
      extensionUri: this.#deps.extensionUri,
      nonce: createNonce(),
    });

    const host = new ChatHost({
      id,
      deps: this.#deps.createHostDeps(() => {
        panel.reveal(undefined, true);
      }),
      webview: panel.webview,
      ownership: this.#deps.ownership,
    });

    this.#panels.set(id, panel);
    this.#store.add(host);

    panel.onDidDispose(() => {
      // Disposing the host releases its claims; the runs themselves keep going
      // and stay reachable from the task queue. Closing a tab is not a
      // cancellation, and treating it as one would lose work silently.
      host.dispose();
      this.#panels.delete(id);
    });

    this.#deps.logger.info('opened a chat panel', { id });
  }

  dispose(): void {
    for (const panel of [...this.#panels.values()]) {
      panel.dispose();
    }
    this.#panels.clear();
    this.#store.dispose();
  }
}
