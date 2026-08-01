import { createContextItem, type ContextItem, type IContextSource } from '@claude-studio/context';

import { type EditorDiagnostic, type EditorFacade } from '../vscode-facade.js';

/**
 * A busy workspace can carry hundreds of diagnostics. Past this many they stop
 * being context and start being noise that crowds out the code itself.
 */
const MAX_DIAGNOSTICS = 20;

/** Errors first: a warning is rarely why someone is asking a question. */
const SEVERITY_ORDER: Readonly<Record<EditorDiagnostic['severity'], number>> = {
  error: 0,
  warning: 1,
};

export class DiagnosticsSource implements IContextSource {
  readonly kind = 'diagnostics' as const;

  constructor(private readonly editor: EditorFacade) {}

  // Takes the signal to match IContextSource even though it never needs it:
  // these sources read editor state already in memory and return instantly.
  collect(_signal: AbortSignal): Promise<ContextItem[]> {
    const diagnostics = this.editor.diagnostics();
    if (diagnostics.length === 0) {
      return Promise.resolve([]);
    }

    const lines = [...diagnostics]
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
      .slice(0, MAX_DIAGNOSTICS)
      .map(
        (diagnostic) =>
          `${diagnostic.severity}: ${diagnostic.relativePath}:${String(diagnostic.line + 1)} ${diagnostic.message}`,
      );

    return Promise.resolve([
      createContextItem({
        id: 'diagnostics',
        kind: 'diagnostics',
        label: `${String(diagnostics.length)} problem(s)`,
        content: lines.join('\n'),
        baseScore: 1,
      }),
    ]);
  }
}
