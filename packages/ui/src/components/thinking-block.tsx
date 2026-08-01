import type { JSX } from 'react';
import { useState } from 'react';

/**
 * Reasoning, shown the way Cursor shows it: open while it is happening, folded
 * away once the answer arrives.
 *
 * Thinking is worth seeing — it is how you tell "misunderstood the question"
 * from "understood it and chose differently" — but it is not the answer, and
 * leaving it expanded buries what the user actually asked for.
 *
 * `live` drives the default rather than a `useEffect` that collapses on
 * completion: the user's own toggle must survive the answer landing, and an
 * effect racing their click is exactly how that breaks.
 */
export function ThinkingBlock({
  text,
  live,
}: {
  readonly text: string;
  readonly live: boolean;
}): JSX.Element {
  const [override, setOverride] = useState<boolean | undefined>(undefined);
  const expanded = override ?? live;

  const lines = text.split('\n').filter((line) => line.trim() !== '').length;

  return (
    <div className={`thinking ${expanded ? 'thinking--open' : 'thinking--closed'}`}>
      <button
        type="button"
        className="thinking__toggle"
        aria-expanded={expanded}
        onClick={() => {
          setOverride(!expanded);
        }}
      >
        <span className="thinking__chevron" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>
        <span className="thinking__label">
          {live ? 'Thinking…' : `Thought for ${String(lines)} line${lines === 1 ? '' : 's'}`}
        </span>
      </button>
      {expanded ? <div className="thinking__body">{text}</div> : null}
    </div>
  );
}
