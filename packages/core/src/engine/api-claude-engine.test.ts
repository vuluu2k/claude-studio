import { nullLogger, type EngineEvent } from '@claude-studio/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  ApiClaudeEngine,
  buildRequestBody,
  type AnthropicLike,
  type ApiToolExecutor,
} from './api-claude-engine.js';
import { type ApiStreamEvent } from './api-stream-mapper.js';
import { DEFAULT_API_ENGINE_CONFIG, resolveAuth, type ApiEngineConfig } from './engine-config.js';

let counter = 0;
const ids = { short: (prefix: string) => `${prefix}_${String(++counter)}`, uuid: () => 'uuid' };

/** One turn's worth of stream events. */
const textTurn = (text: string): ApiStreamEvent[] => [
  { type: 'message_start', message: { usage: { input_tokens: 5 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
];

const toolTurn = (id: string, name: string, json: string): ApiStreamEvent[] => [
  { type: 'message_start', message: { usage: { input_tokens: 5 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id, name } },
  {
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'input_json_delta', partial_json: json },
  },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 3 } },
];

/** A client that replays scripted turns and records what it was asked. */
function fakeClient(turns: ApiStreamEvent[][]) {
  const bodies: Record<string, unknown>[] = [];
  let turn = 0;

  const client: AnthropicLike = {
    messages: {
      stream: (body) => {
        bodies.push(body);
        const events = turns[turn] ?? textTurn('');
        turn += 1;
        return (async function* () {
          for (const event of events) {
            await Promise.resolve();
            yield event;
          }
        })();
      },
    },
  };
  return { client, bodies, requests: () => turn };
}

function engine(options: {
  turns: ApiStreamEvent[][];
  executor?: ApiToolExecutor;
  config?: Partial<ApiEngineConfig>;
}) {
  const fake = fakeClient(options.turns);
  const subject = new ApiClaudeEngine({
    ids,
    logger: nullLogger,
    getConfig: () => ({ ...DEFAULT_API_ENGINE_CONFIG, ...options.config }),
    ...(options.executor === undefined ? {} : { toolExecutor: options.executor }),
    createClient: () => fake.client,
  });
  return { subject, ...fake };
}

async function collect(events: AsyncIterable<EngineEvent>): Promise<EngineEvent[]> {
  const out: EngineEvent[] = [];
  for await (const event of events) {
    out.push(event);
  }
  return out;
}

const readTool: ApiToolExecutor = {
  tools: [{ name: 'Read', description: 'Read a file', inputSchema: { type: 'object' } }],
  execute: () => Promise.resolve({ content: 'file contents', isError: false }),
};

describe('a plain answer', () => {
  it('streams text and settles as success', async () => {
    const { subject } = engine({ turns: [textTurn('Hello')] });

    const run = subject.stream({ prompt: 'hi', mode: 'plan' });
    const events = await collect(run.events);
    const summary = await run.completed;

    expect(events.map((event) => event.kind)).toEqual(['init', 'text_delta', 'text', 'result']);
    expect(summary.outcome).toBe('success');
    expect(summary.text).toBe('Hello');
  });

  /**
   * The CLI reports its session on the `system/init` line, so callers await it.
   * Here the id exists before the first request, and resolving it late would
   * make every caller wait for no reason.
   */
  it('knows its session id before any token arrives', async () => {
    const { subject } = engine({ turns: [textTurn('ok')] });

    const run = subject.stream({ prompt: 'hi', mode: 'plan' });

    await expect(run.sessionId).resolves.toMatch(/^sess_/u);
    await collect(run.events);
  });

  it('reports no cost rather than a guessed one', async () => {
    const { subject } = engine({ turns: [textTurn('ok')] });

    const run = subject.stream({ prompt: 'hi', mode: 'plan' });
    await collect(run.events);

    // The Messages API does not return a price. Zero is the honest answer.
    await expect(run.completed).resolves.toMatchObject({ totalCostUsd: 0 });
  });
});

describe('the tool loop', () => {
  it('runs a tool and sends the result back for a second turn', async () => {
    const { subject, bodies, requests } = engine({
      turns: [toolTurn('toolu_1', 'Read', '{"file_path":"/a.ts"}'), textTurn('Done')],
      executor: readTool,
    });

    const run = subject.stream({ prompt: 'read it', mode: 'edit' });
    const events = await collect(run.events);

    expect(requests()).toBe(2);
    expect(events.map((event) => event.kind)).toEqual([
      'init',
      'tool_use',
      'tool_result',
      'text_delta',
      'text',
      'result',
    ]);
    await expect(run.completed).resolves.toMatchObject({ outcome: 'success', text: 'Done' });

    // The second request carries the tool result, and the assistant turn that
    // asked for it — omitting either makes the API reject the conversation.
    const second = bodies[1]?.['messages'] as { role: string; content: unknown }[];
    expect(second.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
  });

  /**
   * All results in one user message. Splitting them across messages trains the
   * model to stop asking for tools in parallel.
   */
  it('returns several results in a single user turn', async () => {
    const twoTools: ApiStreamEvent[] = [
      { type: 'message_start', message: {} },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'a', name: 'Read' },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'b', name: 'Read' },
      },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
    ];
    const { subject, bodies } = engine({
      turns: [twoTools, textTurn('done')],
      executor: readTool,
    });

    await collect(subject.stream({ prompt: 'go', mode: 'edit' }).events);

    const second = bodies[1]?.['messages'] as { role: string; content: unknown }[];
    const results = second[2]?.content as unknown[];
    expect(second).toHaveLength(3);
    expect(results).toHaveLength(2);
  });

  it('passes a failing tool back as an error rather than ending the run', async () => {
    const failing: ApiToolExecutor = {
      tools: readTool.tools,
      execute: () => Promise.resolve({ content: 'no such file', isError: true }),
    };
    const { subject } = engine({
      turns: [toolTurn('t', 'Read', '{}'), textTurn('I could not read it')],
      executor: failing,
    });

    const run = subject.stream({ prompt: 'read', mode: 'edit' });
    const events = await collect(run.events);

    expect(events).toContainEqual({
      kind: 'tool_result',
      toolUseId: 't',
      isError: true,
      content: 'no such file',
    });
    await expect(run.completed).resolves.toMatchObject({ outcome: 'success' });
  });

  /** A model that keeps asking must still stop; otherwise a run never ends. */
  it('stops after a bounded number of turns', async () => {
    const forever = Array.from({ length: 40 }, () => toolTurn('t', 'Read', '{}'));
    const { subject, requests } = engine({ turns: forever, executor: readTool });

    await collect(subject.stream({ prompt: 'loop', mode: 'edit' }).events);

    expect(requests()).toBe(24);
  });
});

