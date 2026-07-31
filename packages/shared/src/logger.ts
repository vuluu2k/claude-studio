/**
 * Logging contract. `core` logs against this interface; `extension` binds it to
 * a VS Code OutputChannel. Nothing in the codebase calls `console.*`
 * (enforced by the `no-console` ESLint rule).
 */

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'off'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const LEVEL_RANK: Readonly<Record<LogLevel, number>> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  off: 100,
};

export function isLevelEnabled(configured: LogLevel, candidate: LogLevel): boolean {
  return LEVEL_RANK[candidate] >= LEVEL_RANK[configured] && configured !== 'off';
}

/** Structured, JSON-serialisable log context. Never put secrets in here. */
export type LogContext = Readonly<Record<string, unknown>>;

export interface ILogger {
  trace(message: string, context?: LogContext): void;
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, error?: unknown, context?: LogContext): void;
  /** Returns a logger that prefixes every message with `scope`. */
  child(scope: string): ILogger;
}

/** Discards everything. Default for tests and for services with no logger wired. */
export const nullLogger: ILogger = {
  trace: () => undefined,
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => nullLogger,
};

export interface LogRecord {
  readonly level: Exclude<LogLevel, 'off'>;
  readonly scope: string;
  readonly message: string;
  readonly context?: LogContext;
  readonly error?: unknown;
}

/**
 * Base logger that funnels every level into a single {@link write} sink, so
 * host adapters only implement one method.
 */
export abstract class BaseLogger implements ILogger {
  constructor(
    protected readonly scope: string,
    protected level: LogLevel,
  ) {}

  protected abstract write(record: LogRecord): void;
  protected abstract createChild(scope: string, level: LogLevel): ILogger;

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  trace(message: string, context?: LogContext): void {
    this.#log('trace', message, undefined, context);
  }

  debug(message: string, context?: LogContext): void {
    this.#log('debug', message, undefined, context);
  }

  info(message: string, context?: LogContext): void {
    this.#log('info', message, undefined, context);
  }

  warn(message: string, context?: LogContext): void {
    this.#log('warn', message, undefined, context);
  }

  error(message: string, error?: unknown, context?: LogContext): void {
    this.#log('error', message, error, context);
  }

  child(scope: string): ILogger {
    return this.createChild(this.scope === '' ? scope : `${this.scope}.${scope}`, this.level);
  }

  #log(
    level: Exclude<LogLevel, 'off'>,
    message: string,
    error: unknown,
    context: LogContext | undefined,
  ): void {
    if (!isLevelEnabled(this.level, level)) {
      return;
    }
    this.write({
      level,
      scope: this.scope,
      message,
      ...(context === undefined ? {} : { context }),
      ...(error === undefined ? {} : { error }),
    });
  }
}

/** Formats a record as a single line. Shared by every concrete logger. */
export function formatLogRecord(record: LogRecord, timestampIso: string): string {
  const scope = record.scope === '' ? '' : ` [${record.scope}]`;
  const context =
    record.context === undefined || Object.keys(record.context).length === 0
      ? ''
      : ` ${safeStringify(record.context)}`;
  const error = record.error === undefined ? '' : `\n${formatError(record.error)}`;
  return `${timestampIso} ${record.level.toUpperCase().padEnd(5)}${scope} ${record.message}${context}${error}`;
}

export function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return safeStringify(error);
}

/** JSON.stringify that survives cycles and BigInt instead of throwing inside a logger. */
export function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    // JSON.stringify is typed as returning `string`, but genuinely returns
    // undefined for `undefined`, functions and symbols — hence the cast.
    const json = JSON.stringify(value, (_key, val: unknown) => {
      if (typeof val === 'bigint') {
        return `${val.toString()}n`;
      }
      if (typeof val === 'object' && val !== null) {
        if (seen.has(val)) {
          return '[Circular]';
        }
        seen.add(val);
      }
      return val;
    }) as string | undefined;
    return json ?? String(value);
  } catch {
    return String(value);
  }
}
