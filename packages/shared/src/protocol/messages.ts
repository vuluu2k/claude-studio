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
import { type PermissionDecisionId, type PermissionPromptPayload } from './permission.js';
import { type EngineEventEnvelope, type RunOutcome } from './engine-events.js';
import { type TaskSnapshot } from './tasks.js';
import { type SidebarViewId } from './views.js';

/** Protocol version. Bumped when a breaking change lands; the host refuses mismatches. */
export const PROTOCOL_VERSION = 1;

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

/* ------------------------------------------------------------------ */
/* webview → host                                                      */
/* ------------------------------------------------------------------ */

export interface WebviewReadyMessage {
  readonly type: 'webview/ready';
  readonly protocolVersion: number;
}

export interface WebviewSelectViewMessage {
  readonly type: 'webview/selectView';
  readonly view: SidebarViewId;
}

export interface WebviewSubmitPromptMessage {
  readonly type: 'webview/submitPrompt';
  /** Correlates the request with the run the host creates for it. */
  readonly requestId: string;
  readonly prompt: string;
  /** Continue the given Claude Code session instead of starting a new one. */
  readonly resumeSessionId?: string;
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
  | WebviewSelectViewMessage
  | WebviewSubmitPromptMessage
  | WebviewCancelTaskMessage
  | WebviewRetryTaskMessage
  | WebviewExecuteCommandMessage
  | WebviewRequestStateMessage
  | WebviewSearchFilesMessage
  | WebviewPermissionDecisionMessage
  | WebviewSetEngineSettingMessage
  | WebviewReviewDecisionMessage
  | WebviewLogMessage;

/* ------------------------------------------------------------------ */
/* host → webview                                                      */
/* ------------------------------------------------------------------ */

export interface HostInitMessage {
  readonly type: 'host/init';
  readonly capabilities: HostCapabilities;
  readonly activeView: SidebarViewId;
  readonly tasks: readonly TaskSnapshot[];
}

export interface HostViewChangedMessage {
  readonly type: 'host/viewChanged';
  readonly view: SidebarViewId;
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
  /** Workspace-relative paths, already ranked by the host. */
  readonly files: readonly string[];
}

export interface HostEngineSettingsMessage {
  readonly type: 'host/engineSettings';
  readonly model: string;
  readonly models: readonly string[];
  readonly permissionMode: string;
  readonly permissionModes: readonly string[];
  /** Slash commands the composer may offer: Studio's, the CLI's, and the user's own. */
  readonly commands: readonly ComposerCommand[];
}

export type HostToWebviewMessage =
  | HostInitMessage
  | HostViewChangedMessage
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
  'webview/selectView': true,
  'webview/submitPrompt': true,
  'webview/cancelTask': true,
  'webview/retryTask': true,
  'webview/executeCommand': true,
  'webview/requestState': true,
  'webview/searchFiles': true,
  'webview/permissionDecision': true,
  'webview/setEngineSetting': true,
  'webview/reviewDecision': true,
  'webview/log': true,
};

const KNOWN_WEBVIEW_MESSAGE_TYPES: ReadonlySet<string> = new Set(
  Object.keys(WEBVIEW_MESSAGE_TYPES),
);