describe('read-only modes', () => {
  /**
   * The same asymmetry `cli-args.ts` enforces: a read-only intent cannot become
   * a writing one. There it is a permission mode; here the tools are simply
   * absent, which the model cannot argue with.
   */
  it.each(['plan', 'review'] as const)('sends no tools in %s mode', async (mode) => {
    const { subject, bodies } = engine({ turns: [textTurn('ok')], executor: readTool });

    await collect(subject.stream({ prompt: 'look', mode }).events);

    expect(bodies[0]).not.toHaveProperty('tools');
  });

  it.each(['edit', 'execute'] as const)('sends tools in %s mode', async (mode) => {
    const { subject, bodies } = engine({ turns: [textTurn('ok')], executor: readTool });

    await collect(subject.stream({ prompt: 'do', mode }).events);

    expect(bodies[0]?.['tools']).toEqual([
      { name: 'Read', description: 'Read a file', input_schema: { type: 'object' } },
    ]);
  });
});

describe('sessions', () => {
  it('replays a resumed transcript instead of starting over', async () => {
    const { subject, bodies } = engine({ turns: [textTurn('one'), textTurn('two')] });

    const first = subject.stream({ prompt: 'remember X', mode: 'execute' });
    await collect(first.events);
    const sessionId = await first.sessionId;

    const second = subject.resume(sessionId, { prompt: 'what did I say?' });
    await collect(second.events);

    const messages = bodies[1]?.['messages'] as { role: string }[];
    expect(messages.length).toBeGreaterThan(1);
  });
});

describe('cancellation', () => {
  it('settles as cancelled rather than as an error', async () => {
    const slow: AnthropicLike = {
      messages: {
        stream: (_body, options) =>
          (async function* () {
            await new Promise((resolve) => setTimeout(resolve, 5));
            options?.signal?.throwIfAborted();
            yield { type: 'message_start' };
          })(),
      },
    };
    const subject = new ApiClaudeEngine({
      ids,
      logger: nullLogger,
      getConfig: () => DEFAULT_API_ENGINE_CONFIG,
      createClient: () => slow,
    });

    const run = subject.stream({ prompt: 'hi', mode: 'plan' });
    run.cancel();
    await collect(run.events);

    await expect(run.completed).resolves.toMatchObject({ outcome: 'cancelled' });
  });
});

