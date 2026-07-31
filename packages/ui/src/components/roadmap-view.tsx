import { SIDEBAR_VIEW_DESCRIPTORS, type SidebarViewId } from '@claude-studio/shared';
import type { JSX } from 'react';

/**
 * Placeholder for views whose milestone has not shipped.
 *
 * It states plainly what the view will do and when — an empty tab that looks
 * broken is worse than one that tells the truth.
 */
export function RoadmapView({ view }: { readonly view: SidebarViewId }): JSX.Element {
  const descriptor = SIDEBAR_VIEW_DESCRIPTORS.find((candidate) => candidate.id === view);

  return (
    <div className="empty">
      <p>{descriptor?.summary}</p>
      <p className="muted">Arrives in Milestone {String(descriptor?.availableFrom ?? '?')}.</p>
    </div>
  );
}
