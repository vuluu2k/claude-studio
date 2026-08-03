/**
 * The webview transport.
 *
 * These exist because this class is where a protocol change goes wrong quietly.
 * A message type added to the union but not to the router does not fail to
 * compile — the switch just never matches — and the symptom is a control that
 * stops responding with nothing in the log. That has already happened once in
 * this repo, to the guard rather than the router, and the comment in
 * `messages.ts` records it.
 *
 * Every test drives the provider the way the webview does: hand it a raw
 * message and assert on what came back out.
 */

import { type CommandBus, type TaskQueue } from '@claude-studio/core';
import {
  nullLogger,
  PROTOCOL_VERSION,
  type ChatMessagePayload,
  type ChatSummary,
  type HostCapabilities,
  type HostToWebviewMessage,
  type TaskSnapshot,
} from '@claude-studio/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type RunBroadcaster } from '../runtime/run-broadcaster.js';
import { resetVscodeStub, Uri } from '../test-support/vscode-stub.js';
import { ChatOwnership } from './chat-ownership.js';
import { SidebarViewProvider, type SidebarViewProviderDeps } from './sidebar-view-provider.js';

interface Harness {
  readonly provider: SidebarViewProvider;
  /** Everything the host posted to the webview, in order. */
  readonly posted: HostToWebviewMessage[];
  /** Sends a message the way the webview would. */
  readonly send: (message: unknown) => Promise<void>;
  readonly calls: {
    permission: { requestId: string; decision: string; rejectedLines: readonly string[] }[];
    opened: { path: string; line: number }[];
    newChats: number;
  };
}

const CHATS: readonly ChatSummary[] = [
  { sessionId: 'a', title: 'Earlier', updatedAt: 5, origin: 'studio' },
];

const MESSAGES: readonly ChatMessagePayload[] = [{ role: 'user', text: 'hello', timestamp: 1 }];

function harness(overrides: Partial<SidebarViewProviderDeps> = {}): Harness {
  const posted: HostToWebviewMessage[] = [];
  let receive: ((message: unknown) => void) | undefined;

  const calls: Harness['calls'] = { permission: [], opened: [], newChats: 0 };

  const capabilities: HostCapabilities = {
    protocolVersion: PROTOCOL_VERSION,
    extensionVersion: '0.0.0',
    engine: { available: true, executable: 'claude' },
  };

  const taskQueue = {
    snapshots: [] as readonly TaskSnapshot[],
    onDidChange: () => ({ dispose: () => undefined }),
    enqueue: vi.fn(() => 'task_1'),
    cancel: vi.fn(),
    retry: vi.fn(),
  } as unknown as TaskQueue;

  const provider = new SidebarViewProvider({
    extensionUri: Uri.file('/ext'),
    taskQueue,
    commandBus: { executeById: vi.fn(() => Promise.resolve()) } as unknown as CommandBus,
    broadcaster: { onMessage: () => ({ dispose: () => undefined }) } as unknown as RunBroadcaster,
    logger: nullLogger,
    getCapabilities: () => capabilities,
    decideReview: vi.fn(),
    decidePermission: (requestId, decision, rejectedLines) => {
      calls.permission.push({ requestId, decision, rejectedLines });
    },
    searchFiles: () =>
      Promise.resolve([{ value: 'src/a.ts', label: 'a.ts', kind: 'file' as const }]),
    setEngineSetting: () => Promise.resolve(),
    getEngineSettings: () => ({
      model: 'opus',
      models: [{ id: 'opus', label: 'Opus', detail: 'Deepest reasoning' }],
      permissionMode: 'manual',
      permissionModes: ['manual'],
      commands: [],
    }),
    listChats: () => Promise.resolve(CHATS),
    readChat: () => Promise.resolve(MESSAGES),
    startNewChat: () => {
      calls.newChats += 1;
    },
    openAtLine: (path, line) => {
      calls.opened.push({ path, line });
      return Promise.resolve();
    },
    reveal: () => undefined,
    ownership: new ChatOwnership(),
    ...overrides,
  });

  // Narrower than `vscode.WebviewView` on purpose: this is every member the
  // provider touches, and widening it to the real interface would mean
  // inventing two dozen properties nothing reads.
  const view = {
    webview: {
      options: {},
      html: '',
      cspSource: 'self',
      asWebviewUri: (uri: Uri) => uri,
      postMessage: (message: HostToWebviewMessage) => {
        posted.push(message);
        return Promise.resolve(true);
      },
      onDidReceiveMessage: (handler: (message: unknown) => void) => {
        receive = handler;
        return { dispose: () => undefined };
      },
    },
    onDidDispose: () => ({ dispose: () => undefined }),
    show: () => undefined,
  };

  provider.resolveWebviewView(view as unknown as Parameters<typeof provider.resolveWebviewView>[0]);

  const send = async (message: unknown): Promise<void> => {
    receive?.(message);
    // The router is async; let its awaits settle before asserting.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };

  return { provider, posted, send, calls };
}

/** Opens the transport, which every other message needs. */
async function ready(h: Harness): Promise<void> {
  await h.send({ type: 'webview/ready', protocolVersion: PROTOCOL_VERSION });
  h.posted.length = 0;
}

beforeEach(() => {
  resetVscodeStub();
});

describe('handshake', () => {
  it('stays silent until the webview has agreed on a protocol', async () => {
    const h = harness();

    // No `webview/ready`: posting into a webview that has not confirmed the
    // shape would send it messages it may not understand.
    await h.send({ type: 'webview/requestState' });

    expect(h.posted).toEqual([]);
  });

  it('refuses a webview built against a different protocol', async () => {
    const h = harness();

    await h.send({ type: 'webview/ready', protocolVersion: PROTOCOL_VERSION + 1 });

    expect(h.posted).toEqual([]);
  });

  it('sends capabilities and engine settings once ready', async () => {
    const h = harness();

    await h.send({ type: 'webview/ready', protocolVersion: PROTOCOL_VERSION });

    expect(h.posted.map((message) => message.type)).toEqual(['host/init', 'host/engineSettings']);
  });

  it('discards a message that is not one of ours', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/deleteEverything' });
    await h.send(null);
    await h.send('webview/ready');

    expect(h.posted).toEqual([]);
  });
});

