import { FakeClock, type EngineEvent } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { DeltaCoalescer } from './delta-coalescer.js';

function coalescer(windowMs = 16): {
  clock: FakeClock;
  emitted: EngineEvent[];
  subject: DeltaCoalescer;
} {
  const clock = new FakeClock();
  const emitted: EngineEvent[] = [];
  return {
    clock,
    emitted,
    subject: new DeltaCoalescer({
      clock,
      windowMs,
      emit: (event) => {
        emitted.push(event);
      },
    }),
  };
}

describe('DeltaCoalescer', () => {
  it('holds a text delta rather than emitting it immediately', () => {
    const { emitted, subject } = coalescer();

    subject.push({ kind: 'text_delta', text: 'a' });

    expect(emitted).toEqual([]);
  });

  it('emits one joined delta when the window closes', () => {
    const { clock, emitted, subject } = coalescer();

    subject.push({ kind: 'text_delta', text: 'Hel' });
    subject.push({ kind: 'text_delta', text: 'lo' });
    clock.advance(16);

    expect(emitted).toEqual([{ kind: 'text_delta', text: 'Hello' }]);
  });

  it('turns a thousand tokens into a handful of messages', () => {
    const { clock, emitted, subject } = coalescer();

    for (let index = 0; index < 1000; index += 1) {
      subject.push({ kind: 'text_delta', text: 'x' });
      // A token every 2ms: eight windows' worth of work.
      clock.advance(2);
    }
    subject.flush();

    expect(emitted.length).toBeLessThan(200);
    expect(emitted.map((event) => ('text' in event ? event.text : '')).join('')).toHaveLength(1000);
  });

  it('passes every other event through untouched and immediately', () => {
    const { emitted, subject } = coalescer();

    subject.push({ kind: 'tool_use', toolUseId: 't', name: 'Edit', input: {} });

    expect(emitted).toHaveLength(1);
  });

  it('flushes pending text before letting a later event overtake it', () => {
    const { emitted, subject } = coalescer();

    subject.push({ kind: 'text_delta', text: 'partial' });
    subject.push({ kind: 'result', outcome: 'success' } as EngineEvent);

    // Order matters: a result arriving before its own text would render wrong.
    expect(emitted[0]).toEqual({ kind: 'text_delta', text: 'partial' });
    expect(emitted[1]?.kind).toBe('result');
  });

  it('flushes on demand, so a finished run loses nothing', () => {
    const { emitted, subject } = coalescer();

    subject.push({ kind: 'text_delta', text: 'tail' });
    subject.flush();

    expect(emitted).toEqual([{ kind: 'text_delta', text: 'tail' }]);
  });

  it('is safe to flush when nothing is pending', () => {
    const { emitted, subject } = coalescer();

    subject.flush();

    expect(emitted).toEqual([]);
  });

  it('emits nothing further after dispose, and drops no earlier text', () => {
    const { emitted, subject } = coalescer();

    subject.push({ kind: 'text_delta', text: 'kept' });
    subject.dispose();

    expect(emitted).toEqual([{ kind: 'text_delta', text: 'kept' }]);
  });
});

describe('flushing without the event loop', () => {
  it('emits progressively even when no timer ever runs', () => {
    // The real failure: `for await` over an already-resolved stream yields to
    // microtasks but never to macrotasks, so the 16ms timeout never fires and
    // the whole reply lands in one flush at the end. Nothing advances the clock
    // in this test, which is exactly that situation.
    const { emitted, subject } = coalescer();

    for (let index = 0; index < 20; index += 1) {
      subject.push({ kind: 'text_delta', text: 'x'.repeat(10) });
    }

    expect(emitted.length).toBeGreaterThan(1);
  });

  it('loses no characters when flushing by size', () => {
    const { emitted, subject } = coalescer();

    for (let index = 0; index < 20; index += 1) {
      subject.push({ kind: 'text_delta', text: 'x'.repeat(10) });
    }
    subject.flush();

    const total = emitted.map((event) => ('text' in event ? event.text : '')).join('');
    expect(total).toHaveLength(200);
  });

  it('still batches: a long answer is tens of messages, not thousands', () => {
    const { emitted, subject } = coalescer();

    for (let index = 0; index < 2000; index += 1) {
      subject.push({ kind: 'text_delta', text: 'x' });
    }
    subject.flush();

    expect(emitted.length).toBeLessThan(60);
  });
});
