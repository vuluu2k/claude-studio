/**
 * Just enough `vscode` to run the extension host's own units under vitest.
 *
 * The module is aliased in `vitest.config.ts`. It exists because the largest
 * untested surface in this package — the webview transport — is untestable for
 * a boring reason rather than a deep one: `vscode` is injected by the editor at
 * runtime and cannot be imported outside it. Everything that could be moved out
 * of that class already has been; what is left *is* the routing, and routing is
 * exactly what regresses silently.
 *
 * Deliberately not a general-purpose fake. It implements the handful of runtime
 * values the code under test actually reaches for, and anything else is left to
 * fail loudly rather than quietly returning a plausible nothing.
 */

/**
 * Paths are compared in assertions, so the shape is the useful part.
 *
 * The empty members exist because `vscode.Uri` declares them and the code under
 * test is typed against it; nothing reads them, and inventing behaviour for
 * them would be inventing behaviour VS Code has not been asked for.
 */
export class Uri {
  readonly scheme = 'file';
  readonly authority = '';
  readonly query = '';
  readonly fragment = '';

  private constructor(readonly path: string) {}

  static file(path: string): Uri {
    return new Uri(path);
  }

  static joinPath(base: Uri, ...parts: string[]): Uri {
    return new Uri([base.path, ...parts].join('/'));
  }

  with(change: { path?: string }): Uri {
    return new Uri(change.path ?? this.path);
  }

  toString(): string {
    return `file://${this.path}`;
  }

  toJSON(): unknown {
    return { scheme: this.scheme, path: this.path };
  }

  get fsPath(): string {
    return this.path;
  }
}

/** Commands executed during a test, in order, for assertions. */
export const executedCommands: { id: string; args: unknown[] }[] = [];

/** Commands registered during a test, so a test can invoke one. */
export const registeredCommands = new Map<string, (...args: unknown[]) => unknown>();

export const commands = {
  executeCommand: (id: string, ...args: unknown[]): Promise<undefined> => {
    executedCommands.push({ id, args });
    return Promise.resolve(undefined);
  },
  registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
    registeredCommands.set(id, handler);
    return {
      dispose: () => {
        registeredCommands.delete(id);
      },
    };
  },
};

/** Warnings shown during a test. A refusal the user never sees is not a refusal. */
export const shownWarnings: string[] = [];

/** Clears state between tests. `clearMocks` does not reach module-level arrays. */
export function resetVscodeStub(): void {
  executedCommands.length = 0;
  registeredCommands.clear();
  shownWarnings.length = 0;
  statusBarItems.length = 0;
}

export class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}

export class Range {
  constructor(
    readonly start: Position,
    readonly end: Position,
  ) {}
}

export const ViewColumn = { Active: -1, Beside: -2 } as const;

export const StatusBarAlignment = { Left: 1, Right: 2 } as const;

export const TextEditorRevealType = {
  Default: 0,
  InCenter: 1,
  InCenterIfOutsideViewport: 2,
  AtTop: 3,
} as const;

/** The status bar item most recently created, for asserting what it renders. */
export interface StubStatusBarItem {
  text: string;
  tooltip: string;
  command: string;
  show: () => void;
  dispose: () => void;
}

export const statusBarItems: StubStatusBarItem[] = [];

export const window = {
  // Returns an editor rather than `undefined`: the real API resolves to one,
  // and a caller that reveals a range after opening would fail here for a
  // reason that has nothing to do with the code under test.
  showTextDocument: () => Promise.resolve({ revealRange: () => undefined }),
  showWarningMessage: (message: string): Promise<undefined> => {
    shownWarnings.push(message);
    return Promise.resolve(undefined);
  },
  createStatusBarItem: (): StubStatusBarItem => {
    const item: StubStatusBarItem = {
      text: '',
      tooltip: '',
      command: '',
      show: () => undefined,
      dispose: () => undefined,
    };
    statusBarItems.push(item);
    return item;
  },
};

export const workspace = {
  workspaceFolders: undefined as readonly { uri: Uri }[] | undefined,
  openTextDocument: () => Promise.resolve({ lineCount: 1 }),
  asRelativePath: (uri: Uri) => uri.path,
  findFiles: () => Promise.resolve([] as Uri[]),
};

/**
 * A numeric enum, mirrored because `suggestion-source` maps from it by value.
 * Only the members that map to something are listed; the rest are filtered out
 * there anyway.
 */
export const SymbolKind = {
  Class: 4,
  Interface: 10,
  Function: 11,
  Method: 5,
  Constructor: 8,
  Property: 6,
  Field: 7,
  Variable: 12,
  Constant: 13,
  Enum: 9,
  EnumMember: 21,
  Struct: 22,
  TypeParameter: 25,
  Module: 1,
  Namespace: 2,
} as const;
