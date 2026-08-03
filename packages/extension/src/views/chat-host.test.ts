/**
 * Routing between side-by-side chats.
 *
 * The engine is still one of everything — one queue, one broadcaster, one
 * permission broker — so every chat is handed every message and decides. Get
 * that decision wrong and a user reads another conversation's output, or worse,
 * approves a write it never asked for. These tests are the guard on that.
 */

import { type CommandBus, type TaskQueue } from '@claude-studio/core';
import {
  nullLogger,
  PROTOCOL_VERSION,
  type EngineEventEnvelope,
  type HostCapabilities,
  type HostToWebviewMessage,
  type PermissionPromptPayload,
  type TaskSnapshot,
} from '@claude-studio/shared';
import { describe, expect, it, vi } from 'vitest';

import { type RunBroadcaster } from '../runtime/run-broadcaster.js';
import { ChatHost, type ChatHostDeps } from './chat-host.js';
import { ChatOwnership } from './chat-ownership.js';

const CAPABILITIES: HostCapabilities = {
  protocolVersion: PROTOCOL_VERSION,
  extensionVersion: '0.0.0',
  engine: { available: true, executable: 'claude' },
};

const envelope = (runId: string): EngineEventEnvelope => ({
  runId,
  seq: 1,
  timestamp: 1,
  event: { kind: 'text', text: 'hello' },
});

const prompt = (requestId: string): PermissionPromptPayload => ({
  requestId,
  toolName: 'Edit',
  path: 'a.ts',
  hunks: [],
  wholeFile: false,
});

/**
 * One engine, several chats — the arrangement the real extension uses.
 *
 * `broadcast` is what the RunBroadcaster does: hand the same message to every
 * host that is listening.
 */
function world() {
  const ownership = new ChatOwnership();
  const listeners: ((message: HostToWebviewMessage) => void)[] = [];
  let tasks: TaskSnapshot[] = [];
  let nextTask = 0;

  const taskQueue = {
    get snapshots() {
      return tasks;
    },
    onDidChange: () => ({ dispose: () => undefined }),
    enqueue: () => {
      nextTask += 1;
      const id = `task_${String(nextTask)}`;
      tasks = [
        ...tasks,
        {
          id,
          kind: 'ask',
          title: 't',
          state: 'running',
          createdAt: 1,
          updatedAt: 1,
          attempt: 1,
        },
      ];
      return id;
    },
    cancel: vi.fn(),
    retry: vi.fn(),
  } as unknown as TaskQueue;

  const deps: ChatHostDeps = {
    taskQueue,
    commandBus: { executeById: vi.fn(() => Promise.resolve()) } as unknown as CommandBus,
    broadcaster: {
      onMessage: (handler: (message: HostToWebviewMessage) => void) => {
        listeners.push(handler);
        return { dispose: () => undefined };
      },
    } as unknown as RunBroadcaster,
    logger: nullLogger,
    getCapabilities: () => CAPABILITIES,
    decideReview: vi.fn(),
    decidePermission: vi.fn(),
    searchFiles: () => Promise.resolve([]),
    setEngineSetting: () => Promise.resolve(),
    getEngineSettings: () => ({
      model: '',
      models: [],
      permissionMode: 'manual',
      permissionModes: [],
      commands: [],
    }),
    listChats: () => Promise.resolve([]),
    readChat: () => Promise.resolve([]),
    startNewChat: vi.fn(),
    openAtLine: () => Promise.resolve(),
    reveal: vi.fn(),
  };

  const chat = (id: string) => {
    const posted: HostToWebviewMessage[] = [];
    let receive: ((message: unknown) => void) | undefined;

    const host = new ChatHost({
      id,
      deps,
      ownership,
      webview: {
        postMessage: (message) => {
          posted.push(message);
          return Promise.resolve(true);
        },
        onDidReceiveMessage: (handler) => {
          receive = handler;
          return { dispose: () => undefined };
        },
      },
    });

    const send = async (message: unknown): Promise<void> => {
      receive?.(message);
      await Promise.resolve();
      await Promise.resolve();
    };

    return {
      host,
      posted,
      send,
      /** Opens the transport and clears the handshake traffic. */
      start: async () => {
        await send({ type: 'webview/ready', protocolVersion: PROTOCOL_VERSION });
        posted.length = 0;
      },
      /** Submits a prompt and returns the task it created. */
      submit: async (requestId: string) => {
        await send({ type: 'webview/submitPrompt', requestId, prompt: 'do a thing' });
        const started = posted.find((message) => message.type === 'host/runStarted');
        posted.length = 0;
        return started?.type === 'host/runStarted' ? started.taskId : '';
      },
    };
  };

  const broadcast = (message: HostToWebviewMessage): void => {
    for (const listener of listeners) {
      listener(message);
    }
  };

  const setRunId = (taskId: string, runId: string): void => {
    tasks = tasks.map((task) => (task.id === taskId ? { ...task, runId } : task));
  };

  return { ownership, chat, broadcast, setRunId };
}

