/**
 * The Messages API as an engine.
 *
 * `claude-engine.ts` says a different adapter should implement the same
 * contract and require no changes anywhere else. This is that adapter, and the
 * claim held: the task queue, the broadcaster, the Timeline and the whole
 * webview are untouched.
 *
 * What does *not* carry over is everything the CLI was doing for us. The
 * Messages API is one endpoint. There is no agent loop, no tools, no
 * permission protocol, no session store — so this file contains the loop, and
 * the tools arrive through `ApiToolExecutor` from a caller that knows how to
 * gate them. That division keeps `core` transport-only: it can drive a tool it
 * has never heard of, and it cannot decide on its own that a write is allowed.
 *
 * Sessions are held in memory. The API is stateless, so "resume" means
 * replaying a transcript this process still has — it survives a new run, not a
 * window reload. The CLI backend's `--resume` reads from disk and does survive
 * one; a user switching backends should be told, not left to discover it.
 */

import Anthropic from '@anthropic-ai/sdk';
import {
  AsyncQueue,
  createDeferred,
  DisposableStore,
  type EngineEvent,
  type EngineRunId,
  type EngineUsage,
  type IdGenerator,
  type ILogger,
  type RunOutcome,
} from '@claude-studio/shared';

import {
  type ClaudeEngine,
  type EngineRequest,
  type EngineRun,
  type EngineRunSummary,
  type EngineStreamRequest,
} from './claude-engine.js';
import { addUsage, ApiStreamMapper, type ApiStreamEvent } from './api-stream-mapper.js';
import { resolveAuth, type ApiEngineConfig, type EngineMode } from './engine-config.js';

/** A tool the model may call. The schema is passed to the API verbatim. */
export interface ApiTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface ApiToolOutcome {
  readonly content: string;
  readonly isError: boolean;
}

/**
 * Runs the tools.
 *
 * Injected rather than implemented here because executing a tool is a policy
 * decision — whether this write may land, whether that command may run — and
 * `core` is deliberately the wrong place to make it. The extension supplies an
 * executor that goes through the permission queue.
 */
export interface ApiToolExecutor {
  readonly tools: readonly ApiTool[];
  readonly execute: (name: string, input: unknown, signal: AbortSignal) => Promise<ApiToolOutcome>;
}

export interface ApiClaudeEngineDeps {
  readonly ids: IdGenerator;
  readonly logger: ILogger;
  readonly getConfig: () => ApiEngineConfig;
  /** Absent means no tools: the model can answer, but cannot act. */
  readonly toolExecutor?: ApiToolExecutor;
  /** Injected so tests can drive a fake instead of the network. */
  readonly createClient?: (config: ApiEngineConfig) => AnthropicLike;
}

/** The slice of the SDK this uses. Structural, so the real client satisfies it. */
export interface AnthropicLike {
  readonly messages: {
    readonly stream: (
      body: Record<string, unknown>,
      options?: { signal?: AbortSignal },
    ) => AsyncIterable<ApiStreamEvent>;
  };
}

/** Mode → how the model is told to behave, mirroring the CLI's mode policies. */
const MODE_FRAMING: Readonly<Record<EngineMode, string>> = {
  plan: 'You are running inside Claude Studio in PLAN mode. Investigate and produce a concrete, ordered plan. Do not modify any file.',
  review:
    'You are running inside Claude Studio in REVIEW mode. Read and critique the code. Do not modify any file.',
  edit: 'You are running inside Claude Studio in EDIT mode. Apply the requested change. Every edit is surfaced to the user for review before it is kept.',
  execute: 'You are running inside Claude Studio in EXECUTE mode. Carry out the approved plan.',
};

/**
 * Modes that may not act, whatever tools exist.
 *
 * The same asymmetry `cli-args.ts` enforces for the CLI: a read-only intent
 * cannot be raised into a writing one. There it is a permission mode; here the
 * tools are simply not sent, so there is nothing for the model to call.
 */
const READ_ONLY_MODES: ReadonlySet<EngineMode> = new Set<EngineMode>(['plan', 'review']);

/** Cap on tool round trips, so a loop that will not settle still ends. */
const MAX_TURNS = 24;

export class ApiClaudeEngine implements ClaudeEngine {
  readonly #deps: ApiClaudeEngineDeps;
  readonly #logger: ILogger;
  readonly #runs = new Map<EngineRunId, ApiEngineRun>();
  /** sessionId → transcript. In memory: see the file comment. */
  readonly #sessions = new Map<string, MessageParam[]>();
  #lastSessionId: string | undefined;
  #disposed = false;

  constructor(deps: ApiClaudeEngineDeps) {
    this.#deps = deps;
    this.#logger = deps.logger.child('api-engine');
  }

