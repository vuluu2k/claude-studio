/**
 * Command pattern.
 *
 * Every user-triggerable action is a descriptor plus a handler. The bus is the
 * single place where invocation, logging, error containment and telemetry
 * happen, so no call site has to remember to do them.
 *
 * `packages/extension` bridges these to `vscode.commands`; the webview invokes
 * them by id. Neither owns the behaviour.
 */

import {
  Emitter,
  type Event,
  type IDisposable,
  type ILogger,
  StudioError,
  nullLogger,
  toDisposable,
} from '@claude-studio/shared';

declare const PAYLOAD_BRAND: unique symbol;
declare const RESULT_BRAND: unique symbol;

export interface CommandDescriptor<TPayload, TResult> {
  /** Must match the id contributed in package.json when exposed to VS Code. */
  readonly id: string;
  readonly title: string;
  /** Command palette category. */
  readonly category: string;
  readonly [PAYLOAD_BRAND]?: TPayload;
  readonly [RESULT_BRAND]?: TResult;
}

export function defineCommand<TPayload = void, TResult = void>(
  id: string,
  title: string,
  category = 'Claude',
): CommandDescriptor<TPayload, TResult> {
  return { id, title, category };
}

export type CommandHandler<TPayload, TResult> = (payload: TPayload) => Promise<TResult> | TResult;

export interface CommandExecution {
  readonly commandId: string;
  readonly durationMs: number;
  readonly failed: boolean;
}

interface Entry {
  readonly descriptor: CommandDescriptor<unknown, unknown>;
  readonly handler: CommandHandler<unknown, unknown>;
}

export class CommandBus implements IDisposable {
  readonly #entries = new Map<string, Entry>();
  readonly #onDidExecute = new Emitter<CommandExecution>();
  readonly #logger: ILogger;
  readonly #now: () => number;

  constructor(options: { logger?: ILogger; now?: () => number } = {}) {
    this.#logger = (options.logger ?? nullLogger).child('commands');
    this.#now = options.now ?? ((): number => performance.now());
  }

  readonly onDidExecute: Event<CommandExecution> = this.#onDidExecute.event;

  get registered(): readonly CommandDescriptor<unknown, unknown>[] {
    return [...this.#entries.values()].map((entry) => entry.descriptor);
  }

  has(commandId: string): boolean {
    return this.#entries.has(commandId);
  }

  /**
   * Registers `handler` for `descriptor`. Duplicate registration is an error,
   * not a silent overwrite — a shadowed command is a bug that is otherwise
   * invisible until a user reports the wrong behaviour.
   */
  register<TPayload, TResult>(
    descriptor: CommandDescriptor<TPayload, TResult>,
    handler: CommandHandler<TPayload, TResult>,
  ): IDisposable {
    if (this.#entries.has(descriptor.id)) {
      throw new StudioError(
        'command.duplicate',
        `Command '${descriptor.id}' is already registered`,
        {
          details: { commandId: descriptor.id },
        },
      );
    }
    this.#entries.set(descriptor.id, {
      descriptor: descriptor,
      handler: handler as CommandHandler<unknown, unknown>,
    });
    return toDisposable(() => {
      this.#entries.delete(descriptor.id);
    });
  }

  async execute<TPayload, TResult>(
    descriptor: CommandDescriptor<TPayload, TResult>,
    payload: TPayload,
  ): Promise<TResult> {
    return (await this.executeById(descriptor.id, payload)) as TResult;
  }

  /** Id-based entry point, used by the webview where types cannot cross the boundary. */
  async executeById(commandId: string, payload: unknown): Promise<unknown> {
    const entry = this.#entries.get(commandId);
    if (!entry) {
      throw new StudioError('command.not_registered', `Command '${commandId}' is not registered`, {
        details: { commandId },
      });
    }

    const startedAt = this.#now();
    try {
      const result = await entry.handler(payload);
      this.#onDidExecute.fire({
        commandId,
        durationMs: this.#now() - startedAt,
        failed: false,
      });
      return result;
    } catch (error) {
      this.#logger.error(`command '${commandId}' failed`, error);
      this.#onDidExecute.fire({
        commandId,
        durationMs: this.#now() - startedAt,
        failed: true,
      });
      throw error;
    }
  }

  dispose(): void {
    this.#entries.clear();
    this.#onDidExecute.dispose();
  }
}
