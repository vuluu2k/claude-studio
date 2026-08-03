/**
 * UI state.
 *
 * A single reducer over the host protocol: every state change is a message the
 * host sent or an action the user took, which makes the streaming behaviour
 * reproducible and unit-testable without React.
 */

import type {
  ChatSummary,
  ComposerCommand,
  ContextSuggestion,
  PermissionPromptPayload,
  EngineEvent,
  HostCapabilities,
  HostToWebviewMessage,
  ModelOption,
  TaskSnapshot,
  ReviewFilePayload,
} from '@claude-studio/shared';

export type { ComposerCommand };

/** One entry in the conversation/timeline. */
export interface TimelineEntry {
  readonly id: string;
  readonly taskId: string;
  readonly kind: EngineEvent['kind'];
  readonly text: string;
  readonly timestamp: number;
  /** Tool name for tool_use entries, so the UI can label them. */
  readonly toolName?: string;
  readonly isError?: boolean;
  /**
   * Who said it, when that cannot be inferred.
   *
   * A live entry is attributable by its `taskId` — the empty string is the
   * user, because only a locally-submitted prompt has no run behind it. A
   * restored entry has no run at all, so both speakers would look like the
   * user and a whole reopened conversation would read as a monologue.
   */
  readonly role?: 'user' | 'assistant';
  /**
   * Set while an entry is being built from token deltas. The final `text` event
   * for the same block carries the whole block, so it must replace what the
   * deltas accumulated rather than append to it.
   */
  readonly streaming?: boolean;
}

export interface UiState {
  readonly capabilities?: HostCapabilities;
  readonly tasks: readonly TaskSnapshot[];
  readonly entries: readonly TimelineEntry[];
  readonly notice?: { readonly severity: 'info' | 'warning' | 'error'; readonly message: string };
  /** requestId of a prompt submitted but not yet acknowledged. */
  readonly pendingRequestId?: string;
  /** Files awaiting review. Empty means Composer has nothing pending. */
  readonly review: readonly ReviewFilePayload[];
  /** Sessions older than this are not resumed. Moved forward by "New chat". */
  readonly chatStartedAt: number;
  /**
   * Set while a past conversation is open, and what the next prompt resumes.
   *
   * Without it a reopened chat would look continued but start a fresh session
   * the moment the user typed: the transcript on screen would have no bearing
   * on what the CLI had been told.
   */
  readonly resumedSessionId?: string;
  /** True while the history panel is showing. */
  readonly historyOpen: boolean;
  /** Past conversations, newest first. Empty until the host answers. */
  readonly chats: readonly ChatSummary[];
  /**
   * Set when a reopened chat's transcript could not be read.
   *
   * The panel needs to say so: an empty transcript under a title the user just
   * clicked otherwise reads as a bug, when in fact the session is intact and
   * only its recorded text was unavailable.
   */
  readonly restoreFailed?: boolean;
  /** Files and symbols matching the current @-query, ranked by the host. */
  readonly fileResults: readonly ContextSuggestion[];
  /**
   * The write Claude is blocked on, if any.
   *
   * At most one: probe V7 showed the CLI asks serially, so a queue here would
   * model a state the CLI never produces.
   */
  readonly permission?: PermissionPromptPayload;
  /** Engine settings the composer can change. Empty until the host reports them. */
  readonly engine: {
    readonly model: string;
    readonly models: readonly ModelOption[];
    readonly permissionMode: string;
    readonly permissionModes: readonly string[];
    readonly commands: readonly ComposerCommand[];
  };
  /**
   * Absolute workspace path, when the host reported one.
   *
   * The composer needs it to turn a file dropped from the Explorer into a
   * relative `@mention`; nothing else reads it.
   */
  readonly workspaceRoot?: string;
}

/**
 * Cap on retained chat entries. A long session streams thousands of events;
 * without a bound the webview heap grows for as long as the window is open.
 * The full history lives in the Claude Code session and is reachable by resume.
 */
const MAX_ENTRIES = 2000;

export const initialState: UiState = {
  tasks: [],
  entries: [],
  review: [],
  chatStartedAt: 0,
  historyOpen: false,
  chats: [],
  fileResults: [],
  engine: { model: '', models: [], permissionMode: '', permissionModes: [], commands: [] },
};

