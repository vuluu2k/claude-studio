/**
 * Extension host ↔ webview wire protocol.
 *
 * Both sides import this file, so adding a message without handling it is a
 * compile error rather than a runtime surprise (see the exhaustiveness checks
 * in the webview reducer and the host router).
 *
 * Everything here must be structured-cloneable: no functions, no class
 * instances, no `undefined`-only fields that matter.
 */

import { type ComposerCommand } from './chat-commands.js';
import { type ChatMessagePayload, type ChatSummary } from './chat-history.js';
import { type ModelOption } from './models.js';
import { type PermissionDecisionId, type PermissionPromptPayload } from './permission.js';
import { type EngineEventEnvelope, type RunOutcome } from './engine-events.js';
import { type TaskSnapshot } from './tasks.js';

/**
 * Protocol version. Bumped when a breaking change lands; the host refuses mismatches.
 *
 * 2: the sidebar stopped being a set of views. `webview/selectView`,
 * `host/viewChanged` and `HostInitMessage.activeView` are gone, and chat
 * history arrived — a webview built against 1 would render a tab strip for
 * views the host no longer knows about.
 *
 * 3: `host/engineSettings.models` carries `ModelOption`s instead of bare
 * strings. A webview built against 2 would read `.id` off a string and label
 * every model `undefined`.
 */
export const PROTOCOL_VERSION = 3;

export interface EngineAvailability {
  readonly available: boolean;
  readonly executable: string;
  readonly version?: string;
  readonly problem?: string;
}

export interface HostCapabilities {
  readonly protocolVersion: number;
  readonly extensionVersion: string;
  readonly workspaceName?: string;
  readonly engine: EngineAvailability;
}

import { type ReviewDecisionId, type ReviewFilePayload } from './review.js';
import { type PromptAttachment } from './attachments.js';
import { type ContextSuggestion } from './suggestions.js';

/* ------------------------------------------------------------------ */
/* webview → host                                                      */
/* ------------------------------------------------------------------ */

export interface WebviewReadyMessage {
  readonly type: 'webview/ready';
  readonly protocolVersion: number;
}

/** Open the history panel's data source. Answered by `host/chatList`. */
export interface WebviewListChatsMessage {
  readonly type: 'webview/listChats';
}

/**
 * Reopen a past conversation.
 *
 * The webview cannot restore the transcript itself: it keeps only what streamed
 * through it this session, and the point of the history panel is the chats it
 * never saw.
 */
export interface WebviewOpenChatMessage {
  readonly type: 'webview/openChat';
  readonly sessionId: string;
}

/**
 * The user started a new chat.
 *
 * Told to the host rather than kept in the webview so the index has an end for
 * the outgoing chat: without it, a chat abandoned mid-run keeps collecting the
 * next conversation's messages under its own title.
 */
export interface WebviewNewChatMessage {
  readonly type: 'webview/newChat';
}

export interface WebviewSubmitPromptMessage {
  readonly type: 'webview/submitPrompt';
  /** Correlates the request with the run the host creates for it. */
  readonly requestId: string;
  readonly prompt: string;
  /** Continue the given Claude Code session instead of starting a new one. */
  readonly resumeSessionId?: string;
  /**
   * Images pasted or dropped onto the composer.
   *
   * Absent rather than empty when there are none: `exactOptionalPropertyTypes`
   * is on, and every layer between here and the CLI can then treat "no images"
   * as the shape it already had.
   */
  readonly attachments?: readonly PromptAttachment[];
}

/**
 * Cancellation is expressed against the task, not the engine run: the task is
 * what the user sees, and it owns whichever run is currently in flight.
 */
export interface WebviewCancelTaskMessage {
  readonly type: 'webview/cancelTask';
  readonly taskId: string;
}

export interface WebviewRetryTaskMessage {
  readonly type: 'webview/retryTask';
  readonly taskId: string;
}

export interface WebviewExecuteCommandMessage {
  readonly type: 'webview/executeCommand';
  readonly commandId: string;
}

export interface WebviewRequestStateMessage {
  readonly type: 'webview/requestState';
}

export interface WebviewLogMessage {
  readonly type: 'webview/log';
  readonly level: 'debug' | 'info' | 'warn' | 'error';
  readonly message: string;
}

export interface WebviewReviewDecisionMessage {
  readonly type: 'webview/reviewDecision';
  /** Absent means "every file in the review". */
  readonly path?: string;
  readonly decision: ReviewDecisionId;
}