describe('ChatHost routing', () => {
  it('shows a run only in the chat that started it', async () => {
    const { chat, broadcast } = world();
    const left = chat('left');
    const right = chat('right');
    await left.start();
    await right.start();

    const taskId = await left.submit('req_1');
    broadcast({ type: 'host/engineEvent', taskId, envelope: envelope('run_1') });

    expect(left.posted).toHaveLength(1);
    expect(right.posted).toHaveLength(0);
  });

  it('ends a run in the chat that started it', async () => {
    const { chat, broadcast } = world();
    const left = chat('left');
    const right = chat('right');
    await left.start();
    await right.start();

    const taskId = await left.submit('req_1');
    broadcast({ type: 'host/runFinished', taskId, outcome: 'success' });

    expect(left.posted.map((message) => message.type)).toEqual(['host/runFinished']);
    expect(right.posted).toHaveLength(0);
  });

  /**
   * The one that matters most. A permission prompt names a run, not a task, so
   * the wrong mapping puts someone else's write in front of the user with an
   * Accept button under it.
   */
  it('asks about a blocked write only in the chat that is blocked', async () => {
    const { chat, broadcast, setRunId } = world();
    const left = chat('left');
    const right = chat('right');
    await left.start();
    await right.start();

    const taskId = await left.submit('req_1');
    setRunId(taskId, 'run_1');

    broadcast({ type: 'host/permissionRequested', prompt: prompt('perm_1'), runId: 'run_1' });

    expect(left.posted).toHaveLength(1);
    expect(right.posted).toHaveLength(0);
  });

  it('takes a prompt down only where it was shown', async () => {
    const { chat, broadcast, setRunId } = world();
    const left = chat('left');
    const right = chat('right');
    await left.start();
    await right.start();

    const taskId = await left.submit('req_1');
    setRunId(taskId, 'run_1');
    broadcast({ type: 'host/permissionRequested', prompt: prompt('perm_1'), runId: 'run_1' });
    left.posted.length = 0;

    broadcast({ type: 'host/permissionResolved', requestId: 'perm_1' });

    expect(left.posted.map((message) => message.type)).toEqual(['host/permissionResolved']);
    expect(right.posted).toHaveLength(0);
  });

  it('drops a prompt for a run no chat here owns', async () => {
    const { chat, broadcast } = world();
    const only = chat('only');
    await only.start();

    broadcast({ type: 'host/permissionRequested', prompt: prompt('perm_1'), runId: 'unknown' });

    expect(only.posted).toHaveLength(0);
  });

  it('gives each chat only its own tasks', async () => {
    const { chat, broadcast } = world();
    const left = chat('left');
    const right = chat('right');
    await left.start();
    await right.start();

    const leftTask = await left.submit('req_1');
    const rightTask = await right.submit('req_2');

    broadcast({
      type: 'host/tasksChanged',
      tasks: [
        {
          id: leftTask,
          kind: 'ask',
          title: 'l',
          state: 'running',
          createdAt: 1,
          updatedAt: 1,
          attempt: 1,
        },
        {
          id: rightTask,
          kind: 'ask',
          title: 'r',
          state: 'running',
          createdAt: 1,
          updatedAt: 1,
          attempt: 1,
        },
      ],
    });

    const tasksIn = (posted: readonly HostToWebviewMessage[]) => {
      const message = posted.find((candidate) => candidate.type === 'host/tasksChanged');
      return message?.type === 'host/tasksChanged' ? message.tasks.map((task) => task.id) : [];
    };

    expect(tasksIn(left.posted)).toEqual([leftTask]);
    expect(tasksIn(right.posted)).toEqual([rightTask]);
  });

  /**
   * `Claude: Ask` from the palette belongs to no chat. The sidebar adopts those
   * so the run is visible somewhere rather than nowhere.
   */
  it('gives an unclaimed run to the fallback chat alone', async () => {
    const { ownership, chat, broadcast } = world();
    const sidebar = chat('sidebar');
    const panel = chat('panel');
    await sidebar.start();
    await panel.start();
    ownership.setFallback('sidebar');

    broadcast({ type: 'host/engineEvent', taskId: 'task_from_palette', envelope: envelope('r') });

    expect(sidebar.posted).toHaveLength(1);
    expect(panel.posted).toHaveLength(0);
  });

  it('still tells every chat about things that belong to none of them', async () => {
    const { chat, broadcast } = world();
    const left = chat('left');
    const right = chat('right');
    await left.start();
    await right.start();

    broadcast({ type: 'host/notice', severity: 'info', message: 'CLI updated' });

    expect(left.posted).toHaveLength(1);
    expect(right.posted).toHaveLength(1);
  });

  it('stops showing a closed chat its own runs', async () => {
    const { chat, broadcast } = world();
    const left = chat('left');
    await left.start();
    const taskId = await left.submit('req_1');

    left.host.dispose();
    broadcast({ type: 'host/engineEvent', taskId, envelope: envelope('run_1') });

    expect(left.posted).toHaveLength(0);
  });
});
