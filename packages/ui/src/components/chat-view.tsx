import type { JSX } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { TimelineEntry } from '../state/store.js';
import { ThinkingBlock } from './thinking-block.js';

interface ChatViewProps {
  readonly entries: readonly TimelineEntry[];
  readonly busy: boolean;
  readonly engineAvailable: boolean;
  readonly onSubmit: (prompt: string) => void;
  readonly onCancel: () => void;
}

export function ChatView({
  entries,
  busy,
  engineAvailable,
  onSubmit,
  onCancel,
}: ChatViewProps): JSX.Element {
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);

  // Follow the stream, but stop fighting the user if they scrolled up to read.
  const onScroll = (): void => {
    const node = scrollRef.current;
    if (!node) {
      return;
    }
    pinnedToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 32;
  };

  useEffect(() => {
    if (pinnedToBottom.current) {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    }
  }, [entries]);

  const submit = (): void => {
    const prompt = draft.trim();
    if (prompt === '' || !engineAvailable) {
      return;
    }
    onSubmit(prompt);
    setDraft('');
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // Enter sends; Shift+Enter and Cmd/Ctrl+Enter insert a newline.
    if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="panel">
      <div className="scroll" ref={scrollRef} onScroll={onScroll} aria-live="polite">
        {entries.length === 0 ? (
          <p className="empty">
            Ask about this workspace, or run a Claude command from the palette.
            <br />
            Claude Code does the thinking; Claude Studio shows you the work.
          </p>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.id}
              className={[
                'entry',
                `entry--${entry.kind}`,
                entry.taskId === '' ? 'entry--local' : '',
                entry.isError === true ? 'entry--error' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {entry.kind === 'thinking' ? (
                // Live while it is the newest thing on screen and a run is
                // still going: that is exactly when it is worth watching.
                <ThinkingBlock text={entry.text} live={busy && entry === entries.at(-1)} />
              ) : (
                entry.text
              )}
            </div>
          ))
        )}
      </div>

      <div className="composer">
        <textarea
          className="composer__input"
          placeholder={
            engineAvailable ? 'Ask Claude…' : 'Claude Code CLI not available — check Settings'
          }
          value={draft}
          disabled={!engineAvailable}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={onKeyDown}
          aria-label="Prompt"
        />
        <div className="composer__row">
          <span className="composer__hint">Enter to send · Shift+Enter for a new line</span>
          {busy ? (
            <button type="button" className="button button--ghost" onClick={onCancel}>
              Cancel
            </button>
          ) : null}
          <button
            type="button"
            className="button"
            onClick={submit}
            disabled={draft.trim() === '' || !engineAvailable}
          >
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
