/**
 * Identifier generation. Injectable because the Claude Code CLI requires a real
 * UUID for `--session-id`, and tests need reproducible ids.
 */

export interface IdGenerator {
  /** RFC 4122 v4 UUID. Must be a real UUID — the CLI rejects anything else. */
  uuid(): string;
  /** Short opaque id for in-process entities (runs, tasks, timeline entries). */
  short(prefix: string): string;
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidV4(value: string): boolean {
  return UUID_V4.test(value);
}

export function createIdGenerator(random: () => string = () => crypto.randomUUID()): IdGenerator {
  let counter = 0;
  return {
    uuid: random,
    short(prefix) {
      counter += 1;
      return `${prefix}_${counter.toString(36)}${random().slice(0, 8)}`;
    },
  };
}

/** Deterministic generator for tests: uuid-0000-…, run_1, run_2, … */
export function createFakeIdGenerator(): IdGenerator {
  let uuidCounter = 0;
  let shortCounter = 0;
  return {
    uuid() {
      const n = (uuidCounter++).toString(16).padStart(12, '0');
      return `00000000-0000-4000-8000-${n}`;
    },
    short(prefix) {
      shortCounter += 1;
      return `${prefix}_${String(shortCounter)}`;
    },
  };
}
