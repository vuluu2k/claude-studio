import { COMMAND_SOURCE_LABELS, type PermissionPromptPayload } from '@claude-studio/shared';
import type { JSX } from 'react';
import { useEffect, useRef, useState } from 'react';

import type { ComposerCommand, TimelineEntry } from '../state/store.js';
import { filterCommands } from '../state/command-filter.js';
import { applyTrigger, triggerAt } from '../state/composer-trigger.js';
import { modelChoices, permissionChoices } from '../state/labels.js';
import { ComposerMenu, type MenuItem } from './composer-menu.js';
import { LiveStatus } from './live-status.js';
import { Markdown } from './markdown.js';
import { PermissionPrompt } from './permission-prompt.js';
import { PillSelect } from './pill-select.js';
import { ThinkingBlock } from './thinking-block.js';

interface ChatViewProps {
  readonly entries: readonly TimelineEntry[];
  readonly busy: boolean;
  readonly engineAvailable: boolean;
  readonly onSubmit: (prompt: string) => void;
  readonly onCancel: () => void;
  readonly onNewChat: () => void;
  /** When the active run began, for the elapsed counter. */
  readonly busySince: number;
  /** Re-runs from an earlier turn with edited text, discarding what followed. */
  readonly onRewind: (entryId: string, prompt: string) => void;
  readonly fileResults: readonly string[];
  readonly onSearchFiles: (query: string) => void;
  /** A write the CLI is blocked on. Rendered above the composer, never queued. */
  readonly permission?: PermissionPromptPayload;
  readonly engine: {
    readonly model: string;
    readonly models: readonly string[];
    readonly permissionMode: string;
    readonly permissionModes: readonly string[];
    readonly commands: readonly ComposerCommand[];
  };
  readonly onEngineSetting: (setting: 'model' | 'permissionMode', value: string) => void;
}

/**
 * Labels a turn, but only when the speaker changes.
 *
 * Repeating "Claude" above every fragment of one reply is noise; stating it
 * once at the top of a turn is what makes the conversation scannable. Tool and
 * system lines are subordinate to the turn they belong to and are never
 * labelled.
 */
function speakerFor(
  entry: TimelineEntry,
  index: number,
  entries: readonly TimelineEntry[],
): JSX.Element | null {
  const labelled = entry.kind === 'text' || entry.kind === 'thinking';
  if (!labelled) {
    return null;
  }
  const who = entry.taskId === '' ? 'You' : 'Claude';
  const previous = entries
    .slice(0, index)
    .reverse()
    .find((candidate) => candidate.kind === 'text' || candidate.kind === 'thinking');
  const previousWho =
    previous === undefined ? undefined : previous.taskId === '' ? 'You' : 'Claude';

  return previousWho === who ? null : <span className="entry__who">{who}</span>;
}

