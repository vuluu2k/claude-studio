import type { JSX } from 'react';
import { useEffect, useRef, useState } from 'react';

/**
 * The sidebar's one row of chrome.
 *
 * It replaced a ten-tab strip, eight of whose tabs led to views that had not
 * been built. Three actions earn their place here: start a chat, find an old
 * one, and everything else. Anything a user needs less than daily belongs
 * behind the overflow, not in front of it.
 */
export interface OverflowAction {
  readonly label: string;
  readonly run: () => void;
}

export function ChatHeader({
  title,
  onNewChat,
  onToggleHistory,
  historyOpen,
  overflow,
}: {
  readonly title: string;
  readonly onNewChat: () => void;
  readonly onToggleHistory: () => void;
  readonly historyOpen: boolean;
  readonly overflow: readonly OverflowAction[];
}): JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const overflowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: MouseEvent): void => {
      if (!overflowRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [menuOpen]);

  return (
    <header className="header">
      <span className="header__title" title={title}>
        {title}
      </span>

      <button
        type="button"
        className="header__action"
        onClick={onNewChat}
        title="New chat in a new tab"
      >
        <PlusIcon />
        <span className="visually-hidden">New chat</span>
      </button>

      <button
        type="button"
        className={`header__action ${historyOpen ? 'is-active' : ''}`}
        aria-expanded={historyOpen}
        onClick={onToggleHistory}
        title="Past conversations (/resume)"
      >
        <ClockIcon />
        <span className="visually-hidden">Past conversations</span>
      </button>

      <div className="header__overflow" ref={overflowRef}>
        <button
          type="button"
          className="header__action"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => {
            setMenuOpen((wasOpen) => !wasOpen);
          }}
          title="More"
        >
          <MoreIcon />
          <span className="visually-hidden">More</span>
        </button>

        {menuOpen ? (
          <ul className="header__menu" role="menu">
            {overflow.map((action) => (
              <li key={action.label}>
                <button
                  type="button"
                  role="menuitem"
                  className="header__menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    action.run();
                  }}
                >
                  {action.label}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </header>
  );
}

/*
 * Icons are inline SVG rather than a font.
 *
 * VS Code ships codicons, but a webview only gets them by loading the font file
 * through its own CSP, and a missing glyph degrades to a tofu box rather than
 * to nothing. These are three shapes; drawing them costs less than the
 * plumbing to borrow them.
 */

function PlusIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" className="icon" aria-hidden="true" focusable="false">
      <path
        d="M8 3.5v9M3.5 8h9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ClockIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" className="icon" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 4.8V8.2l2.4 1.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MoreIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" className="icon" aria-hidden="true" focusable="false">
      <circle cx="3.5" cy="8" r="1.15" fill="currentColor" />
      <circle cx="8" cy="8" r="1.15" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.15" fill="currentColor" />
    </svg>
  );
}
