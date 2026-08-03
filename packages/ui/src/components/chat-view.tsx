import {
  ATTACHMENT_MEDIA_TYPES,
  COMMAND_SOURCE_LABELS,
  isNativeCommand,
  type ContextSuggestion,
  type ModelOption,
  type NativeCommandName,
  type PermissionPromptPayload,
  type PromptAttachment,
  type ReviewFilePayload,
} from '@claude-studio/shared';
import type { JSX } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { ComposerCommand, TimelineEntry } from '../state/store.js';
import { imageFilesFrom, readImage } from '../bridge/read-image.js';
import {
  admitAttachments,
  describeRejection,
  parseMentions,
  removeMention,
  type Mention,
} from '../state/attachments.js';
import { appendMentions, mentionsForDrop } from '../state/dropped-files.js';
import { ComposerChips } from './composer-chips.js';
import { ReviewBar } from './review-bar.js';
import { filterCommands } from '../state/command-filter.js';
import { applyTrigger, triggerAt } from '../state/composer-trigger.js';
import { modelChoices, permissionChoices } from '../state/labels.js';
import { ComposerMenu, type MenuItem } from './composer-menu.js';
import { PillSelect, type PillHandle } from './pill-select.js';
import { LiveStatus } from './live-status.js';
import { Markdown } from './markdown.js';
import { PermissionPrompt } from './permission-prompt.js';
import { ThinkingBlock } from './thinking-block.js';

interface ChatViewProps {
  readonly entries: readonly TimelineEntry[];
  readonly busy: boolean;
  readonly engineAvailable: boolean;
  readonly onSubmit: (prompt: string, attachments: readonly PromptAttachment[]) => void;
  readonly onCancel: () => void;
  /** When the active run began, for the elapsed counter. */
  readonly busySince: number;
  /** Re-runs from an earlier turn with edited text, discarding what followed. */
  readonly onRewind: (entryId: string, prompt: string) => void;
  readonly fileResults: readonly ContextSuggestion[];
  readonly onSearchFiles: (query: string) => void;
  /** A write the CLI is blocked on. Rendered above the composer, never queued. */
  readonly permission?: PermissionPromptPayload;
  readonly engine: {
    readonly model: string;
    readonly models: readonly ModelOption[];
    readonly permissionMode: string;
    readonly permissionModes: readonly string[];
    readonly commands: readonly ComposerCommand[];
  };
  readonly onEngineSetting: (setting: 'model' | 'permissionMode', value: string) => void;
  /** Writes waiting on a decision, summarised in a bar pinned above the composer. */
  readonly review: readonly ReviewFilePayload[];
  /** A reopened chat whose transcript could not be read. */
  readonly restoreFailed: boolean;
  /** Absolute workspace path, for relativising a file dropped from the Explorer. */
  readonly workspaceRoot?: string;
  readonly onOpenHistory: () => void;
  /**
   * A slash command Studio answers itself.
   *
   * `permissions` and `model` never arrive here: they open this composer's own
   * pickers, and routing them through the app only to come back would be a
   * longer path to the same two controls.
   */
  readonly onNativeCommand: (name: Exclude<NativeCommandName, 'permissions' | 'model'>) => void;
}

/** Who said it. Restored turns carry it; live ones are known by their run. */
function speaker(entry: TimelineEntry): 'You' | 'Claude' {
  if (entry.role !== undefined) {
    return entry.role === 'user' ? 'You' : 'Claude';
  }
  return entry.taskId === '' ? 'You' : 'Claude';
}

/** True for a turn the user typed, which is the only kind that can be rewound. */
function isOwnTurn(entry: TimelineEntry): boolean {
  return speaker(entry) === 'You';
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
  const who = speaker(entry);
  const previous = entries
    .slice(0, index)
    .reverse()
    .find((candidate) => candidate.kind === 'text' || candidate.kind === 'thinking');
  const previousWho = previous === undefined ? undefined : speaker(previous);

  return previousWho === who ? null : <span className="entry__who">{who}</span>;
}