  plan(request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'plan' });
  }
  execute(request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'execute' });
  }
  edit(request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'edit' });
  }
  review(request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'review' });
  }

  continue(request: EngineRequest): EngineRun {
    return this.stream({
      ...request,
      mode: 'execute',
      ...(this.#lastSessionId === undefined ? {} : { resumeSessionId: this.#lastSessionId }),
    });
  }

  resume(sessionId: string, request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'execute', resumeSessionId: sessionId });
  }

  stream(request: EngineStreamRequest): EngineRun {
    const runId: EngineRunId = this.#deps.ids.short('run');
    const config = this.#deps.getConfig();
    const sessionId = request.resumeSessionId ?? this.#deps.ids.short('sess');

    const run = new ApiEngineRun({
      runId,
      sessionId,
      request,
      config,
      logger: this.#logger.child(runId),
      client: (this.#deps.createClient ?? defaultClient)(config),
      // Read-only intents get no tools at all, rather than tools they are asked
      // not to use. An instruction can be argued with; an absent tool cannot.
      ...(this.#deps.toolExecutor === undefined || READ_ONLY_MODES.has(request.mode)
        ? {}
        : { toolExecutor: this.#deps.toolExecutor }),
      history: this.#sessions.get(sessionId) ?? [],
      onTranscript: (messages) => {
        this.#sessions.set(sessionId, messages);
        this.#lastSessionId = sessionId;
      },
      onFinished: () => {
        this.#runs.delete(runId);
      },
    });

    this.#runs.set(runId, run);
    return run;
  }

  async cancel(runId: EngineRunId): Promise<void> {
    const run = this.#runs.get(runId);
    if (run === undefined) {
      return;
    }
    run.cancel();
    await run.completed;
  }

  get activeRuns(): readonly EngineRunId[] {
    return [...this.#runs.keys()];
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const run of [...this.#runs.values()]) {
      run.dispose();
    }
    this.#runs.clear();
    this.#sessions.clear();
  }
}

/** One entry in a transcript. Structural, to avoid leaking SDK types upward. */
interface MessageParam {
  readonly role: 'user' | 'assistant';
  readonly content: unknown;
}

interface ApiEngineRunOptions {
  readonly runId: EngineRunId;
  readonly sessionId: string;
  readonly request: EngineStreamRequest;
  readonly config: ApiEngineConfig;
  readonly logger: ILogger;
  readonly client: AnthropicLike;
  readonly toolExecutor?: ApiToolExecutor;
  readonly history: readonly MessageParam[];
  readonly onTranscript: (messages: MessageParam[]) => void;
  readonly onFinished: () => void;
}

class ApiEngineRun implements EngineRun {
  readonly id: EngineRunId;
  readonly mode: EngineMode;

  readonly #options: ApiEngineRunOptions;
  readonly #store = new DisposableStore();
  readonly #queue = new AsyncQueue<EngineEvent>({ capacity: 5000, onOverflow: 'drop-oldest' });
  readonly #sessionIdDeferred = createDeferred<string>();
  readonly #completedDeferred = createDeferred<EngineRunSummary>();
  readonly #abort = new AbortController();
  readonly #startedAt = Date.now();

  #settled = false;
  #cancelled = false;

  constructor(options: ApiEngineRunOptions) {
    this.#options = options;
    this.id = options.runId;
    this.mode = options.request.mode;
    this.#store.add(this.#queue);

    void this.#drive();
  }

  get events(): AsyncIterable<EngineEvent> {
    return this.#queue;
  }

  get sessionId(): Promise<string> {
    return this.#sessionIdDeferred.promise;
  }

  get completed(): Promise<EngineRunSummary> {
    return this.#completedDeferred.promise;
  }

  cancel(): void {
    this.#cancelled = true;
    this.#abort.abort();
  }

  dispose(): void {
    this.cancel();
    this.#store.dispose();
  }

  async #drive(): Promise<void> {
    const { config, request, toolExecutor, sessionId } = this.#options;
    const messages: MessageParam[] = [...this.#options.history];
    let usage: EngineUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    let lastText = '';
    let turns = 0;

    // The session id is known up front — unlike the CLI, where it arrives on
    // the `system/init` line — so resume works from the first token.
    this.#sessionIdDeferred.resolve(sessionId);
    this.#queue.push({
      kind: 'init',
      sessionId,
      model: config.model,
      cwd: '',
      permissionMode: request.mode,
      tools: (toolExecutor?.tools ?? []).map((tool) => tool.name),
      mcpServers: [],
      cliVersion: '',
    });

    messages.push({ role: 'user', content: request.prompt });

    try {
      while (turns < MAX_TURNS) {
        turns += 1;
        const mapper = new ApiStreamMapper();

        const stream = this.#options.client.messages.stream(
          buildRequestBody({
            config,
            request,
            messages,
            tools: toolExecutor?.tools ?? [],
          }),
          { signal: this.#abort.signal },
        );

        for await (const event of stream) {
          for (const mapped of mapper.push(event)) {
            this.#queue.push(mapped);
          }
        }

        const outcome = mapper.outcome();
        usage = addUsage(usage, outcome.usage);
        lastText = outcome.text;

        if (outcome.toolUses.length === 0 || toolExecutor === undefined) {
          break;
        }

        // Every result goes back in one user message. Splitting them teaches
        // the model to stop asking for tools in parallel.
        const results: unknown[] = [];
        for (const use of outcome.toolUses) {
          const result = await toolExecutor.execute(use.name, use.input, this.#abort.signal);
          this.#queue.push({
            kind: 'tool_result',
            toolUseId: use.id,
            isError: result.isError,
            content: result.content,
          });
          results.push({
            type: 'tool_result',
            tool_use_id: use.id,
            content: result.content,
            is_error: result.isError,
          });
        }

        messages.push({
          role: 'assistant',
          content: assistantContent(outcome.toolUses, outcome.text),
        });
        messages.push({ role: 'user', content: results });
      }

      this.#options.onTranscript(messages);
      this.#settle('success', lastText, usage, turns);
    } catch (error) {
      if (this.#cancelled) {
        this.#settle('cancelled', lastText, usage, turns);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.#options.logger.error('api run failed', error);
      this.#queue.push({ kind: 'stderr', text: message });
      this.#settle('error', lastText, usage, turns, message);
    }
  }

  #settle(
    outcome: RunOutcome,
    text: string,
    usage: EngineUsage,
    turns: number,
    errorMessage?: string,
  ): void {
    if (this.#settled) {
      return;
    }
    this.#settled = true;

    const summary: EngineRunSummary = {
      runId: this.id,
      outcome,
      sessionId: this.#options.sessionId,
      text,
      durationMs: Date.now() - this.#startedAt,
      // Not reported by the Messages API: cost depends on the model's rates and
      // on cache hits. Left at zero rather than guessed — a made-up number in
      // the cost line is worse than an absent one.
      totalCostUsd: 0,
      usage,
      ...(errorMessage === undefined ? {} : { errorMessage }),
    };

    this.#queue.push({
      kind: 'result',
      outcome,
      sessionId: this.#options.sessionId,
      text,
      durationMs: summary.durationMs,
      numTurns: turns,
      totalCostUsd: 0,
      usage,
      ...(errorMessage === undefined ? {} : { apiErrorStatus: errorMessage }),
    });

    this.#queue.close();
    this.#completedDeferred.resolve(summary);
    this.#options.onFinished();
  }
}