export type UiAction =
  | { readonly type: 'host'; readonly message: HostToWebviewMessage }
  | {
      readonly type: 'promptSubmitted';
      readonly requestId: string;
      readonly prompt: string;
      /** Passed in rather than read from the clock, so the reducer stays pure. */
      readonly timestamp: number;
    }
  | { readonly type: 'dismissNotice' }
  | { readonly type: 'newChat'; readonly timestamp: number }
  | { readonly type: 'setHistoryOpen'; readonly open: boolean }
  | {
      /**
       * Something Studio itself has to say, placed in the transcript.
       *
       * `/help` answers here rather than in a dialog: the question was asked in
       * the conversation, so the answer belongs in it and stays scrollable.
       */
      readonly type: 'localNote';
      readonly text: string;
      readonly timestamp: number;
    }
  | {
      /** Re-runs from an earlier turn, discarding everything after it. */
      readonly type: 'rewindTo';
      readonly entryId: string;
      readonly prompt: string;
      readonly timestamp: number;
    };

/**
 * Streaming text is coalesced into the trailing entry rather than appended as a
 * new one, so a 400-token answer is one paragraph instead of 400 list items.
 */
export function reducer(state: UiState, action: UiAction): UiState {
  switch (action.type) {
    case 'newChat': {
      // Clears the transcript and moves the resume cutoff forward. Tasks stay,
      // because those runs really happened — but the next message must not
      // quietly continue the conversation the user just asked to leave.
      //
      // `resumedSessionId` is dropped for the same reason: a new chat that
      // still resumed the reopened session would be new only on screen.
      const { resumedSessionId: _left, restoreFailed: _cleared, ...rest } = state;
      return {
        ...rest,
        entries: [],
        chatStartedAt: action.timestamp,
        historyOpen: false,
      };
    }

    case 'setHistoryOpen':
      return { ...state, historyOpen: action.open };

    case 'localNote':
      return {
        ...state,
        entries: appendCapped(state.entries, {
          id: `note-${String(action.timestamp)}`,
          taskId: '',
          kind: 'text',
          text: action.text,
          timestamp: action.timestamp,
          // Attributed to Claude so it renders as markdown and is not offered
          // for rewind — it is not a turn the user can re-ask.
          role: 'assistant',
        }),
      };

    case 'rewindTo': {
      const at = state.entries.findIndex((entry) => entry.id === action.entryId);
      const target = state.entries[at];
      if (target === undefined) {
        return state;
      }
      // Everything after the rewind point is discarded, and the edited prompt
      // replaces the turn itself. Keeping the old text would leave a
      // transcript that no longer describes what was actually asked.
      return {
        ...state,
        entries: [
          ...state.entries.slice(0, at),
          { ...target, text: action.prompt, timestamp: action.timestamp },
        ],
      };
    }

    case 'dismissNotice': {
      const { notice: _dismissed, ...rest } = state;
      return rest;
    }

    case 'promptSubmitted':
      return {
        ...state,
        pendingRequestId: action.requestId,
        entries: appendCapped(state.entries, {
          id: `local-${action.requestId}`,
          taskId: '',
          kind: 'text',
          text: action.prompt,
          timestamp: action.timestamp,
        }),
      };

    case 'host':
      return applyHostMessage(state, action.message);
  }
}

function applyHostMessage(state: UiState, message: HostToWebviewMessage): UiState {
  switch (message.type) {
    case 'host/init':
      return {
        ...state,
        capabilities: message.capabilities,
        tasks: message.tasks,
        ...(message.workspaceRoot === undefined ? {} : { workspaceRoot: message.workspaceRoot }),
      };

    case 'host/chatList':
      return { ...state, chats: message.chats };

    case 'host/chatOpened': {
      // The restored transcript replaces whatever was on screen: this is a
      // different conversation, not a continuation of the current one.
      const entries = message.messages.map((chatMessage, index) => ({
        id: `restored-${message.sessionId}-${String(index)}`,
        taskId: '',
        kind: 'text' as const,
        text: chatMessage.text,
        timestamp: chatMessage.timestamp,
        role: chatMessage.role,
      }));
      return {
        ...state,
        entries,
        resumedSessionId: message.sessionId,
        restoreFailed: !message.restored,
        historyOpen: false,
        // Everything already on screen belonged to the chat being left.
        review: [],
      };
    }

    case 'host/tasksChanged':
      return { ...state, tasks: message.tasks };

    case 'host/runStarted': {
      // The prompt is acknowledged; task state now comes from host/tasksChanged.
      if (state.pendingRequestId !== message.requestId) {
        return state;
      }
      const { pendingRequestId: _acknowledged, ...rest } = state;
      return rest;
    }

    case 'host/runFinished':
      if (message.outcome === 'success' || message.errorMessage === undefined) {
        return state;
      }
      return { ...state, notice: { severity: 'error', message: message.errorMessage } };

    case 'host/fileResults':
      return { ...state, fileResults: message.suggestions };

    case 'host/permissionRequested':
      return { ...state, permission: message.prompt };

    case 'host/permissionResolved': {
      // Only if it is still the one on screen: a late resolution for a prompt
      // already replaced would blank the current question.
      if (state.permission?.requestId !== message.requestId) {
        return state;
      }
      // Removed rather than set to undefined: exactOptionalPropertyTypes draws
      // a distinction between the two, and "no prompt" is absence.
      const { permission: _answered, ...rest } = state;
      return rest;
    }

    case 'host/engineSettings':
      return {
        ...state,
        engine: {
          model: message.model,
          models: message.models,
          permissionMode: message.permissionMode,
          permissionModes: message.permissionModes,
          commands: message.commands,
        },
      };

    case 'host/reviewChanged':
      return { ...state, review: message.files };

    case 'host/notice':
      return { ...state, notice: { severity: message.severity, message: message.message } };

    case 'host/engineEvent':
      return applyEngineEvent(state, message.taskId, message.envelope.event, {
        id: `${message.taskId}-${String(message.envelope.seq)}`,
        timestamp: message.envelope.timestamp,
      });
  }
}

