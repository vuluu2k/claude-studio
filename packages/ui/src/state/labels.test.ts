import { describe, expect, it } from 'vitest';

import { API_MODEL_OPTIONS, CLI_MODEL_OPTIONS } from '@claude-studio/shared';

import { modelChoices, permissionChoice, permissionChoices } from './labels.js';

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

describe('modelChoices', () => {
  it('carries the id through as the value, so the picker sends what the backend takes', () => {
    // The whole point of the option list: a label is for reading, an id is for
    // sending, and mixing them is how `--model opus` became a 404 on the API.
    expect(modelChoices(API_MODEL_OPTIONS).map((choice) => choice.value)).toEqual([
      'claude-opus-5',
      'claude-sonnet-5',
      'claude-haiku-4-5',
      'claude-fable-5',
    ]);
  });

  it('keeps the order it was given', () => {
    expect(modelChoices(CLI_MODEL_OPTIONS).map((choice) => choice.label)).toEqual([
      'Auto',
      'Opus',
      'Sonnet',
      'Haiku',
    ]);
  });

  it('shows a model the host invented, rather than dropping it', () => {
    expect(modelChoices([{ id: 'gateway/fast', label: 'gateway/fast', detail: 'x' }])).toEqual([
      { value: 'gateway/fast', label: 'gateway/fast', detail: 'x' },
    ]);
  });
});