/** Rebuilds the assistant turn the API needs echoed back, tool calls included. */
function assistantContent(
  toolUses: readonly { id: string; name: string; input: unknown }[],
  text: string,
): unknown[] {
  const blocks: unknown[] = [];
  if (text !== '') {
    blocks.push({ type: 'text', text });
  }
  for (const use of toolUses) {
    blocks.push({ type: 'tool_use', id: use.id, name: use.name, input: use.input });
  }
  return blocks;
}

export function buildRequestBody(input: {
  readonly config: ApiEngineConfig;
  readonly request: EngineStreamRequest;
  readonly messages: readonly MessageParam[];
  readonly tools: readonly ApiTool[];
}): Record<string, unknown> {
  const { config, request, messages, tools } = input;

  const system = [MODE_FRAMING[request.mode], request.systemPromptAppend ?? '']
    .filter((part) => part.trim() !== '')
    .join('\n\n');

  return {
    model: config.model,
    max_tokens: config.maxTokens,
    system,
    messages,
    // Omitted when empty rather than sent as `''`: the API rejects an unknown
    // effort level, and "leave the default alone" has no spelling of its own.
    ...(config.effort === '' ? {} : { output_config: { effort: config.effort } }),
    ...(tools.length === 0
      ? {}
      : {
          tools: tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.inputSchema,
          })),
        }),
  };
}

function defaultClient(config: ApiEngineConfig): AnthropicLike {
  const auth = resolveAuth(config);
  const client = new Anthropic({
    // Exactly one credential field, never both: the SDK sends a header per
    // field it is given, and a request carrying `x-api-key` *and*
    // `Authorization` is rejected.
    ...(auth.kind === 'apiKey' ? { apiKey: auth.value } : {}),
    ...(auth.kind === 'authToken' ? { authToken: auth.value } : {}),
    ...(config.baseUrl === '' ? {} : { baseURL: config.baseUrl }),
  });
  return {
    messages: {
      stream: (body, options) =>
        client.messages.stream(
          body as Parameters<typeof client.messages.stream>[0],
          options,
        ) as unknown as AsyncIterable<ApiStreamEvent>,
    },
  };
}
