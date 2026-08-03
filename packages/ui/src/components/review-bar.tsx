import type { ReviewDecisionId, ReviewFilePayload } from '@claude-studio/shared';
import type { JSX } from 'react';

import { postToHost } from '../bridge/vscode-api.js';
import { reviewSummary } from '../state/review-summary.js';

/**
 * What is waiting on you, pinned above the composer.
 *
 * This used to be a card in the transcript, which meant the two buttons that
 * decide a whole run scrolled off the moment Claude said anything else. A
 * decision that applies to the session belongs where the session's controls
 * are: next to the input, always on screen, at a fixed place your hand can
 * learn.
 *
 * It deliberately does not draw the diff. The change is in the editor, with
 * syntax highlighting, with the code around it, and with per-hunk accept and
 * reject on the line itself — a second rendering in a 300px column was a worse
 * copy of a better view. Clicking a file here is how you get there.
 */
export function ReviewBar({
  files,
}: {
  readonly files: readonly ReviewFilePayload[];
}): JSX.Element | null {
  if (files.length === 0) {
    return null;
  }

  const summary = reviewSummary(files);

  // `path` is omitted rather than sent as undefined: exactOptionalPropertyTypes
  // is on, and the host distinguishes "this file" from "all files" by absence.
  const decideAll = (decision: ReviewDecisionId): void => {
    postToHost({ type: 'webview/reviewDecision', decision });
  };

  return (
    <div className="review-bar">
      <div className="review-bar__row">
        <span className="review-bar__count">{summary.headline}</span>
        {summary.pending > 0 ? (
          <>
            {/* Reject reads as the quieter of the two on purpose: throwing the
                work away should not be the button the eye lands on first. */}
            <button
              type="button"
              className="review-bar__action"
              onClick={() => {
                decideAll('rejected');
              }}
            >
              Reject all
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                decideAll('accepted');
              }}
            >
              Accept all
            </button>
          </>
        ) : null}
      </div>

      <div className="review-bar__files">
        {summary.chips.map((chip) => (
          <button
            key={chip.path}
            type="button"
            className={`review-chip review-chip--${chip.decision}`}
            title={`${chip.path} · ${String(chip.hunks)} change${chip.hunks === 1 ? '' : 's'}`}
            onClick={() => {
              // Focus goes with it. Clicking a file here is the decision to go
              // and read it, and the accept/reject keybindings only reach the
              // editor that has the caret.
              postToHost({
                type: 'webview/openReviewLine',
                path: chip.path,
                line: chip.line,
                focus: true,
              });
            }}
          >
            <span className="review-chip__dot" aria-hidden="true" />
            <span className="review-chip__name">{chip.label}</span>
            {chip.hunks > 1 ? (
              <span className="review-chip__count">{String(chip.hunks)}</span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}
