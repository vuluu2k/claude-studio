import { describe, expect, it } from 'vitest';

import { MEMORY_SECTIONS, parseMemory, renderMemory, memoryToContextItem } from './memory.js';

const SAMPLE = `# Workspace conventions

## Coding style
Two-space indent. Named exports only.

## Testing
Vitest. Every bugfix starts with a failing test.

## Review rules
No \`any\`. No magic strings.
`;

describe('parseMemory', () => {
  it('reads each known section', () => {
    const memory = parseMemory(SAMPLE);

    expect(memory.codingStyle).toContain('Two-space indent');
    expect(memory.testing).toContain('Vitest');
    expect(memory.reviewRules).toContain('No magic strings');
  });

  it('omits sections the file does not define, rather than inventing them', () => {
    const memory = parseMemory('## Coding style\nTabs.\n');

    expect(memory.codingStyle).toBe('Tabs.');
    expect(memory).not.toHaveProperty('testing');
  });

  it('ignores headings it does not recognise', () => {
    const memory = parseMemory('## Astrology\nMercury is retrograde.\n');

    expect(Object.keys(memory)).toEqual([]);
  });

  it('returns nothing for an empty file', () => {
    expect(parseMemory('')).toEqual({});
  });

  it('is case-insensitive about headings, because humans write these by hand', () => {
    expect(parseMemory('## CODING STYLE\nTabs.\n').codingStyle).toBe('Tabs.');
  });
});

describe('renderMemory', () => {
  it('round-trips through parse', () => {
    expect(parseMemory(renderMemory(parseMemory(SAMPLE)))).toEqual(parseMemory(SAMPLE));
  });

  it('renders nothing at all when there is nothing to say', () => {
    expect(renderMemory({})).toBe('');
  });
});

describe('memoryToContextItem', () => {
  it('produces a memory-kind item so it is ranked and budgeted like anything else', () => {
    const item = memoryToContextItem(parseMemory(SAMPLE));

    expect(item?.kind).toBe('memory');
    expect(item?.content).toContain('Two-space indent');
  });

  it('produces nothing when the workspace has no conventions recorded', () => {
    expect(memoryToContextItem({})).toBeUndefined();
  });
});

describe('MEMORY_SECTIONS', () => {
  it('is the single place a section name is written down', () => {
    expect(MEMORY_SECTIONS.map((section) => section.key)).toContain('codingStyle');
  });
});
