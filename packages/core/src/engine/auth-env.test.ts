import { describe, expect, it } from 'vitest';

import { describeAuthSource, isAuthSource, resolveAuthEnvironment } from './auth-env.js';

describe('resolveAuthEnvironment', () => {
  it('changes nothing by default, which is what a terminal would do', () => {
    expect(resolveAuthEnvironment('inherit').unset).toEqual([]);
  });

  it('hides the API-key variables when the user picks their subscription', () => {
    // Both, not just ANTHROPIC_API_KEY: leaving ANTHROPIC_AUTH_TOKEN behind
    // would keep the CLI on API-client auth and the setting would appear to
    // do nothing.
    expect(resolveAuthEnvironment('subscription').unset).toEqual([
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_AUTH_TOKEN',
    ]);
  });
});

describe('isAuthSource', () => {
  it('accepts the two real sources and nothing else', () => {
    expect(isAuthSource('inherit')).toBe(true);
    expect(isAuthSource('subscription')).toBe(true);
    expect(isAuthSource('apiKey')).toBe(false);
    expect(isAuthSource(undefined)).toBe(false);
  });
});

describe('describeAuthSource', () => {
  it('names the variable that is overriding the login', () => {
    // The symptom the user sees is "connectors are disabled". This is where
    // the cause has to be legible.
    const described = describeAuthSource('inherit', { ANTHROPIC_API_KEY: 'sk-x' });

    expect(described).toContain('ANTHROPIC_API_KEY');
    expect(described).toContain('connectors are disabled');
  });

  it('reports the subscription when no key is present', () => {
    expect(describeAuthSource('inherit', {})).toContain('subscription');
  });

  it('says the key is being hidden when the user chose to hide it', () => {
    const described = describeAuthSource('subscription', { ANTHROPIC_API_KEY: 'sk-x' });

    expect(described).toContain('hidden');
    expect(described).not.toContain('connectors are disabled');
  });

  it('treats an empty variable as absent', () => {
    // An exported-but-empty variable is a common shell accident and does not
    // authenticate anything.
    expect(describeAuthSource('inherit', { ANTHROPIC_API_KEY: '' })).toContain('subscription');
  });

  it('lists both variables when both are set', () => {
    const described = describeAuthSource('inherit', {
      ANTHROPIC_API_KEY: 'sk-x',
      ANTHROPIC_AUTH_TOKEN: 't',
    });

    expect(described).toContain('ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN');
  });
});
