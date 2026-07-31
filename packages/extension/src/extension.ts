/**
 * Extension entry point.
 *
 * Deliberately almost empty: activation delegates to the composition root, and
 * every disposable is owned by `context.subscriptions`. If this file ever grows
 * logic, it means something skipped the container.
 */

import type * as vscode from 'vscode';

import { createRuntime } from './composition-root.js';

let runtime: ReturnType<typeof createRuntime> | undefined;

export function activate(context: vscode.ExtensionContext): void {
  runtime = createRuntime(context);
  runtime.logger.info('Claude Studio activated');
}

export function deactivate(): void {
  runtime?.dispose();
  runtime = undefined;
}