export function ChatView({
  entries,
  busy,
  engineAvailable,
  onSubmit,
  onCancel,
  onNewChat,
  busySince,
  onRewind,
  fileResults,
  onSearchFiles,
  permission,
  engine,
  onEngineSetting,
}: ChatViewProps): JSX.Element {
  const [draft, setDraft] = useState('');
  const [caret, setCaret] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  /** The turn currently being edited in place, if any. */
  const [editing, setEditing] = useState<{ id: string; text: string } | undefined>(undefined);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const trigger = dismissed ? triggerAt('', 0) : triggerAt(draft, caret);
  const items: readonly MenuItem[] =
    trigger.kind === 'command'
      ? filterCommands(engine.commands, trigger.query).map((command) => ({
          value: command.name,
          detail: command.description,
          group: COMMAND_SOURCE_LABELS[command.source],
          ...(command.argumentHint === undefined ? {} : { hint: command.argumentHint }),
        }))
      : trigger.kind === 'file'
        ? fileResults.slice(0, 12).map((path) => ({ value: path }))
        : [];

  // Ask the host for matches as the query changes. The host ranks; the webview
  // has no filesystem access of its own.
  useEffect(() => {
    if (trigger.kind === 'file') {
      onSearchFiles(trigger.query);
    }
  }, [trigger.kind, trigger.query, onSearchFiles]);

  useEffect(() => {
    setActiveIndex(0);
  }, [trigger.kind, trigger.query]);

  const pick = (value: string): void => {
    setDraft(applyTrigger(draft, trigger, value));
    setDismissed(false);
    inputRef.current?.focus();
  };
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

  // Grow with the content up to the CSS max-height. A fixed box makes a
  // three-line prompt scroll inside itself, which is why typing anything
  // substantial here felt cramped.
  useEffect(() => {
    const node = inputRef.current;
    if (!node) {
      return;
    }
    node.style.height = 'auto';
    node.style.height = `${String(node.scrollHeight)}px`;
  }, [draft]);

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
    // While the menu is open it owns the navigation keys, so Enter completes a
    // suggestion rather than sending a half-typed `@src/sto`.
    if (items.length > 0) {
      const active = items[activeIndex];
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % items.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((index) => (index - 1 + items.length) % items.length);
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && active !== undefined) {
        event.preventDefault();
        pick(active.value);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setDismissed(true);
        return;
      }
    }

    // Enter sends; Shift+Enter and Cmd/Ctrl+Enter insert a newline.
    if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="panel">
      {entries.length === 0 ? null : (
        <div className="chat-bar">
          <button type="button" className="chat-bar__new" onClick={onNewChat}>
            + New chat
          </button>
        </div>
      )}
      <div className="scroll" ref={scrollRef} onScroll={onScroll} aria-live="polite">
        {entries.length === 0 ? (
          <p className="empty">
            Ask about this workspace, or run a Claude command from the palette.
            <br />
            Claude Code does the thinking; Claude Studio shows you the work.
          </p>
        ) : (
          entries.map((entry, index) => (
            <div
              key={entry.id}
              onClick={
                entry.kind === 'text' && entry.taskId === '' && editing === undefined
                  ? () => {
                      setEditing({ id: entry.id, text: entry.text });
                    }
                  : undefined
              }
              className={[
                'entry',
                `entry--${entry.kind}`,
                entry.taskId === '' ? 'entry--local' : '',
                entry.isError === true ? 'entry--error' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {speakerFor(entry, index, entries)}
              {entry.kind === 'text' && entry.taskId === '' && editing?.id === entry.id ? (
                <RewindEditor
                  value={editing.text}
                  onChange={(text) => {
                    setEditing({ id: entry.id, text });
                  }}
                  onCancel={() => {
                    setEditing(undefined);
                  }}
                  onSend={() => {
                    const prompt = editing.text.trim();
                    setEditing(undefined);
                    if (prompt !== '') {
                      onRewind(entry.id, prompt);
                    }
                  }}
                />
              ) : entry.kind === 'thinking' ? (
                // Live while it is the newest thing on screen and a run is
                // still going: that is exactly when it is worth watching.
                <ThinkingBlock text={entry.text} live={busy && entry === entries.at(-1)} />
              ) : entry.kind === 'text' && entry.taskId !== '' ? (
                // Only Claude's own prose is markdown. The user's prompt is
                // shown exactly as they typed it, and a tool badge is a label.
                <Markdown text={entry.text} />
              ) : (
                entry.text
              )}
            </div>
          ))
        )}
        {/* Above the live status, because it is the thing that stopped it. */}
        {permission === undefined ? null : <PermissionPrompt prompt={permission} />}
        {busy && permission === undefined ? (
          <LiveStatus entries={entries} startedAt={busySince} onCancel={onCancel} />
        ) : null}
      </div>

      <div className="composer">
        <ComposerMenu items={items} activeIndex={activeIndex} onPick={pick} />
        <textarea
          ref={inputRef}
          className="composer__input"
          placeholder={
            engineAvailable
              ? 'Ask, / for commands, @ for files'
              : 'Claude Code CLI not available — check Settings'
          }
          value={draft}
          disabled={!engineAvailable}
          onChange={(event) => {
            setDraft(event.target.value);
            setCaret(event.target.selectionStart);
            setDismissed(false);
          }}
          onKeyUp={(event) => {
            setCaret(event.currentTarget.selectionStart);
          }}
          onClick={(event) => {
            setCaret(event.currentTarget.selectionStart);
          }}
          onKeyDown={onKeyDown}
          aria-label="Prompt"
        />
        <div className="composer__row">
          <PillSelect
            label="Permission mode"
            value={engine.permissionMode}
            options={permissionChoices(engine.permissionModes)}
            onChange={(value) => {
              onEngineSetting('permissionMode', value);
            }}
            filled
          />
          <PillSelect
            label="Model"
            value={engine.model}
            options={modelChoices(engine.models)}
            onChange={(value) => {
              onEngineSetting('model', value);
            }}
          />
          <span className="composer__hint" />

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

/**
 * An earlier turn, reopened for editing.
 *
 * Cursor's rewind is not a separate restore button; the message itself becomes
 * the input again. That is why it reads as going back rather than as issuing a
 * command — you are standing where you stood, about to say something else.
 */
function RewindEditor({
  value,
  onChange,
  onCancel,
  onSend,
}: {
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly onCancel: () => void;
  readonly onSend: () => void;
}): JSX.Element {
  return (
    <div className="rewind">
      <textarea
        className="rewind__input"
        value={value}
        autoFocus
        aria-label="Edit this message and run again"
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            onSend();
          }
        }}
      />
      <div className="rewind__row">
        <span className="rewind__warn">Runs again from here. Later replies are discarded.</span>
        <button type="button" className="rewind__action" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="rewind__action rewind__action--go" onClick={onSend}>
          Run
        </button>
      </div>
    </div>
  );
}
