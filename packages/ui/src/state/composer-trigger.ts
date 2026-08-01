/**
 * What the composer should be offering, given what has been typed.
 *
 * Pure, and separate from the component, because the fiddly part is not drawing
 * the menu — it is deciding when a `/` or `@` is a trigger and when it is just
 * a character in a sentence. That distinction is worth tests.
 */

export interface TriggerState {
  readonly kind: 'none' | 'command' | 'file';
  /** Text typed after the trigger character, used to filter the menu. */
  readonly query: string;
  /** Index of the trigger character, so an accepted item can replace from here. */
  readonly start: number;
}

const NONE: TriggerState = { kind: 'none', query: '', start: -1 };

/**
 * A slash command is only a command at the very start of the prompt. Anywhere
 * else — a path, a date, "and/or" — it is ordinary text.
 */
function commandTrigger(text: string, caret: number): TriggerState | undefined {
  if (!text.startsWith('/')) {
    return undefined;
  }
  const query = text.slice(1, caret);
  // A space ends the command name; after that the user is writing arguments.
  return query.includes(' ') ? undefined : { kind: 'command', query, start: 0 };
}

/**
 * An `@` triggers the file picker only when it starts a word. `user@host` and
 * an email address must stay ordinary text.
 */
function fileTrigger(text: string, caret: number): TriggerState | undefined {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at === -1) {
    return undefined;
  }

  const preceding = at === 0 ? ' ' : (before[at - 1] ?? ' ');
  if (!/\s/.test(preceding)) {
    return undefined;
  }

  const query = before.slice(at + 1);
  // Whitespace closes the picker: the user moved on to writing the prompt.
  return /\s/.test(query) ? undefined : { kind: 'file', query, start: at };
}

export function triggerAt(text: string, caret: number): TriggerState {
  return fileTrigger(text, caret) ?? commandTrigger(text, caret) ?? NONE;
}

/** Replaces the trigger and its query with `value`, leaving a trailing space. */
export function applyTrigger(text: string, trigger: TriggerState, value: string): string {
  if (trigger.kind === 'none') {
    return text;
  }
  const head = text.slice(0, trigger.start);
  const consumed = trigger.kind === 'command' ? 1 + trigger.query.length : 1 + trigger.query.length;
  const tail = text.slice(trigger.start + consumed);
  const prefix = trigger.kind === 'command' ? '/' : '@';
  return `${head}${prefix}${value} ${tail.trimStart()}`;
}
