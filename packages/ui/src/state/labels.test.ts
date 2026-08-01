import { describe, expect, it } from 'vitest';

import { modelChoice, modelChoices, permissionChoice, permissionChoices } from './labels.js';

describe('permissionChoice', () => {
  it('names the mode by what it does, not by its CLI identifier', () => {
    expect(permissionChoice('bypassPermissions').label).toBe('Bypass all checks');
    expect(permissionChoice('dontAsk').label).toBe("Don't ask");
  });

  it('marks every mode that can write or run without asking', () => {
    const risky = permissionChoices([
      'manual',
      'plan',
      'acceptEdits',
      'auto',
      'dontAsk',
      'bypassPermissions',
    ])
      .filter((choice) => choice.risky === true)
      .map((choice) => choice.value);

    // `manual` and `plan` are the two that cannot surprise the user.
    expect(risky).toEqual(['acceptEdits', 'auto', 'dontAsk', 'bypassPermissions']);
  });

  it('shows an unknown mode rather than hiding it', () => {
    // A CLI release that adds a mode must not silently vanish from the picker.
    expect(permissionChoice('futureMode')).toEqual({ value: 'futureMode', label: 'futureMode' });
  });
});

describe('modelChoice', () => {
  it('gives the empty default a name a person can read', () => {
    expect(modelChoice('')).toEqual({
      value: '',
      label: 'Auto',
      detail: 'Whatever the CLI is configured for',
    });
  });

  it('keeps the order it was given', () => {
    expect(modelChoices(['', 'opus', 'haiku']).map((choice) => choice.label)).toEqual([
      'Auto',
      'Opus',
      'Haiku',
    ]);
  });
});
