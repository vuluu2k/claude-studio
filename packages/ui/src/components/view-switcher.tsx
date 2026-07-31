import { SIDEBAR_VIEW_DESCRIPTORS, type SidebarViewId } from '@claude-studio/shared';
import type { JSX } from 'react';

interface ViewSwitcherProps {
  readonly active: SidebarViewId;
  readonly onSelect: (view: SidebarViewId) => void;
}

/** Keyboard-first tab strip: arrow keys move between views, as in a real tablist. */
export function ViewSwitcher({ active, onSelect }: ViewSwitcherProps): JSX.Element {
  const activeIndex = SIDEBAR_VIEW_DESCRIPTORS.findIndex((descriptor) => descriptor.id === active);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (delta === 0) {
      return;
    }
    event.preventDefault();
    const count = SIDEBAR_VIEW_DESCRIPTORS.length;
    const next = SIDEBAR_VIEW_DESCRIPTORS[(activeIndex + delta + count) % count];
    if (next) {
      onSelect(next.id);
    }
  };

  return (
    <div className="switcher" role="tablist" aria-label="Claude Studio views" onKeyDown={onKeyDown}>
      {SIDEBAR_VIEW_DESCRIPTORS.map((descriptor) => (
        <button
          key={descriptor.id}
          type="button"
          role="tab"
          className="switcher__tab"
          aria-selected={descriptor.id === active}
          tabIndex={descriptor.id === active ? 0 : -1}
          title={descriptor.summary}
          onClick={() => {
            onSelect(descriptor.id);
          }}
        >
          {descriptor.title}
        </button>
      ))}
    </div>
  );
}
