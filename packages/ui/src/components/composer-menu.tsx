import type { SuggestionKind } from '@claude-studio/shared';
import type { JSX } from 'react';
import { useEffect, useRef } from 'react';

import { SuggestionIcon } from './suggestion-icon.js';

/**
 * The `/` and `@` menu.
 *
 * Deliberately keyboard-first: the whole point of typing `@src/a` rather than
 * clicking an attach button is that your hands stay put. Arrow keys move,
 * Enter or Tab accepts, Escape dismisses — the composer owns those keys and
 * this only draws what it is told.
 *
 * Items carry an optional group heading. Once the menu holds the user's own
 * commands, every installed plugin's, and the CLI's, an undifferentiated list
 * of forty names says nothing about which of them this workspace defines.
 */
export interface MenuItem {
  /** What gets inserted into the prompt. */
  readonly value: string;
  /** What is shown, when it differs from the value — a symbol's bare name. */
  readonly label?: string;
  readonly detail?: string;
  /** Heading to show above this item when it differs from the one before. */
  readonly group?: string;
  /** Argument shape, drawn after the name in the way a shell usage line reads. */
  readonly hint?: string;
  /** Drawn as an icon. Absent for slash commands, which are all one thing. */
  readonly kind?: SuggestionKind;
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
  const activeRef = useRef<HTMLButtonElement>(null);

  // Arrowing past the visible rows has to bring them into view, or the
  // selection silently leaves the viewport and the menu appears frozen.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (items.length === 0) {
    return null;
  }

  return (
    <ul className="composer-menu" role="listbox" aria-label="Suggestions">
      {items.map((item, index) => {
        const heading = item.group !== undefined && item.group !== items[index - 1]?.group;
        return (
          <li key={item.value}>
            {heading ? <div className="composer-menu__group">{item.group}</div> : null}
            <button
              ref={index === activeIndex ? activeRef : undefined}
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
              {item.kind === undefined ? null : <SuggestionIcon kind={item.kind} />}
              <span className="composer-menu__value">{item.label ?? item.value}</span>
              {item.hint === undefined || item.hint === '' ? null : (
                <span className="composer-menu__hint">{item.hint}</span>
              )}
              {item.detail === undefined || item.detail === '' ? null : (
                <span className="composer-menu__detail">{item.detail}</span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
