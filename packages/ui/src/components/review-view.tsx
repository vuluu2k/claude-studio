import type { ReviewDecisionId, ReviewFilePayload } from '@claude-studio/shared';

import { postToHost } from '../bridge/vscode-api.js';

/**
 * Composer review.
 *
 * The host owns the decisions; this view only reports what the user pressed and
 * renders whatever comes back. Keeping the state one-directional is what stops
 * the panel and the disk disagreeing about what was accepted.
 */
export function ReviewView({ files }: { readonly files: readonly ReviewFilePayload[] }) {
  // `path` is omitted rather than sent as undefined: exactOptionalPropertyTypes
  // is on, and the host distinguishes "this file" from "all files" by absence.
  const decide = (decision: ReviewDecisionId, path?: string): void => {
    postToHost(
      path === undefined
        ? { type: 'webview/reviewDecision', decision }
        : { type: 'webview/reviewDecision', decision, path },
    );
  };

  if (files.length === 0) {
    return (
      <div className="empty">
        <p>Nothing is waiting for review.</p>
        <p className="muted">
          Changes proposed by an agent appear here, grouped by file, before anything is kept.
        </p>
      </div>
    );
  }

  const pending = files.filter((file) => file.decision === 'pending').length;

  return (
    <div className="review">
      <header className="review-header">
        <span>
          {files.length} file{files.length === 1 ? '' : 's'}
          {pending > 0 ? ` · ${String(pending)} awaiting you` : ' · all decided'}
        </span>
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
