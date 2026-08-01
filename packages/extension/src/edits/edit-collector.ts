import { proposedEditFromEvent, type ProposedEdit } from '@claude-studio/diff';
import { type EngineEvent } from '@claude-studio/shared';

/**
 * Drains a run's events, keeping every edit the CLI proposed.
 *
 * `onEdit` fires as each one arrives rather than at the end, so a diff can be
 * drawn while the model is still working. Waiting for the run to finish would
 * make Cmd+K feel like a batch job.
 *
 * Nothing here applies anything. Under mechanism (iv) the CLI's own write is
 * refused, and the host applies a `WorkspaceEdit` only after the user accepts.
 */
export async function collectProposedEdits(
  events: AsyncIterable<EngineEvent>,
  onEdit?: (edit: ProposedEdit) => void,
): Promise<ProposedEdit[]> {
  const edits: ProposedEdit[] = [];

  for await (const event of events) {
    const edit = proposedEditFromEvent(event);
    if (edit !== undefined) {
      edits.push(edit);
      onEdit?.(edit);
    }
  }

  return edits;
}
