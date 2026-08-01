/**
 * Workspace memory — the conventions a project wants every answer to respect.
 *
 * Stored as a markdown file the user can read and edit by hand, not as JSON.
 * These are house rules; they belong in a format a person will actually
 * maintain, and one that reviews sensibly in a pull request.
 *
 * Memory enters the prompt as an ordinary `ContextItem` of kind `memory`, so it
 * is ranked and budgeted like everything else. It is important, not exempt: a
 * workspace with a very long conventions file must not crowd out the code the
 * question was about.
 */

import { createContextItem, type ContextItem } from '@claude-studio/context';

export interface MemorySection {
  readonly key: keyof WorkspaceMemory;
  /** The `## ` heading as written in the file. Matched case-insensitively. */
  readonly heading: string;
}

export interface WorkspaceMemory {
  readonly codingStyle?: string;
  readonly framework?: string;
  readonly architecture?: string;
  readonly naming?: string;
  readonly preferredLibraries?: string;
  readonly testing?: string;
  readonly reviewRules?: string;
}

/** One table, read by the parser and the renderer alike, so they cannot drift. */
export const MEMORY_SECTIONS: readonly MemorySection[] = [
  { key: 'codingStyle', heading: 'Coding style' },
  { key: 'framework', heading: 'Framework' },
  { key: 'architecture', heading: 'Architecture' },
  { key: 'naming', heading: 'Naming' },
  { key: 'preferredLibraries', heading: 'Preferred libraries' },
  { key: 'testing', heading: 'Testing' },
  { key: 'reviewRules', heading: 'Review rules' },
] as const;

const HEADING_TO_KEY = new Map(
  MEMORY_SECTIONS.map((section) => [section.heading.toLowerCase(), section.key]),
);

export function parseMemory(markdown: string): WorkspaceMemory {
  // Keys are only ever written from MEMORY_SECTIONS, so this is a WorkspaceMemory
  // by construction and needs no assertion to say so.
  const memory: WorkspaceMemory = {};
  let currentKey: string | undefined;
  let buffer: string[] = [];

  const flush = (): void => {
    if (currentKey !== undefined) {
      const body = buffer.join('\n').trim();
      if (body !== '') {
        Object.assign(memory, { [currentKey]: body });
      }
    }
    buffer = [];
  };

  for (const line of markdown.split('\n')) {
    const heading = /^##\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      // An unrecognised heading sets no key, so its body is dropped rather than
      // attributed to whichever section happened to come before it.
      currentKey = HEADING_TO_KEY.get((heading[1] ?? '').trim().toLowerCase());
      continue;
    }
    buffer.push(line);
  }
  flush();

  return memory;
}

export function renderMemory(memory: WorkspaceMemory): string {
  const sections = MEMORY_SECTIONS.flatMap((section) => {
    const body = memory[section.key];
    return body === undefined || body.trim() === '' ? [] : [`## ${section.heading}\n\n${body}`];
  });

  return sections.length === 0 ? '' : sections.join('\n\n');
}

export function memoryToContextItem(memory: WorkspaceMemory): ContextItem | undefined {
  const content = renderMemory(memory);
  if (content === '') {
    return undefined;
  }

  return createContextItem({
    id: 'memory:workspace',
    kind: 'memory',
    label: 'Workspace conventions',
    content,
    baseScore: 1,
  });
}
