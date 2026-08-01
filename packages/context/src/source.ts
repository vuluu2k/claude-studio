import { type ContextItem, type ContextKind } from './types.js';

/**
 * A context collector.
 *
 * Implementations live wherever their data does — the VS Code-backed ones in
 * `packages/extension`. `collect` must honour `signal`: the engine gives every
 * source a deadline so one slow collector cannot stall a prompt.
 */
export interface IContextSource {
  readonly kind: ContextKind;
  collect(signal: AbortSignal): Promise<ContextItem[]>;
}
