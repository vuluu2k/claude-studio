import type { HunkSideId, PermissionPromptPayload } from '@claude-studio/shared';
import type { JSX } from 'react';
import { useEffect, useRef, useState } from 'react';

import { postToHost } from '../bridge/vscode-api.js';

/** Matches the host's key, which is what `applyWithRejections` looks up. */
function lineKey(hunkIndex: number, side: HunkSideId, lineIndex: number): string {
  return `${String(hunkIndex)}:${side}:${String(lineIndex)}`;
}

/**
 * The write Claude is waiting on.
 *
 * Unlike the review panel, this is a gate: the CLI run is stopped until it is
 * answered, so it sits in the conversation where the user is already looking
 * rather than in a tab they might not open. Accept is not preselected — a
 * keystroke aimed at the composer must not become approval of a file change.
 *
 * Escape rejects. That is deliberate: for a prompt that blocks a running
 * process, the safe interpretation of "get this off my screen" is no.
 */
export function PermissionPrompt({
  prompt,
}: {
  readonly prompt: PermissionPromptPayload;
}): JSX.Element {
  const rejectRef = useRef<HTMLButtonElement>(null);
  /**
   * Lines struck out of the proposal.
   *
   * Held here and sent with the answer rather than reported per click: nothing
   * has been written yet, so there is no file to keep in step, and one message
   * at the end is what the CLI is actually waiting for.
   */
  const [struck, setStruck] = useState<ReadonlySet<string>>(new Set());

  // A new question starts from a clean slate; carrying strikes over would
  // silently drop lines from a change the user has not looked at.
  useEffect(() => {
    setStruck(new Set());
  }, [prompt.requestId]);

  const decide = (decision: 'accept' | 'reject'): void => {
    postToHost({
      type: 'webview/permissionDecision',
      requestId: prompt.requestId,
      decision,
      // Omitted rather than sent empty: exactOptionalPropertyTypes is on, and
      // "took it as offered" is absence.
      ...(decision === 'accept' && struck.size > 0 ? { rejectedLines: [...struck] } : {}),
    });
  };

  const toggle = (key: string): void => {
    setStruck((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  };

  const openAt = (line: number): void => {
    postToHost({ type: 'webview/openReviewLine', path: prompt.path, line });
  };

  // Focus lands on reject, so Enter cannot approve a change by accident.
  useEffect(() => {
    rejectRef.current?.focus();
  }, [prompt.requestId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        decide('reject');
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
    // Keyed on the request: a new prompt gets a new listener closing over its
    // own id, so Escape can never answer the wrong question.
  }, [prompt.requestId]);

  const added = prompt.hunks.reduce((total, hunk) => total + hunk.added.length, 0);
  const removed = prompt.hunks.reduce((total, hunk) => total + hunk.removed.length, 0);

  return (
    <section className="permission" aria-label="Claude wants to change a file">
      <header className="permission__head">
        <span className="permission__tool">{prompt.toolName}</span>
        <span className="permission__path" title={prompt.path}>
          {prompt.path}
        </span>
        {prompt.undisplayable === true ? null : (
          <span className="permission__stat">
            <span className="permission__added">+{added}</span>{' '}
            <span className="permission__removed">−{removed}</span>
          </span>
        )}
      </header>

      {prompt.undisplayable === true ? (
        <p className="permission__opaque">
          Claude Studio cannot show this change as a diff. Approve it only if you expected{' '}
          {prompt.toolName} to run here.
        </p>
      ) : (
        <div className="permission__diff">
          {prompt.wholeFile ? (
            <p className="permission__whole">The whole file is being written.</p>
          ) : null}
          {prompt.hunks.map((hunk, index) => (
            <div className="permission__hunk" key={`${String(hunk.startLine)}-${String(index)}`}>
              {hunk.removed.map((line, lineIndex) => (
                <DiffLine
                  key={`r${String(lineIndex)}`}
                  side="removed"
                  line={line}
                  // Removals are numbered from where the hunk starts, since
                  // those lines exist in the file as it stands.
                  lineNumber={hunk.startLine + lineIndex + 1}
                  struck={struck.has(lineKey(index, 'removed', lineIndex))}
                  onToggle={() => {
                    toggle(lineKey(index, 'removed', lineIndex));
                  }}
                  onOpen={() => {
                    openAt(hunk.startLine + lineIndex);
                  }}
                />
              ))}
              {hunk.added.map((line, lineIndex) => (
                <DiffLine
                  key={`a${String(lineIndex)}`}
                  side="added"
                  line={line}
                  // Additions have no line of their own yet, so they are
                  // numbered against where they will land.
                  lineNumber={hunk.startLine + hunk.removed.length + lineIndex + 1}
                  struck={struck.has(lineKey(index, 'added', lineIndex))}
                  onToggle={() => {
                    toggle(lineKey(index, 'added', lineIndex));
                  }}
                  onOpen={() => {
                    openAt(hunk.startLine);
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      {struck.size > 0 ? (
        /*
         * Said plainly because probe V7 measured the consequence: the CLI
         * reports success to the model whatever the host substitutes, so Claude
         * will go on to describe the change it proposed rather than the one
         * that landed. The user is the only one who can know, so they are told.
         */
        <p className="permission__narrowed" role="status">
          {struck.size} line{struck.size === 1 ? '' : 's'} struck out. Accepting writes only the
          rest — Claude is not told, and will describe the change it asked for.
        </p>
      ) : null}

      <footer className="permission__actions">
        <span className="permission__waiting">Claude is waiting</span>
        <button
          ref={rejectRef}
          type="button"
          className="permission__button"
          onClick={() => {
            decide('reject');
          }}
        >
          Reject
        </button>
        <button
          type="button"
          className="permission__button permission__button--accept"
          onClick={() => {
            decide('accept');
          }}
        >
          {struck.size > 0 ? 'Accept the rest' : 'Accept'}
        </button>
      </footer>
    </section>
  );
}

/**
 * One line of a proposed change.
 *
 * Two affordances that pull in different directions: the line number opens the
 * file at that spot, and the body strikes the line out of the proposal. They
 * are separate targets rather than one row with a modifier key, because the
 * consequences differ — one navigates, the other changes what gets written.
 */
function DiffLine({
  side,
  line,
  lineNumber,
  struck,
  onToggle,
  onOpen,
}: {
  readonly side: HunkSideId;
  readonly line: string;
  readonly lineNumber: number;
  readonly struck: boolean;
  readonly onToggle: () => void;
  readonly onOpen: () => void;
}): JSX.Element {
  return (
    <div
      className={['permission__line', `permission__line--${side}`, struck ? 'is-struck' : '']
        .filter(Boolean)
        .join(' ')}
    >
      <button
        type="button"
        className="permission__lineno"
        onClick={onOpen}
        title={`Open at line ${String(lineNumber)}`}
      >
        {lineNumber}
      </button>
      <span className="permission__gutter">{side === 'added' ? '+' : '−'}</span>
      <button
        type="button"
        className="permission__linebody"
        onClick={onToggle}
        aria-pressed={struck}
        title={struck ? 'Put this line back' : 'Leave this line out'}
      >
        <code>{line === '' ? ' ' : line}</code>
      </button>
    </div>
  );
}
