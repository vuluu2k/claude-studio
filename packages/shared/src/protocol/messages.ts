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

export type WebviewToHostMessage =
  | WebviewReadyMessage
  | WebviewSelectViewMessage
  | WebviewSubmitPromptMessage
  | WebviewCancelTaskMessage
  | WebviewRetryTaskMessage
  | WebviewExecuteCommandMessage
  | WebviewRequestStateMessage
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

export type HostToWebviewMessage =
  | HostInitMessage
  | HostViewChangedMessage
  | HostRunStartedMessage
  | HostEngineEventMessage
  | HostRunFinishedMessage
  | HostTasksChangedMessage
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

const KNOWN_WEBVIEW_MESSAGE_TYPES: ReadonlySet<string> = new Set<WebviewToHostMessage['type']>([
  'webview/ready',
  'webview/selectView',
  'webview/submitPrompt',
  'webview/cancelTask',
  'webview/retryTask',
  'webview/executeCommand',
  'webview/requestState',
  'webview/log',
]);