describe('buildRequestBody', () => {
  const base = {
    config: DEFAULT_API_ENGINE_CONFIG,
    request: { prompt: 'p', mode: 'edit' } as const,
    messages: [],
    tools: [],
  };

  it('frames the mode in the system prompt', () => {
    expect(String(buildRequestBody(base)['system'])).toContain('EDIT mode');
  });

  it('appends the caller-supplied system text after the framing', () => {
    const body = buildRequestBody({
      ...base,
      request: { prompt: 'p', mode: 'edit', systemPromptAppend: 'Workspace memory here' },
    });

    expect(String(body['system'])).toMatch(/EDIT mode[\s\S]*Workspace memory here/u);
  });

  /**
   * An empty effort is "leave the API default alone", which has no spelling on
   * the wire — sending `''` is rejected as an unknown level.
   */
  it('omits effort entirely when unset', () => {
    expect(buildRequestBody(base)).not.toHaveProperty('output_config');
  });

  it('sends effort when set', () => {
    const body = buildRequestBody({
      ...base,
      config: { ...DEFAULT_API_ENGINE_CONFIG, effort: 'high' },
    });

    expect(body['output_config']).toEqual({ effort: 'high' });
  });
});

describe('engine lifecycle', () => {
  it('forgets a run once it has finished', async () => {
    const { subject } = engine({ turns: [textTurn('ok')] });

    const run = subject.stream({ prompt: 'hi', mode: 'plan' });
    await collect(run.events);
    await run.completed;

    expect(subject.activeRuns).toEqual([]);
  });

  it('cancelling an unknown run is not an error', async () => {
    const { subject } = engine({ turns: [] });

    await expect(subject.cancel('run_nope')).resolves.toBeUndefined();
  });

  it('answers without tools when no executor was supplied', async () => {
    const { subject, bodies } = engine({ turns: [textTurn('ok')] });

    await collect(subject.stream({ prompt: 'hi', mode: 'edit' }).events);

    expect(bodies[0]).not.toHaveProperty('tools');
  });
});

describe('failures', () => {
  it('reports a transport failure as an error outcome, not a rejection', async () => {
    const broken: AnthropicLike = {
      messages: {
        stream: () =>
          (async function* () {
            await Promise.resolve();
            throw new Error('connection refused');
            yield { type: 'never' };
          })(),
      },
    };
    const subject = new ApiClaudeEngine({
      ids,
      logger: nullLogger,
      getConfig: () => DEFAULT_API_ENGINE_CONFIG,
      createClient: () => broken,
    });

    const run = subject.stream({ prompt: 'hi', mode: 'plan' });
    const events = await collect(run.events);

    expect(events).toContainEqual({ kind: 'stderr', text: 'connection refused' });
    await expect(run.completed).resolves.toMatchObject({
      outcome: 'error',
      errorMessage: 'connection refused',
    });
  });
});

describe('tool schema passthrough', () => {
  it('sends the schema verbatim', async () => {
    const schema = {
      type: 'object',
      properties: { file_path: { type: 'string' } },
      required: ['file_path'],
    };
    const executor: ApiToolExecutor = {
      tools: [{ name: 'Read', description: 'd', inputSchema: schema }],
      execute: vi.fn(() => Promise.resolve({ content: '', isError: false })),
    };
    const { subject, bodies } = engine({ turns: [textTurn('ok')], executor });

    await collect(subject.stream({ prompt: 'x', mode: 'edit' }).events);

    expect((bodies[0]?.['tools'] as { input_schema: unknown }[])[0]?.input_schema).toBe(schema);
  });
});

/**
 * A key and a bearer token cannot both be sent: the SDK adds a header for each
 * field it is given, and the API rejects a request carrying `x-api-key` and
 * `Authorization` together. Deciding once, centrally, is what stops that
 * combination ever being built.
 */
describe('resolveAuth', () => {
  const config = (over: Partial<ApiEngineConfig>) => ({ ...DEFAULT_API_ENGINE_CONFIG, ...over });

  it('sends the key when only a key is set', () => {
    expect(resolveAuth(config({ apiKey: 'sk-1' }))).toEqual({ kind: 'apiKey', value: 'sk-1' });
  });

  it('sends the token when only a token is set', () => {
    expect(resolveAuth(config({ authToken: 'tok' }))).toEqual({ kind: 'authToken', value: 'tok' });
  });

  it('picks the key, never both, when both are set', () => {
    expect(resolveAuth(config({ apiKey: 'sk-1', authToken: 'tok' }))).toEqual({
      kind: 'apiKey',
      value: 'sk-1',
    });
  });

  /** Not "unauthenticated" — the SDK still resolves its own env sources. */
  it('reports none when neither is configured here', () => {
    expect(resolveAuth(config({}))).toEqual({ kind: 'none' });
  });
});
