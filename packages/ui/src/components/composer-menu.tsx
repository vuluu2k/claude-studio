import type { JSX } from 'react';

/**
 * The `/` and `@` menu.
 *
 * Deliberately keyboard-first: the whole point of typing `@src/a` rather than
 * clicking an attach button is that your hands stay put. Arrow keys move,
 * Enter or Tab accepts, Escape dismisses — the composer owns those keys and
 * this only draws what it is told.
 */
export interface MenuItem {
  readonly value: string;
  readonly detail?: string;
}

export function ComposerMenu({
  items,
  activeIndex,
  onPick,
}: {
  readonly items: readonly MenuItem[];
  readonly activeIndex: number;
  readonly onPick: (value: string) => void;
}): JSX.Element | null {
  if (items.length === 0) {
    return null;
  }

  return (
    <ul className="composer-menu" role="listbox" aria-label="Suggestions">
      {items.map((item, index) => (
        <li key={item.value}>
          <button
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            className={`composer-menu__item ${index === activeIndex ? 'is-active' : ''}`}
            // onMouseDown, not onClick: the textarea must not lose focus first,
            // or the caret position the completion depends on is already gone.
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(item.value);
            }}
          >
            <span className="composer-menu__value">{item.value}</span>
            {item.detail === undefined ? null : (
              <span className="composer-menu__detail">{item.detail}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
