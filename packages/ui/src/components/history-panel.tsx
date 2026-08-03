import type { ChatSummary } from '@claude-studio/shared';
import type { JSX } from 'react';
import { useMemo, useState } from 'react';

import { groupChats } from '../state/chat-groups.js';

/**
 * Past conversations.
 *
 * Drawn over the transcript rather than beside it: the sidebar is too narrow to
 * hold both, and the panel is a place you pass through on the way to a chat,
 * not somewhere you work.
 *
 * Rows say where they came from. A chat Studio started is exact; one recovered
 * from the CLI's own transcript on disk was reconstructed, and may be titled by
 * a line the user does not remember writing. Marking the difference is cheaper
 * than explaining it later.
 */
export function HistoryPanel({
  chats,
  now,
  onOpen,
  onClose,
}: {
  readonly chats: readonly ChatSummary[];
  /** Passed in so grouping stays pure and the panel is testable. */
  readonly now: number;
  readonly onOpen: (sessionId: string) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const [query, setQuery] = useState('');

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matching =
      needle === '' ? chats : chats.filter((chat) => chat.title.toLowerCase().includes(needle));
    return groupChats(matching, now);
  }, [chats, now, query]);

  return (
    <div className="history">
      <div className="history__search">
        <input
          className="history__input"
          type="search"
          placeholder="Search conversations…"
          value={query}
          autoFocus
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
            }
          }}
          aria-label="Search conversations"
        />
      </div>

      {groups.length === 0 ? (
        <div className="empty">
          <p>{chats.length === 0 ? 'No past conversations yet.' : 'Nothing matches that.'}</p>
          {chats.length === 0 ? (
            <p className="muted">
              Chats you have here, and any you run with <code>claude</code> in this folder, appear
              in this list.
            </p>
          ) : null}
        </div>
      ) : (
        <ul className="history__list">
          {groups.map((group) => (
            <li key={group.label}>
              <div className="history__group">{group.label}</div>
              <ul className="history__group-list">
                {group.chats.map((chat) => (
                  <li key={chat.sessionId}>
                    <button
                      type="button"
                      className="history__row"
                      onClick={() => {
                        onOpen(chat.sessionId);
                      }}
                      title={chat.title}
                    >
                      <span className="history__row-title">{chat.title}</span>
                      {chat.origin === 'cli' ? (
                        <span
                          className="history__origin"
                          title="Found in Claude Code's own history"
                        >
                          CLI
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
