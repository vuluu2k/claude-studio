/**
 * The one place the context sources touch `vscode`.
 *
 * Everything behind `EditorFacade` is unit-tested without a VS Code instance;
 * this adapter is the seam. Keeping it thin is deliberate — logic here cannot
 * be covered by the fast test suite.
 */

import * as vscode from 'vscode';

import {
  type EditorDiagnostic,
  type EditorDocument,
  type EditorFacade,
  type EditorSelection,
} from './vscode-facade.js';

/** Beyond warnings, diagnostics are hints and infos: noise for a prompt. */
const REPORTED_SEVERITIES = new Set<vscode.DiagnosticSeverity>([
  vscode.DiagnosticSeverity.Error,
  vscode.DiagnosticSeverity.Warning,
]);

function toDocument(document: vscode.TextDocument): EditorDocument {
  return {
    relativePath: vscode.workspace.asRelativePath(document.uri, false),
    languageId: document.languageId,
    text: document.getText(),
    lineCount: document.lineCount,
  };
}

export class VsCodeEditorFacade implements EditorFacade {
  activeDocument(): EditorDocument | undefined {
    const editor = vscode.window.activeTextEditor;
    return editor ? toDocument(editor.document) : undefined;
  }

  activeSelection(): EditorSelection | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return undefined;
    }
    const { selection, document } = editor;
    return {
      startLine: selection.start.line,
      endLine: selection.end.line,
      text: document.getText(selection),
      isEmpty: selection.isEmpty,
    };
  }

  visibleDocuments(): readonly EditorDocument[] {
    return vscode.window.visibleTextEditors.map((editor) => toDocument(editor.document));
  }

  diagnostics(): readonly EditorDiagnostic[] {
    const collected: EditorDiagnostic[] = [];
    for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
      const relativePath = vscode.workspace.asRelativePath(uri, false);
      for (const diagnostic of diagnostics) {
        if (!REPORTED_SEVERITIES.has(diagnostic.severity)) {
          continue;
        }
        collected.push({
          relativePath,
          line: diagnostic.range.start.line,
          severity: diagnostic.severity === vscode.DiagnosticSeverity.Error ? 'error' : 'warning',
          message: diagnostic.message,
        });
      }
    }
    return collected;
  }

  workspaceRoot(): string | undefined {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }
}
