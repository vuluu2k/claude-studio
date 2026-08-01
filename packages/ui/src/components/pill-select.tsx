import type { JSX } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { Choice } from '../state/labels.js';

/**
 * A model/mode picker shaped like Cursor's.
 *
 * Replaces a native `<select>`, which was both unusable and wrong-looking here:
 * a transparent select inherits the page colours into its option list, so on
 * some themes the options render invisibly — the reported "can't choose
 * anything". A button and a list are fully ours to style and to keep legible.
 *
 * Keyboard behaviour is the part worth getting right, since the composer is
 * keyboard-first: Enter or Space opens, arrows move, Enter picks, Escape closes
 * and returns focus to the trigger.
 */
export function PillSelect({
  label,
  value,
  options,
  onChange,
  filled = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly Choice[];
  readonly onChange: (value: string) => void;
  /** The primary picker gets a fill; secondary ones stay plain text. */
  readonly filled?: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const current = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const commit = (next: string): void => {
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div className="pill" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`pill__trigger ${filled ? 'pill__trigger--filled' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => {
          setActive(
            Math.max(
              0,
              options.findIndex((option) => option.value === value),
            ),
          );
          setOpen((wasOpen) => !wasOpen);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="pill__value">{current?.label ?? value}</span>
        <span className="pill__chevron" aria-hidden="true">
          ⌄
        </span>
      </button>

      {open ? (
        <ul
          className="pill__menu"
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          // Focus lands here on open so the arrow keys have somewhere to go.
          ref={(node) => node?.focus()}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((index) => (index + 1) % options.length);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((index) => (index - 1 + options.length) % options.length);
            } else if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              const option = options[active];
              if (option) {
                commit(option.value);
              }
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setOpen(false);
              triggerRef.current?.focus();
            }
          }}
        >
          {options.map((option, index) => (
            <li key={option.value}>
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                className={`pill__option ${index === active ? 'is-active' : ''}`}
                onMouseEnter={() => {
                  setActive(index);
                }}
                onMouseDown={(event) => {
                  event.preventDefault();
                  commit(option.value);
                }}
              >
                {/* A tick on the current row: without it the only signal is the
                    hover highlight, which follows the pointer rather than the
                    setting, so the menu never says what is actually in force. */}
                <span className="pill__tick" aria-hidden="true">
                  {option.value === value ? '✓' : ''}
                </span>
                <span className="pill__text">
                  <span className="pill__name">
                    {option.label}
                    {option.risky === true ? (
                      <span className="pill__risk" title="Can change files without asking">
                        !
                      </span>
                    ) : null}
                  </span>
                  {option.detail === undefined ? null : (
                    <span className="pill__detail">{option.detail}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
