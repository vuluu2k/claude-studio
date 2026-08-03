import type { JSX, Ref } from 'react';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';

import type { Choice } from '../state/labels.js';

/**
 * Lets the composer open a picker from a typed command.
 *
 * `/permissions` and `/model` are the CLI's names for choices this panel
 * already presents. Exposing "open yourself" is what lets those commands reach
 * the existing control instead of growing a second one beside it.
 */
export interface PillHandle {
  readonly open: () => void;
}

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
  handleRef,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly Choice[];
  readonly onChange: (value: string) => void;
  /** The primary picker gets a fill; secondary ones stay plain text. */
  readonly filled?: boolean;
  readonly handleRef?: Ref<PillHandle>;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const current = options.find((option) => option.value === value);

  const openAt = (): void => {
    setActive(
      Math.max(
        0,
        options.findIndex((option) => option.value === value),
      ),
    );
    setOpen(true);
  };

  useImperativeHandle(handleRef, () => ({ open: openAt }));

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
          if (open) {
            setOpen(false);
            return;
          }
          openAt();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            openAt();
          }
        }}
      >
        <span className="pill__value">{current?.label ?? value}</span>
        {/* Drawn rather than typed: the `⌄` glyph (U+2304) sits wherever the
            theme's font puts it inside the em box — on most of them well above
            the baseline — so it never lines up with the label. An SVG has
            geometry we control, and `align-items: center` can centre it. */}
        <svg className="pill__chevron" viewBox="0 0 8 5" aria-hidden="true" focusable="false">
          <path
            d="M1 1 4 4 7 1"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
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
