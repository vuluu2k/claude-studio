import { describe, expect, it } from 'vitest';

import { filterCommands } from './command-filter.js';
import type { ComposerCommand } from './store.js';

const command = (
  name: string,
  description = '',
  source: ComposerCommand['source'] = 'user',
): ComposerCommand => ({
  name,
  description,
  source,
});

describe('filterCommands', () => {
  it('matches the part of a namespaced name the user actually remembers', () => {
    // The bug this exists for: `startsWith` matched nothing once plugin
    // commands arrived, because every one of them is prefixed.
    const found = filterCommands([command('oh-my-claudecode:verify')], 'verify');

    expect(found.map((c) => c.name)).toEqual(['oh-my-claudecode:verify']);
  });

  it('ranks a whole-name prefix above a segment match', () => {
    const found = filterCommands([command('omc:plan'), command('plan')], 'plan');

    expect(found.map((c) => c.name)).toEqual(['plan', 'omc:plan']);
  });

  it('ranks a segment match above a mid-word one', () => {
    const found = filterCommands([command('replanner'), command('omc:plan')], 'plan');

    expect(found.map((c) => c.name)).toEqual(['omc:plan', 'replanner']);
  });

  it('falls back to the description, so a forgotten name is still findable', () => {
    const found = filterCommands([command('ctx', 'Show context window usage')], 'context');

    expect(found.map((c) => c.name)).toEqual(['ctx']);
  });

  it('ignores case in both directions', () => {
    expect(filterCommands([command('Deploy')], 'dep')).toHaveLength(1);
    expect(filterCommands([command('deploy')], 'DEP')).toHaveLength(1);
  });

  it('keeps host order when ranks tie, so Studio verbs stay on top', () => {
    const found = filterCommands(
      [command('review', '', 'studio'), command('reviewer', '', 'plugin')],
      'review',
    );

    expect(found.map((c) => c.name)).toEqual(['review', 'reviewer']);
  });

  it('returns everything, up to the limit, for an empty query', () => {
    const all = Array.from({ length: 50 }, (_, index) => command(`c${String(index)}`));

    expect(filterCommands(all, '')).toHaveLength(40);
  });

  it('caps a broad match rather than rendering hundreds of rows', () => {
    const all = Array.from({ length: 100 }, (_, index) => command(`plan${String(index)}`));

    expect(filterCommands(all, 'plan')).toHaveLength(40);
  });

  it('returns nothing when nothing matches', () => {
    expect(filterCommands([command('deploy')], 'zzz')).toEqual([]);
  });
});
