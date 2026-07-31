/** Error taxonomy shared across packages, so the UI can branch on `code`. */

export const ERROR_CODES = [
  'engine.not_found',
  'engine.spawn_failed',
  'engine.protocol_error',
  'engine.exited_non_zero',
  'engine.cancelled',
  'engine.timeout',
  'engine.busy',
  'command.not_registered',
  'command.duplicate',
  'container.not_registered',
  'container.circular',
  'task.invalid_transition',
  'config.invalid',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface StudioErrorOptions {
  readonly cause?: unknown;
  readonly details?: Readonly<Record<string, unknown>>;
}

export class StudioError extends Error {
  readonly code: ErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: ErrorCode, message: string, options: StudioErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'StudioError';
    this.code = code;
    this.details = options.details ?? {};
  }
}

export function isStudioError(value: unknown): value is StudioError {
  return value instanceof StudioError;
}

/** Wraps an unknown thrown value into an Error without losing the original. */
export function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  return new Error(typeof value === 'string' ? value : JSON.stringify(value), { cause: value });
}

/** True when a rejection is an abort caused by our own cancellation. */
export function isAbortError(value: unknown): boolean {
  return (
    (value instanceof Error && value.name === 'AbortError') ||
    (isStudioError(value) && value.code === 'engine.cancelled')
  );
}
