/**
 * The narrow slice of the VS Code API the context sources need.
 *
 * Sources depend on this rather than on `vscode` directly so they can be
 * unit-tested, and so the API surface Milestone 2 relies on is visible in one
 * place instead of scattered across five files.
 */

export interface EditorDocument {
  readonly relativePath: string;
  readonly languageId: string;
  readonly text: string;
  readonly lineCount: number;
}

export interface EditorSelection {
  readonly startLine: number;
  readonly endLine: number;
  readonly text: string;
  readonly isEmpty: boolean;
}

export interface EditorDiagnostic {
  readonly relativePath: string;
  readonly line: number;
  readonly severity: 'error' | 'warning';
  readonly message: string;
}

export interface EditorFacade {
  activeDocument(): EditorDocument | undefined;
  activeSelection(): EditorSelection | undefined;
  visibleDocuments(): readonly EditorDocument[];
  diagnostics(): readonly EditorDiagnostic[];
  workspaceRoot(): string | undefined;
}
