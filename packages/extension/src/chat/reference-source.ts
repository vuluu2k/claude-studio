import { type ContextItem, type IContextSource } from '@claude-studio/context';

import { mapReference, type NarrowedReference } from './reference-mapper.js';

/**
 * The user's @-mentions, as a context source.
 *
 * Constructed per turn, not registered as a service: references belong to one
 * request, and a source that remembered the previous turn's attachments would
 * leak them into the next.
 *
 * This is what keeps @-mention from becoming a second context system. It enters
 * the same ranking and the same budget as everything else — it just enters at
 * the top.
 */
export class ReferenceSource implements IContextSource {
  readonly kind = 'reference' as const;

  constructor(private readonly references: readonly NarrowedReference[]) {}

  // Takes the signal to match IContextSource; the references are already in
  // memory by the time the handler runs, so there is nothing to abandon.
  collect(_signal: AbortSignal): Promise<ContextItem[]> {
    const items = this.references
      .map((reference) => mapReference(reference))
      .filter((item): item is ContextItem => item !== undefined);

    return Promise.resolve(items);
  }
}