/** Opens the file beside the panel, scrolled to where the change is. */
export interface WebviewOpenReviewLineMessage {
  readonly type: 'webview/openReviewLine';
  readonly path: string;
  /** Zero-based line to reveal. */
  readonly line: number;
  /**
   * Whether the editor takes the caret.
   *
   * Absent means no, which is what a blocked permission prompt needs: the
   * question is still on screen and still waiting, so pulling focus out of it
   * to peek at a line would be taking the user off the thing they were asked.
   * The review bar wants the opposite — clicking a file there *is* the decision
   * to go and read it, and the hunk keybindings only reach the editor that has
   * focus.
   */
  readonly focus?: boolean;
}

export interface WebviewSearchFilesMessage {
  readonly type: 'webview/searchFiles';
  readonly query: string;
}

/**
 * The user's answer to a blocked write.
 *
 * The CLI run is stopped until this arrives, which is why the id is echoed
 * rather than assumed: a stale answer to an abandoned request must be
 * identifiable and dropped, not applied to whatever is pending now.
 */
export interface WebviewPermissionDecisionMessage {
  readonly type: 'webview/permissionDecision';
  readonly requestId: string;
  readonly decision: PermissionDecisionId;
  /**
   * Lines of the proposed write the user turned down, keyed
   * `hunkIndex:side:lineIndex`.
   *
   * Only meaningful alongside `accept`, and absent when the whole write was
   * taken as offered. The host rebuilds the tool's `new_string` from what is
   * left — probe V7 established that its version is what lands on disk.
   */
  readonly rejectedLines?: readonly string[];
}

/**
 * Engine settings the user can change from the composer.
 *
 * Values are plain strings rather than the CLI's own unions: `shared` must not
 * learn about `core`, and the host validates before anything reaches the CLI.
 */
export interface WebviewSetEngineSettingMessage {
  readonly type: 'webview/setEngineSetting';
  readonly setting: 'model' | 'permissionMode';
  readonly value: string;
}

export type WebviewToHostMessage =
  | WebviewReadyMessage
  | WebviewListChatsMessage
  | WebviewOpenChatMessage
  | WebviewNewChatMessage
  | WebviewSubmitPromptMessage
  | WebviewCancelTaskMessage
  | WebviewRetryTaskMessage
  | WebviewExecuteCommandMessage
  | WebviewRequestStateMessage
  | WebviewSearchFilesMessage
  | WebviewPermissionDecisionMessage
  | WebviewSetEngineSettingMessage
  | WebviewReviewDecisionMessage
  | WebviewOpenReviewLineMessage
  | WebviewLogMessage;

/* ------------------------------------------------------------------ */
/* host → webview                                                      */
/* ------------------------------------------------------------------ */

export interface HostInitMessage {
  readonly type: 'host/init';
  readonly capabilities: HostCapabilities;
  readonly tasks: readonly TaskSnapshot[];
  /**
   * Absolute path of the first workspace folder, when there is one.
   *
   * Sent so the composer can turn a file dropped from the Explorer into a
   * workspace-relative `@mention`. A drop gives the webview a `file://` URI and
   * nothing else — the browser does not hand out a path, and the webview has no
   * filesystem — so without this the only honest thing to write would be the
   * absolute path.
   */
  readonly workspaceRoot?: string;
}

/** Past conversations, newest first. */
export interface HostChatListMessage {
  readonly type: 'host/chatList';
  readonly chats: readonly ChatSummary[];
}

/**
 * A reopened conversation.
 *
 * `messages` is empty when the transcript could not be read — a chat whose
 * `.jsonl` a CLI upgrade has reshaped, or one purged from disk. That is a
 * degraded open, not a failed one: the session id is still good, so the next
 * prompt resumes the real conversation even though the webview shows nothing
 * above it. `restored` says which of the two happened, so the UI can be honest
 * instead of looking empty for no stated reason.
 */
export interface HostChatOpenedMessage {
  readonly type: 'host/chatOpened';
  readonly sessionId: string;
  readonly messages: readonly ChatMessagePayload[];
  readonly restored: boolean;
}

export interface HostRunStartedMessage {
  readonly type: 'host/runStarted';
  /** Echoes the submitting message so the webview can retire its pending state. */
  readonly requestId: string;
  readonly taskId: string;
}

export interface HostEngineEventMessage {
  readonly type: 'host/engineEvent';
  readonly taskId: string;
  readonly envelope: EngineEventEnvelope;
}

export interface HostRunFinishedMessage {
  readonly type: 'host/runFinished';
  readonly taskId: string;
  readonly outcome: RunOutcome;
  readonly errorMessage?: string;
}

export interface HostTasksChangedMessage {
  readonly type: 'host/tasksChanged';
  readonly tasks: readonly TaskSnapshot[];
}

