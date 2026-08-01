import type { PermissionPromptPayload } from '@claude-studio/shared';
import type { JSX } from 'react';
import { useEffect, useRef } from 'react';

import { postToHost } from '../bridge/vscode-api.js';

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

  const decide = (decision: 'accept' | 'reject'): void => {
    postToHost({
      type: 'webview/permissionDecision',
      requestId: prompt.requestId,
      decision,
    });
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
                <div
                  className="permission__line permission__line--removed"
                  key={`r${String(lineIndex)}`}
                >
                  <span className="permission__gutter">−</span>
                  <code>{line}</code>
                </div>
              ))}
              {hunk.added.map((line, lineIndex) => (
                <div
                  className="permission__line permission__line--added"
                  key={`a${String(lineIndex)}`}
                >
                  <span className="permission__gutter">+</span>
                  <code>{line}</code>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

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
          Accept
        </button>
      </footer>
    </section>
  );
}