function applyEngineEvent(
  state: UiState,
  taskId: string,
  event: EngineEvent,
  meta: { id: string; timestamp: number },
): UiState {
  const append = (entry: Omit<TimelineEntry, 'id' | 'taskId' | 'timestamp'>): UiState => ({
    ...state,
    entries: appendCapped(state.entries, {
      ...entry,
      id: meta.id,
      taskId,
      timestamp: meta.timestamp,
    }),
  });

  switch (event.kind) {
    case 'text': {
      const last = state.entries.at(-1);
      if (last?.kind === 'text' && last.taskId === taskId) {
        // A streamed entry already holds this block token by token; the final
        // event repeats it whole, so replace rather than append or it doubles.
        const text = last.streaming === true ? event.text : last.text + event.text;
        return {
          ...state,
          entries: [...state.entries.slice(0, -1), { ...last, text, streaming: false }],
        };
      }
      return append({ kind: 'text', text: event.text });
    }

    case 'text_delta': {
      const last = state.entries.at(-1);
      // Deltas coalesce into one entry so the UI renders a growing paragraph
      // rather than one entry per token.
      if (last?.kind === 'text' && last.taskId === taskId && last.streaming === true) {
        return {
          ...state,
          entries: [...state.entries.slice(0, -1), { ...last, text: last.text + event.text }],
        };
      }
      return append({ kind: 'text', text: event.text, streaming: true });
    }

    case 'thinking': {
      // Coalesced like text. Reasoning arrives in fragments, and one entry per
      // fragment turns a paragraph of thought into a wall of list items.
      const last = state.entries.at(-1);
      if (last?.kind === 'thinking' && last.taskId === taskId) {
        return {
          ...state,
          entries: [...state.entries.slice(0, -1), { ...last, text: last.text + event.text }],
        };
      }
      return append({ kind: 'thinking', text: event.text });
    }

    case 'tool_use':
      return append({
        kind: 'tool_use',
        text: summariseToolInput(event.name, event.input),
        toolName: event.name,
      });

    case 'tool_result':
      return event.isError
        ? append({ kind: 'tool_result', text: firstLine(event.content), isError: true })
        : state;

    case 'init':
      return append({
        kind: 'init',
        text: `${event.model} · ${event.permissionMode} · CLI ${event.cliVersion}`,
      });

    case 'result':
      return append({
        kind: 'result',
        text: `${event.outcome} · ${formatDuration(event.durationMs)} · $${event.totalCostUsd.toFixed(4)}`,
        isError: event.outcome === 'error',
      });

    case 'stderr':
      return append({ kind: 'stderr', text: event.text.trimEnd(), isError: true });

    case 'malformed':
      return append({ kind: 'malformed', text: event.reason, isError: true });

    // Hook, rate-limit and unmodelled lines are noise in the chat view; the
    // Timeline view (Milestone 2) renders them in full.
    case 'hook':
    case 'rate_limit':
    case 'raw':
      return state;
  }
}

/** Compact, human-readable label for a tool call. */
export function summariseToolInput(name: string, input: unknown): string {
  if (typeof input !== 'object' || input === null) {
    return name;
  }
  const record = input as Record<string, unknown>;
  for (const key of ['file_path', 'path', 'pattern', 'command', 'query', 'url']) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') {
      return `${name} · ${firstLine(value)}`;
    }
  }
  return name;
}

function firstLine(value: string, max = 120): string {
  const line = value.split('\n')[0] ?? '';
  return line.length <= max ? line : `${line.slice(0, max)}…`;
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${String(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/** Appends an entry, dropping the oldest once {@link MAX_ENTRIES} is reached. */
function appendCapped(
  entries: readonly TimelineEntry[],
  entry: TimelineEntry,
): readonly TimelineEntry[] {
  const next = [...entries, entry];
  return next.length <= MAX_ENTRIES ? next : next.slice(next.length - MAX_ENTRIES);
}
