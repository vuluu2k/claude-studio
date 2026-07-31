/**
 * The only module that touches the webview host API.
 *
 * Everything else in the UI talks to this typed facade, so components stay
 * testable in a plain DOM environment and message shapes are checked at compile
 * time against the shared protocol.
 */

import {
  PROTOCOL_VERSION,
  type HostToWebviewMessage,
  type WebviewToHostMessage,
} from '@claude-studio/shared';

interface VsCodeApi {
  postMessage(message: unknown): void;
}

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeApi;
  }
}

/**
 * `acquireVsCodeApi` may be called only once per webview load; calling it twice
 * throws. Cached here so React StrictMode's double-invoke cannot break it.
 */
const api: VsCodeApi | undefined = window.acquireVsCodeApi?.();

export function postToHost(message: WebviewToHostMessage): void {
  api?.postMessage(message);
}

export function sendReady(): void {
  postToHost({ type: 'webview/ready', protocolVersion: PROTOCOL_VERSION });
}

/** Subscribes to host messages. Returns the unsubscribe function. */
export function onHostMessage(listener: (message: HostToWebviewMessage) => void): () => void {
  const handler = (event: MessageEvent<unknown>): void => {
    const data = event.data;
    if (
      typeof data === 'object' &&
      data !== null &&
      typeof (data as { type?: unknown }).type === 'string'
    ) {
      listener(data as HostToWebviewMessage);
    }
  };
  window.addEventListener('message', handler);
  return () => {
    window.removeEventListener('message', handler);
  };
}

// State persistence (`getState`/`setState`) is deliberately not wired up: the
// view is registered with `retainContextWhenHidden`, so the DOM survives being
// hidden. If that changes, add it here rather than in components.