export function ChatView({
  entries,
  busy,
  engineAvailable,
  onSubmit,
  onCancel,
  busySince,
  onRewind,
  fileResults,
  onSearchFiles,
  permission,
  engine,
  onEngineSetting,
  review,
  restoreFailed,
  workspaceRoot,
  onNativeCommand,
}: ChatViewProps): JSX.Element {
  const [draft, setDraft] = useState('');
  const [caret, setCaret] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  /** Images pasted, dropped or picked, held until the message is sent. */
  const [attachments, setAttachments] = useState<readonly PromptAttachment[]>([]);
  /** The same list, authoritative and synchronous — see `attachImages`. */
  const attachmentsRef = useRef<readonly PromptAttachment[]>([]);
  /** Why the last attachment did not attach. Cleared by the next attempt. */
  const [attachError, setAttachError] = useState<string | undefined>(undefined);
  /** Whether a drag is currently over the composer, for the drop affordance. */
  const [dragging, setDragging] = useState(false);
  const pickerRef = useRef<HTMLInputElement>(null);
  // Monotonic rather than random: an id only has to tell two chips apart in
  // one draft, and a counter is reproducible where `Math.random` is not.
  const nextAttachmentId = useRef(0);
  /** The turn currently being edited in place, if any. */
  const [editing, setEditing] = useState<{ id: string; text: string } | undefined>(undefined);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // `/permissions` and `/model` open the pickers that already exist rather than
  // duplicating them as menus of their own.
  const permissionPillRef = useRef<PillHandle>(null);
  const modelPillRef = useRef<PillHandle>(null);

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
        ? // Already ranked and capped by the host, which is the only side that
          // knows which editors are open and what the language servers hold.
          fileResults.map((suggestion) => ({
            value: suggestion.value,
            label: suggestion.label,
            kind: suggestion.kind,
            ...(suggestion.detail === undefined ? {} : { detail: suggestion.detail }),
          }))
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

  /**
   * Reads image files and attaches the ones that are allowed to be attached.
   *
   * The ref, not the state, is what admission is decided against. Reading a
   * file is asynchronous, so two quick pastes can both start before either has
   * re-rendered; against the state variable each would see the same nineteen
   * attachments and each would add one. The ref is updated the moment the
   * decision is made, so the second paste sees the first. `setAttachments`
   * exists to redraw, not to decide.
   */
  const attachImages = useCallback(async (files: readonly File[]): Promise<void> => {
    if (files.length === 0) {
      return;
    }
    const candidates = await Promise.all(
      files.map(async (file) => readImage(file, `a${String((nextAttachmentId.current += 1))}`)),
    );

    const { accepted, rejected } = admitAttachments(attachmentsRef.current, candidates);
    if (accepted.length > 0) {
      attachmentsRef.current = [...attachmentsRef.current, ...accepted];
      setAttachments(attachmentsRef.current);
    }
    // Only the first refusal is shown. A drop of thirty screenshots produces
    // ten identical "too many images" lines, and a wall of them says less than
    // one of them does.
    setAttachError(rejected[0] === undefined ? undefined : describeRejection(rejected[0]));
  }, []);

  const failSoftAttach = (files: readonly File[]): void => {
    void attachImages(files).catch((error: unknown) => {
      setAttachError(error instanceof Error ? error.message : 'That image could not be read.');
    });
  };

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const images = imageFilesFrom(event.clipboardData);
    if (images.length === 0) {
      // Not an image: let the browser paste the text as it normally would.
      return;
    }
    event.preventDefault();
    failSoftAttach(images);
  };

  const onDrop = (event: React.DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(false);

    const images = imageFilesFrom(event.dataTransfer);
    if (images.length > 0) {
      failSoftAttach(images);
    }

    // A drag from the Explorer carries paths, not bytes. Those become mentions
    // — the CLI reads a file better than we can paste one.
    const paths = mentionsForDrop(
      event.dataTransfer.getData('text/uri-list'),
      workspaceRoot,
      draft,
    );
    if (paths.length > 0) {
      setDraft((current) => appendMentions(current, paths));
      inputRef.current?.focus();
    }

    if (images.length === 0 && paths.length === 0 && event.dataTransfer.files.length > 0) {
      // Bytes with no path and no image type. There is nothing truthful to do
      // with it, and saying so beats appearing to accept it.
      setAttachError(
        'Only images can be attached directly. Drag a file from the Explorer to mention it instead.',
      );
    }
  };

  const mentions = parseMentions(draft);

  const dropMention = (mention: Mention): void => {
    setDraft((current) => removeMention(current, mention));
    inputRef.current?.focus();
  };

  const dropAttachment = (id: string): void => {
    attachmentsRef.current = attachmentsRef.current.filter((attachment) => attachment.id !== id);
    setAttachments(attachmentsRef.current);
    setAttachError(undefined);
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

  /**
   * Runs a slash command Studio owns, and says whether it did.
   *
   * Only an exact, argument-free `/name` counts. `/model opus` is left alone
   * and forwarded, because the CLI understands that form and swallowing it here
   * would silently change what the user asked for.
   */
  const runNative = (prompt: string): boolean => {
    if (!prompt.startsWith('/')) {
      return false;
    }
    const name = prompt.slice(1);
    if (!isNativeCommand(name)) {
      return false;
    }
    if (name === 'permissions') {
      // No picker on this backend means Studio does not own the command here.
      // Claiming it anyway would swallow the prompt and do nothing visible.
      if (permissionPillRef.current === null) {
        return false;
      }
      permissionPillRef.current.open();
      return true;
    }
    if (name === 'model') {
      modelPillRef.current?.open();
      return true;
    }
    onNativeCommand(name);
    return true;
  };

  const submit = (): void => {
    const prompt = draft.trim();
    if (prompt === '') {
      return;
    }
    // Checked before the engine gate: `/clear` and `/resume` are Studio's own,
    // and refusing them because the CLI is missing would strand the user in a
    // chat they cannot leave.
    if (runNative(prompt)) {
      setDraft('');
      return;
    }
    if (!engineAvailable) {
      return;
    }
    onSubmit(prompt, attachmentsRef.current);
    setDraft('');
    // Attachments belong to the message that carried them. Leaving them behind
    // would silently re-send the same screenshot with the next question.
    attachmentsRef.current = [];
    setAttachments([]);
    setAttachError(undefined);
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
      <div className="scroll" ref={scrollRef} onScroll={onScroll} aria-live="polite">
        {restoreFailed ? (
          <p className="notice notice--warning" role="status">
            This conversation was reopened, but Claude Code&apos;s record of it could not be read.
            The session itself is intact — your next message continues it.
          </p>
        ) : null}
        {entries.length === 0 && !restoreFailed ? (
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
                // A restored turn has no run to rewind to: re-sending it would
                // start a new conversation rather than replay this one.
                entry.kind === 'text' &&
                isOwnTurn(entry) &&
                entry.taskId === '' &&
                entry.role === undefined &&
                editing === undefined
                  ? () => {
                      setEditing({ id: entry.id, text: entry.text });
                    }
                  : undefined
              }
              className={[
                'entry',
                `entry--${entry.kind}`,
                isOwnTurn(entry) ? 'entry--local' : '',
                entry.isError === true ? 'entry--error' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {speakerFor(entry, index, entries)}
              {entry.kind === 'text' && isOwnTurn(entry) && editing?.id === entry.id ? (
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
              ) : entry.kind === 'text' && !isOwnTurn(entry) ? (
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

      {/* Outside the scrolling transcript, so what is waiting on you cannot
          scroll away from you. */}
      <ReviewBar files={review} />

      {/* The drop target is the whole composer, not the textarea: aiming at a
          52px-tall box to drop a screenshot is a worse target than aiming at
          the thing that looks like one control. */}
      <div
        className={`composer ${dragging ? 'is-dropping' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          // Only when the pointer leaves the composer itself. Crossing into a
          // child fires this too, and the highlight would flicker.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={onDrop}
      >
        <ComposerMenu items={items} activeIndex={activeIndex} onPick={pick} />
        <textarea
          ref={inputRef}
          className="composer__input"
          onPaste={onPaste}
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

        <ComposerChips
          mentions={mentions}
          attachments={attachments}
          onRemoveMention={dropMention}
          onRemoveAttachment={dropAttachment}
        />

        {attachError === undefined ? null : (
          <p className="composer__error" role="status">
            {attachError}
          </p>
        )}

        <div className="composer__row">
          {/* Hidden, not disabled, when the backend has no permission modes:
              a greyed-out control still claims the setting exists here. */}
          {engine.permissionModes.length === 0 ? null : (
            <PillSelect
              handleRef={permissionPillRef}
              label="Permission mode"
              value={engine.permissionMode}
              options={permissionChoices(engine.permissionModes)}
              onChange={(value) => {
                onEngineSetting('permissionMode', value);
              }}
              filled
            />
          )}
          <PillSelect
            handleRef={modelPillRef}
            label="Model"
            value={engine.model}
            options={modelChoices(engine.models)}
            onChange={(value) => {
              onEngineSetting('model', value);
            }}
            // Takes the fill when it is the only picker left, so the composer
            // does not read as though its primary control went missing.
            filled={engine.permissionModes.length === 0}
          />
          <span className="composer__hint" />

          {/* Paste and drop are the fast paths; this is the discoverable one.
              A control nobody can find is a feature nobody has. */}
          <input
            ref={pickerRef}
            type="file"
            accept={ATTACHMENT_MEDIA_TYPES.join(',')}
            multiple
            hidden
            onChange={(event) => {
              failSoftAttach([...(event.target.files ?? [])]);
              // Cleared so picking the same file twice in a row still fires a
              // change event the second time.
              event.target.value = '';
            }}
          />
          <button
            type="button"
            className="composer__attach"
            title="Attach an image"
            aria-label="Attach an image"
            onClick={() => {
              pickerRef.current?.click();
            }}
          >
            <svg viewBox="0 0 16 16" className="icon" aria-hidden="true" focusable="false">
              <path
                d="M10.5 5.5 6 10a1.75 1.75 0 0 0 2.5 2.5l5-5a3.25 3.25 0 0 0-4.6-4.6l-5 5a4.75 4.75 0 0 0 6.7 6.7l4-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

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
