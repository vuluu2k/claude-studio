import type { JSX } from 'react';
import { useEffect, useState } from 'react';

import { currentActivity, elapsedLabel } from '../state/activity.js';
import type { TimelineEntry } from '../state/store.js';

/**
 * The "it is still working" line.
 *
 * A run goes quiet for seconds at a time — reading a large file, waiting on the
 * model, running a command. With nothing on screen the only honest reading is
 * that it has hung, and the user cancels something that was fine.
 *
 * Three signals, in order of how much they carry: what step it is on, how long
 * it has been going, and a pulse that proves the view is still live.
 */
export function LiveStatus({
  entries,
  startedAt,
  onCancel,
}: {
  readonly entries: readonly TimelineEntry[];
  readonly startedAt: number;
  readonly onCancel: () => void;
}): JSX.Element {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    // One second, matching the resolution of what is displayed. Faster would
    // re-render for nothing.
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  const activity = currentActivity(entries);

  return (
    <div className="live" aria-live="polite">
      <span className="live__pulse" aria-hidden="true" />
      <span className="live__label">{activity.label}</span>
      {activity.detail === undefined ? null : (
        <span className="live__detail">{activity.detail}</span>
      )}
      <span className="live__elapsed">{elapsedLabel(startedAt, now)}</span>
      <button type="button" className="live__cancel" onClick={onCancel}>
        Stop
      </button>
    </div>
  );
}
