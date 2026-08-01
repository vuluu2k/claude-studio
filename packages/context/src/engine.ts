/**
 * Context orchestration.
 *
 * Runs every source in parallel behind its own deadline. One slow or broken
 * source must never stall or fail a prompt — it is dropped, named in
 * `failedSources`, and the rest of the context still goes out.
 */

import { type Clock, type ILogger, nullLogger } from '@claude-studio/shared';

import { applyBudget, DEFAULT_CONTEXT_BUDGET } from './budget.js';
import { rankContextItems, type RankedItem } from './ranker.js';
import { renderContext } from './render.js';
import { type IContextSource } from './source.js';
import { type ContextItem, type ContextKind } from './types.js';

export interface ContextEngineDeps {
  readonly sources: readonly IContextSource[];
  readonly clock: Clock;
  readonly logger?: ILogger;
  /** Per-source deadline. Default 2s: context must never be why a prompt feels slow. */
  readonly sourceTimeoutMs?: number;
}

export interface ContextRequest {
  readonly maxTokens?: number;
}

export interface ContextResult {
  readonly text: string;
  readonly included: readonly RankedItem[];
  readonly dropped: readonly RankedItem[];
  readonly tokensUsed: number;
  readonly failedSources: readonly ContextKind[];
}

const DEFAULT_SOURCE_TIMEOUT_MS = 2000;

export class ContextEngine {
  readonly #deps: ContextEngineDeps;
  readonly #logger: ILogger;

  constructor(deps: ContextEngineDeps) {
    this.#deps = deps;
    this.#logger = (deps.logger ?? nullLogger).child('context');
  }

  async collect(request: ContextRequest = {}): Promise<ContextResult> {
    const timeoutMs = this.#deps.sourceTimeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS;
    const failedSources: ContextKind[] = [];

    const collected = await Promise.all(
      this.#deps.sources.map(async (source): Promise<ContextItem[]> => {
        try {
          return await this.#withDeadline(source, timeoutMs);
        } catch (error) {
          failedSources.push(source.kind);
          this.#logger.warn('context source failed', {
            kind: source.kind,
            reason: error instanceof Error ? error.message : String(error),
          });
          return [];
        }
      }),
    );

    const ranked = rankContextItems(collected.flat());
    const budget = applyBudget(ranked, request.maxTokens ?? DEFAULT_CONTEXT_BUDGET);

    this.#logger.debug('context collected', {
      included: budget.included.length,
      dropped: budget.dropped.length,
      tokensUsed: budget.tokensUsed,
    });

    return {
      text: renderContext(budget.included),
      included: budget.included,
      dropped: budget.dropped,
      tokensUsed: budget.tokensUsed,
      failedSources,
    };
  }

  async #withDeadline(source: IContextSource, timeoutMs: number): Promise<ContextItem[]> {
    const controller = new AbortController();
    const timer = this.#deps.clock.setTimeout(() => {
      controller.abort(
        new Error(`context source '${source.kind}' exceeded ${String(timeoutMs)}ms`),
      );
    }, timeoutMs);

    try {
      return await Promise.race([
        source.collect(controller.signal),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener(
            'abort',
            () => {
              reject(controller.signal.reason as Error);
            },
            { once: true },
          );
        }),
      ]);
    } finally {
      timer.dispose();
    }
  }
}
