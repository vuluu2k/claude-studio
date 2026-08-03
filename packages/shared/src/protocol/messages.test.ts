import { describe, expect, it } from 'vitest';

import { isWebviewToHostMessage, type WebviewToHostMessage } from './messages.js';

describe('isWebviewToHostMessage', () => {
  it('rejects anything that is not a tagged object', () => {
    for (const value of [null, undefined, 42, 'webview/ready', [], {}, { type: 7 }]) {
      expect(isWebviewToHostMessage(value)).toBe(false);
    }
  });

  it('rejects a plausible but unknown type', () => {
    expect(isWebviewToHostMessage({ type: 'webview/deleteEverything' })).toBe(false);
  });

  // The three that were added to the union and to the host router but not to
  // the guard. The webview sent them, the guard dropped them, and the router
  // never ran: the pickers would not change and `@` returned nothing. Named
  // individually because the type-level check cannot describe the symptom.
  it.each([
    ['webview/setEngineSetting', 'the model and permission pickers'],
    ['webview/searchFiles', '@-mention file search'],
    ['webview/reviewDecision', 'accepting or rejecting a reviewed file'],
  ])('accepts %s, without which %s is dead', (type) => {
    expect(isWebviewToHostMessage({ type })).toBe(true);
  });

  it('accepts every type the union declares', () => {
    const types: readonly WebviewToHostMessage['type'][] = [
      'webview/ready',
      'webview/listChats',
      'webview/openChat',
      'webview/newChat',
      'webview/submitPrompt',
      'webview/cancelTask',
      'webview/retryTask',
      'webview/executeCommand',
      'webview/requestState',
      'webview/searchFiles',
      'webview/setEngineSetting',
      'webview/reviewDecision',
      'webview/log',
    ];
    for (const type of types) {
      expect(isWebviewToHostMessage({ type })).toBe(true);
    }
  });
});
