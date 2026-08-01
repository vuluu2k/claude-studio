/**
 * Which credentials the spawned CLI is allowed to see.
 *
 * Until now the child simply inherited `process.env`, which is fine right up
 * until the inherited environment is not the one the user meant. An
 * `ANTHROPIC_API_KEY` exported in a shell profile silently takes precedence
 * over a `claude /login` subscription, and the CLI then reports that claude.ai
 * connectors are disabled — from VS Code, with nothing in the extension's own
 * settings to explain why. Whether the extension host inherited that variable
 * depends on how VS Code was launched, so the same machine behaves differently
 * from the dock and from a terminal.
 *
 * Making the choice explicit is the fix. It is deliberately a choice between
 * credential *sources* and not a place to type a key: the extension never asks
 * for one, never stores one, and never puts one in a settings file.
 */

/** Vars that make the CLI authenticate as an API client rather than as you. */
export const API_KEY_ENV_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] as const;

export const AUTH_SOURCES = ['inherit', 'subscription'] as const;
export type AuthSource = (typeof AUTH_SOURCES)[number];

export function isAuthSource(value: unknown): value is AuthSource {
  return typeof value === 'string' && (AUTH_SOURCES as readonly string[]).includes(value);
}

export interface AuthEnvironment {
  /** Variables to remove from the inherited environment before spawning. */
  readonly unset: readonly string[];
}

export function resolveAuthEnvironment(source: AuthSource): AuthEnvironment {
  // `inherit` is the default because it is what a terminal would do, and a tool
  // that quietly drops credentials the user configured elsewhere is worse than
  // one that explains the consequence.
  return source === 'subscription' ? { unset: [...API_KEY_ENV_VARS] } : { unset: [] };
}

/**
 * Names the credential the CLI will actually use, for the settings panel.
 *
 * Reported rather than inferred at the point of failure: "connectors are
 * disabled" is a symptom, and the user needs the cause where they can act on it.
 */
export function describeAuthSource(
  source: AuthSource,
  environment: Readonly<Record<string, string | undefined>>,
): string {
  const present = API_KEY_ENV_VARS.filter((name) => (environment[name] ?? '') !== '');
  if (source === 'subscription') {
    return present.length === 0
      ? 'Your Claude subscription (claude /login)'
      : `Your Claude subscription — ${present.join(' and ')} hidden from the CLI`;
  }
  return present.length === 0
    ? 'Your Claude subscription (claude /login)'
    : `${present.join(' and ')} from the environment — claude.ai connectors are disabled`;
}
