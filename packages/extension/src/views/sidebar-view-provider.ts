/**
 * Hosts the sidebar's chat.
 *
 * The routing lives in `ChatHost`, which an editor-tab chat uses too. What is
 * left here is the part that is genuinely about *being a sidebar view*: VS Code
 * hands the webview over asynchronously, may recreate it, and reveals it by a
 * command rather than by a method call.
 *
 * This is also the chat that adopts runs nobody started from a panel — a
 * keybinding or the command palette — so `Claude: Ask` still has somewhere to
 * appear.
 */

import { DisposableStore, type ILogger } from '@claude-studio/shared';
import * as vscode from 'vscode';

import { ChatHost, type ChatHostDeps } from './chat-host.js';
import { type ChatOwnership } from './chat-ownership.js';
import { createNonce, renderWebviewHtml } from './webview-html.js';

export const SIDEBAR_VIEW_TYPE = 'claudeStudio.sidebar';

export interface SidebarViewProviderDeps extends ChatHostDeps {
  readonly extensionUri: vscode.Uri;
  /** Shared with editor-tab chats, so a run belongs to exactly one of them. */
  readonly ownership: ChatOwnership;
}

const SIDEBAR_HOST_ID = 'sidebar';

export class SidebarViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  readonly #deps: SidebarViewProviderDeps;
  readonly #logger: ILogger;
  /** Disposables tied to the *current* webview, recreated on every resolve. */
  readonly #viewStore = new DisposableStore();
  #view: vscode.WebviewView | undefined;
  #host: ChatHost | undefined;

  constructor(deps: SidebarViewProviderDeps) {
    this.#deps = deps;
    this.#logger = deps.logger.child('sidebar');
    deps.ownership.setFallback(SIDEBAR_HOST_ID);
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    // A previous webview may still be registered if VS Code recreated the view.
    this.#viewStore.clear();
    this.#view = view;

    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.#deps.extensionUri, 'dist', 'webview')],
    };
    view.webview.html = renderWebviewHtml({
      webview: view.webview,
      extensionUri: this.#deps.extensionUri,
      nonce: createNonce(),
    });

    const host = new ChatHost({
      id: SIDEBAR_HOST_ID,
      deps: this.#deps,
      webview: view.webview,
      ownership: this.#deps.ownership,
    });
    this.#host = host;
    this.#viewStore.add(host);

    // Re-nominated on every resolve: `dispose` gave the nomination up, and a
    // recreated view is still the place orphaned runs belong.
    this.#deps.ownership.setFallback(SIDEBAR_HOST_ID);

    this.#viewStore.add(
      view.onDidDispose(() => {
        // Runs keep going; only the transport goes away.
        this.#view = undefined;
        this.#host = undefined;
        this.#viewStore.clear();
      }),
    );
    this.#logger.debug('sidebar webview resolved');
  }

  /** Brings the sidebar to the front. */
  async reveal(): Promise<void> {
    if (!this.#view) {
      await vscode.commands.executeCommand(`${SIDEBAR_VIEW_TYPE}.focus`);
    }
    this.#view?.show(true);
  }

  notify(severity: 'info' | 'warning' | 'error', message: string): void {
    this.#host?.notify(severity, message);
  }

  refreshState(): void {
    this.#host?.refreshState();
  }

  dispose(): void {
    this.#viewStore.dispose();
  }
}
