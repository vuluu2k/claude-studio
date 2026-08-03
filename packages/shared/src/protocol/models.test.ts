import { describe, expect, it } from 'vitest';

import { API_MODEL_OPTIONS, CLI_MODEL_OPTIONS, withConfiguredModel } from './models.js';

describe('model catalogues', () => {
  it('offers the CLI aliases and the API full ids, never the two mixed', () => {
    // The bug this guards: the composer sent `opus` to `POST /v1/messages`,
    // which has no aliases and answers 404. An alias is a CLI convenience.
    const cliIds = CLI_MODEL_OPTIONS.map((option) => option.id);
    const apiIds = API_MODEL_OPTIONS.map((option) => option.id);

    expect(cliIds).toEqual(['', 'opus', 'sonnet', 'haiku']);
    expect(apiIds.every((id) => id.startsWith('claude-'))).toBe(true);
    expect(apiIds.some((id) => cliIds.includes(id))) /* no overlap */
      .toBe(false);
  });

  it('gives the API list no empty id', () => {
    // Every API request names a model: there is no "whatever is configured"
    // for a backend with no configuration of its own to fall back to.
    expect(API_MODEL_OPTIONS.some((option) => option.id === '')).toBe(false);
  });

  it('names every option', () => {
    for (const option of [...CLI_MODEL_OPTIONS, ...API_MODEL_OPTIONS]) {
      expect(option.label).not.toBe('');
      expect(option.detail).not.toBe('');
    }
  });
});

describe('withConfiguredModel', () => {
  it('leaves a known model alone', () => {
    expect(withConfiguredModel(API_MODEL_OPTIONS, 'claude-opus-5')).toBe(API_MODEL_OPTIONS);
  });

  it('appends a model it has never heard of, so the picker can show it', () => {
    // A gateway serving its own names is the case: without this the picker
    // reads as some model the user never chose while every request carries
    // theirs.
    const widened = withConfiguredModel(API_MODEL_OPTIONS, 'internal-relay-v2');

    expect(widened).toHaveLength(API_MODEL_OPTIONS.length + 1);
    expect(widened.at(-1)).toEqual({
      id: 'internal-relay-v2',
      label: 'internal-relay-v2',
      detail: 'From your settings',
    });
  });

  it("does not append the CLI's empty default twice", () => {
    expect(withConfiguredModel(CLI_MODEL_OPTIONS, '')).toBe(CLI_MODEL_OPTIONS);
  });
});