describe('chat history', () => {
  it('answers a listing request', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/listChats' });

    expect(h.posted).toEqual([{ type: 'host/chatList', chats: CHATS }]);
  });

  it('returns a reopened chat with its transcript', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/openChat', sessionId: 'a' });

    expect(h.posted).toEqual([
      { type: 'host/chatOpened', sessionId: 'a', messages: MESSAGES, restored: true },
    ]);
  });

  /**
   * The session id is still good even when its transcript is not, so the reply
   * has to distinguish "nothing was said" from "we could not read it" — the
   * webview draws a different thing for each.
   */
  it('reports an unreadable transcript as unrestored, not as an empty chat', async () => {
    const h = harness({ readChat: () => Promise.resolve([]) });
    await ready(h);

    await h.send({ type: 'webview/openChat', sessionId: 'a' });

    expect(h.posted).toEqual([
      { type: 'host/chatOpened', sessionId: 'a', messages: [], restored: false },
    ]);
  });

  it('tells the host when a new chat starts', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/newChat' });

    expect(h.calls.newChats).toBe(1);
  });
});

describe('permission decisions', () => {
  it('passes a plain acceptance through with no struck lines', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/permissionDecision', requestId: 'r1', decision: 'accept' });

    expect(h.calls.permission).toEqual([
      { requestId: 'r1', decision: 'accept', rejectedLines: [] },
    ]);
  });

  /**
   * The struck lines decide what actually gets written to the user's file, so
   * losing them here would silently apply a change they turned down.
   */
  it('carries struck lines through to the host', async () => {
    const h = harness();
    await ready(h);

    await h.send({
      type: 'webview/permissionDecision',
      requestId: 'r1',
      decision: 'accept',
      rejectedLines: ['0:added:1'],
    });

    expect(h.calls.permission).toEqual([
      { requestId: 'r1', decision: 'accept', rejectedLines: ['0:added:1'] },
    ]);
  });
});

describe('review navigation', () => {
  it('asks the host to open the file at the line', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/openReviewLine', path: 'src/a.ts', line: 41 });

    expect(h.calls.opened).toEqual([{ path: 'src/a.ts', line: 41 }]);
  });
});

describe('prompts', () => {
  it('acknowledges a submitted prompt with the task it created', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/submitPrompt', requestId: 'req_1', prompt: 'do a thing' });

    expect(h.posted).toEqual([{ type: 'host/runStarted', requestId: 'req_1', taskId: 'task_1' }]);
  });

  it('ignores a prompt that is only whitespace', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/submitPrompt', requestId: 'req_1', prompt: '   ' });

    expect(h.posted).toEqual([]);
  });
});

describe('file search', () => {
  it('answers an @-mention query', async () => {
    const h = harness();
    await ready(h);

    await h.send({ type: 'webview/searchFiles', query: 'a' });

    expect(h.posted).toEqual([
      {
        type: 'host/fileResults',
        suggestions: [{ value: 'src/a.ts', label: 'a.ts', kind: 'file' }],
      },
    ]);
  });
});

describe('engine settings', () => {
  /**
   * The echo must follow the write, not race it. Answering from a snapshot
   * taken before the setting landed is what made the model picker need two
   * clicks: the first sent the change and got the old value back.
   */
  it('echoes settings only after the change has been applied', async () => {
    const order: string[] = [];
    const h = harness({
      setEngineSetting: async () => {
        await Promise.resolve();
        order.push('applied');
      },
      getEngineSettings: () => {
        order.push('read');
        return {
          model: 'sonnet',
          models: [{ id: 'sonnet', label: 'Sonnet', detail: 'Balanced' }],
          permissionMode: 'manual',
          permissionModes: ['manual'],
          commands: [],
        };
      },
    });
    await ready(h);
    order.length = 0;

    await h.send({ type: 'webview/setEngineSetting', setting: 'model', value: 'sonnet' });

    expect(order).toEqual(['applied', 'read']);
    expect(h.posted.at(-1)).toMatchObject({ type: 'host/engineSettings', model: 'sonnet' });
  });
});
