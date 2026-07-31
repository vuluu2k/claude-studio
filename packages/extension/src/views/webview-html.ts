/**
 * Webview document shell.
 *
 * The HTML is generated here rather than read from Vite's `index.html` so the
 * Content-Security-Policy nonce can be minted per load. The policy is
 * deliberately strict: no inline scripts beyond the nonce, no remote origins,
 * and images limited to the extension's own assets.
 */

import * as vscode from 'vscode';

/** Vite is configured to emit these exact names, so no manifest lookup is needed. */
const SCRIPT_PATH = ['dist', 'webview', 'assets', 'index.js'] as const;
const STYLE_PATH = ['dist', 'webview', 'assets', 'index.css'] as const;

export interface WebviewHtmlOptions {
  readonly webview: vscode.Webview;
  readonly extensionUri: vscode.Uri;
  readonly nonce: string;
}

export function renderWebviewHtml({ webview, extensionUri, nonce }: WebviewHtmlOptions): string {
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...SCRIPT_PATH));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...STYLE_PATH));

  const csp = [
    `default-src 'none'`,
    `img-src ${webview.cspSource} data:`,
    `font-src ${webview.cspSource}`,
    // VS Code injects the theme stylesheet inline, so styles need 'unsafe-inline'.
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="stylesheet" href="${styleUri.toString()}" />
    <title>Claude Studio</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" nonce="${nonce}" src="${scriptUri.toString()}"></script>
  </body>
</html>`;
}

/** 128 bits of CSP nonce from the platform CSPRNG. */
export function createNonce(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
