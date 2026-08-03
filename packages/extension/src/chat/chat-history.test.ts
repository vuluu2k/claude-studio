import { nullLogger } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { ChatHistory, type IndexedChat, type TranscriptFileSystem } from './chat-history.js';

const ROOT = '/home/.claude/projects';
const CWD = '/repo/thing';
const DIRECTORY = `${ROOT}/-repo-thing`;

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

function fakeFs(files: Record<string, string>, times: Record<string, number> = {}) {
  return {
    readDirectory: (path: string) =>
      path === DIRECTORY
        ? Promise.resolve(Object.keys(files).map((name) => name.split('/').at(-1) ?? name))
        : Promise.reject(new Error(`ENOENT: ${path}`)),
    readFile: (path: string) => {
      const found = files[path];
      return found === undefined
        ? Promise.reject(new Error(`ENOENT: ${path}`))
        : Promise.resolve(found);
    },
    modifiedAt: (path: string) => Promise.resolve(times[path] ?? 0),
  } satisfies TranscriptFileSystem;
}

function fakeStore(initial: Record<string, IndexedChat> = {}) {
  let held = initial;
  return {
    get: () => held,
    update: (_key: string, value: Record<string, IndexedChat>) => {
      held = value;
      return Promise.resolve();
    },
    read: () => held,
  };
}

const line = (role: 'user' | 'assistant', text: string, at: string) =>
  JSON.stringify({
    type: role,
    timestamp: at,
    message: role === 'user' ? { content: text } : { content: [{ type: 'text', text }] },
  });

function build(files: Record<string, string>, store = fakeStore(), times = {}) {
  return {
    history: new ChatHistory({
      fs: fakeFs(files, times),
      projectsRoot: ROOT,
      cwd: CWD,
      store,
      logger: nullLogger,
    }),
    store,
  };
}

describe('ChatHistory.list', () => {
  it('is empty when the CLI has never opened this workspace', async () => {
    const { history } = build({});

    await expect(history.list()).resolves.toEqual([]);
  });

  it('finds conversations Studio never saw', async () => {
    const { history } = build({
      [`${DIRECTORY}/${ID_A}.jsonl`]: [
        line('user', 'Why is it slow?', '2026-08-01T10:00:00.000Z'),
        line('assistant', 'Because of the loop.', '2026-08-01T10:01:00.000Z'),
      ].join('\n'),
    });

    await expect(history.list()).resolves.toEqual([
      {
        sessionId: ID_A,
        title: 'Why is it slow?',
        updatedAt: Date.parse('2026-08-01T10:01:00.000Z'),
        origin: 'cli',
      },
    ]);
  });

  /**
   * The index is the tier that never had to guess, so its title wins. The disk
   * still contributes the timestamp when a chat moved on without Studio.
   */
  it('prefers the indexed title but takes the newer time', async () => {
    const store = fakeStore({ [ID_A]: { title: 'What Studio recorded', updatedAt: 100 } });
    const { history } = build(
      {
        [`${DIRECTORY}/${ID_A}.jsonl`]: line(
          'user',
          'What the transcript says',
          '2026-08-01T10:00:00.000Z',
        ),
      },
      store,
    );

    await expect(history.list()).resolves.toEqual([
      {
        sessionId: ID_A,
        title: 'What Studio recorded',
        updatedAt: Date.parse('2026-08-01T10:00:00.000Z'),
        origin: 'studio',
      },
    ]);
  });

  it('leaves out a transcript that yielded no readable turn', async () => {
    const { history } = build({
      [`${DIRECTORY}/${ID_A}.jsonl`]: '{"type":"queue-operation"}\ngarbage\n',
    });

    await expect(history.list()).resolves.toEqual([]);
  });

  it('orders newest first', async () => {
    const { history } = build({
      [`${DIRECTORY}/${ID_A}.jsonl`]: line('user', 'Older', '2026-07-01T10:00:00.000Z'),
      [`${DIRECTORY}/${ID_B}.jsonl`]: line('user', 'Newer', '2026-08-01T10:00:00.000Z'),
    });

    const chats = await history.list();

    expect(chats.map((chat) => chat.title)).toEqual(['Newer', 'Older']);
  });
});

describe('ChatHistory.read', () => {
  it('refuses a session id that is not the shape the CLI generates', async () => {
    // The id arrives from the webview and becomes a path segment.
    const { history } = build({ [`${DIRECTORY}/../../../etc/passwd`]: 'secrets' });

    await expect(history.read('../../../etc/passwd')).resolves.toEqual([]);
  });

  it('is empty rather than throwing when the transcript is gone', async () => {
    const { history } = build({});

    await expect(history.read(ID_A)).resolves.toEqual([]);
  });
});

describe('ChatHistory.record', () => {
  it('files every run of one chat under the id it opened with', () => {
    const { history, store } = build({});

    history.record(ID_A, 'First question', 10);
    // A resumed run reports a fresh session id for the same conversation.
    history.record(ID_B, 'Second question', 20);

    expect(store.read()).toEqual({ [ID_A]: { title: 'First question', updatedAt: 20 } });
  });

  it('opens a new entry once the chat is left', () => {
    const { history, store } = build({});

    history.record(ID_A, 'First chat', 10);
    history.startNewChat();
    history.record(ID_B, 'Second chat', 20);

    expect(store.read()).toEqual({
      [ID_A]: { title: 'First chat', updatedAt: 10 },
      [ID_B]: { title: 'Second chat', updatedAt: 20 },
    });
  });

  it('ignores a run with no session id', () => {
    const { history, store } = build({});

    history.record('', 'Nothing', 10);

    expect(store.read()).toEqual({});
  });
});