export interface HostNoticeMessage {
  readonly type: 'host/notice';
  readonly severity: 'info' | 'warning' | 'error';
  readonly message: string;
}

export interface HostReviewChangedMessage {
  readonly type: 'host/reviewChanged';
  /** Empty means there is nothing awaiting review. */
  readonly files: readonly ReviewFilePayload[];
}

/**
 * A write is waiting on the user. Sent once; superseded only by its resolution.
 *
 * Requests arrive one at a time — probe V7 — so the webview renders at most one
 * of these, and does not need a queue of its own.
 */
export interface HostPermissionRequestedMessage {
  readonly type: 'host/permissionRequested';
  readonly prompt: PermissionPromptPayload;
  /**
   * The run that is blocked.
   *
   * Carried so the host can route the question to the chat that asked it. Every
   * chat receives the same broadcast, and one that answered another
   * conversation's prompt would be approving a write its user never requested.
   */
  readonly runId: string;
}

/**
 * The pending prompt is over, whoever ended it.
 *
 * Sent for a cancelled run and a dead process too, not only for a user's
 * answer: a prompt left on screen for a request nobody is waiting on any more
 * would invite an answer that goes nowhere.
 */
export interface HostPermissionResolvedMessage {
  readonly type: 'host/permissionResolved';
  readonly requestId: string;
}

export interface HostFileResultsMessage {
  readonly type: 'host/fileResults';
  /**
   * Files and symbols matching the query, already ranked by the host.
   *
   * Ranked there rather than here because the inputs — which editors are open,
   * what the language server knows — only exist on that side.
   */
  readonly suggestions: readonly ContextSuggestion[];
}

export interface HostEngineSettingsMessage {
  readonly type: 'host/engineSettings';
  /** The id in force — matches one of {@link models}, never a display name. */
  readonly model: string;
  /** What the backend in use accepts. CLI aliases and API ids are not swappable. */
  readonly models: readonly ModelOption[];
  readonly permissionMode: string;
  /**
   * Modes the picker may offer, or empty when the backend has none.
   *
   * Empty is a real state, not a loading one: permission modes are a CLI
   * concept, and offering them against the Messages API would be a control that
   * sets something nothing reads. The composer hides the picker instead.
   */
  readonly permissionModes: readonly string[];
  /** Slash commands the composer may offer: Studio's, the CLI's, and the user's own. */
  readonly commands: readonly ComposerCommand[];
}

export type HostToWebviewMessage =
  | HostInitMessage
  | HostChatListMessage
  | HostChatOpenedMessage
  | HostRunStartedMessage
  | HostEngineEventMessage
  | HostRunFinishedMessage
  | HostTasksChangedMessage
  | HostFileResultsMessage
  | HostPermissionRequestedMessage
  | HostPermissionResolvedMessage
  | HostEngineSettingsMessage
  | HostReviewChangedMessage
  | HostNoticeMessage;

/**
 * Runtime guard for messages arriving from the webview.
 *
 * A webview is a separate JS realm; treat its input as untrusted and validate
 * the discriminant before routing. Payload shapes are then narrowed by the
 * router's exhaustive switch.
 */
export function isWebviewToHostMessage(value: unknown): value is WebviewToHostMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const type: unknown = (value as { type?: unknown }).type;
  return typeof type === 'string' && KNOWN_WEBVIEW_MESSAGE_TYPES.has(type);
}

/**
 * Every webview message type, as a record rather than a set.
 *
 * A `Set<Union>` accepts a subset without complaint, and that is exactly how
 * this drifted: three message types were added to the union and to the host
 * router, but not here, so the guard rejected them and the router never saw
 * them. Nothing failed loudly — the pickers silently stopped changing and
 * `@` returned no files.
 *
 * `Record<Union, true>` is checked for completeness, so the next message type
 * added to `WebviewToHostMessage` is a compile error until it is listed here.
 */
const WEBVIEW_MESSAGE_TYPES: Record<WebviewToHostMessage['type'], true> = {
  'webview/ready': true,
  'webview/listChats': true,
  'webview/openChat': true,
  'webview/newChat': true,
  'webview/submitPrompt': true,
  'webview/cancelTask': true,
  'webview/retryTask': true,
  'webview/executeCommand': true,
  'webview/requestState': true,
  'webview/searchFiles': true,
  'webview/permissionDecision': true,
  'webview/setEngineSetting': true,
  'webview/reviewDecision': true,
  'webview/openReviewLine': true,
  'webview/log': true,
};

const KNOWN_WEBVIEW_MESSAGE_TYPES: ReadonlySet<string> = new Set(
  Object.keys(WEBVIEW_MESSAGE_TYPES),
);
