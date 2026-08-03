import type { ReviewDecisionId, ReviewFilePayload } from '@claude-studio/shared';
import type { JSX } from 'react';

import { postToHost } from '../bridge/vscode-api.js';

/**
 * A proposed write, decided where it happened.
 *
 * This used to be a whole sidebar view. Sending the user to another tab to
 * accept a change put the diff somewhere other than the sentence that explained
 * it, and the tab said "Nothing is waiting for review" for most of its life.
 * In the transcript the change sits directly under the turn that produced it.
 *
 * The host owns the decisions; this only reports what was pressed and draws
 * what comes back. One direction is what stops the panel and the disk
 * disagreeing about what was kept.
 */
export function ReviewCard({
  files,
}: {
  readonly files: readonly ReviewFilePayload[];
}): JSX.Element | null {
  if (files.length === 0) {
    return null;
  }

  // `path` is omitted rather than sent as undefined: exactOptionalPropertyTypes
  // is on, and the host distinguishes "this file" from "all files" by absence.
  const decide = (decision: ReviewDecisionId, path?: string): void => {
    postToHost(
      path === undefined
        ? { type: 'webview/reviewDecision', decision }
        : { type: 'webview/reviewDecision', decision, path },
    );
  };

  const pending = files.filter((file) => file.decision === 'pending').length;

  return (
    <div className="review">
      <header className="review-header">
        <span>
          {files.length} file{files.length === 1 ? '' : 's'}
          {pending > 0 ? ` · ${String(pending)} awaiting you` : ' · all decided'}
        </span>
        {pending > 0 ? (
          <span className="review-actions">
            <button
              type="button"
              onClick={() => {
                decide('accepted');
              }}
            >
              Accept all
            </button>
            <button
              type="button"
              onClick={() => {
                decide('rejected');
              }}
            >
              Reject all
            </button>
          </span>
        ) : null}
      </header>

      {files.map((file) => (
        <section key={file.path} className={`review-file review-${file.decision}`}>
          <header>
            <code>{file.path}</code>
            <span className="review-actions">
              <button
                type="button"
                onClick={() => {
                  decide('accepted', file.path);
                }}
              >
                Keep
              </button>
              <button
                type="button"
                onClick={() => {
                  decide('rejected', file.path);
                }}
              >
                Revert
              </button>
            </span>
          </header>

          {file.hunks.map((hunk, index) => (
            <pre key={`${file.path}:${String(hunk.startLine)}:${String(index)}`} className="hunk">
              <span className="hunk-line-number">@{hunk.startLine + 1}</span>
              {hunk.removed.map((line, lineIndex) => (
                <div key={`-${String(lineIndex)}`} className="hunk-removed">
                  {`- ${line}`}
                </div>
              ))}
              {hunk.added.map((line, lineIndex) => (
                <div key={`+${String(lineIndex)}`} className="hunk-added">
                  {`+ ${line}`}
                </div>
              ))}
            </pre>
          ))}
        </section>
      ))}
    </div>
  );
}
