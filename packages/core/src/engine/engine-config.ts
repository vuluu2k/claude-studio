/**
 * Engine configuration.
 *
 * Every tunable lives here with an explicit default, and `packages/extension`
 * overlays VS Code settings on top. Nothing downstream reads a literal.
 */

import { type AuthSource } from './auth-env.js';

/** The one CLI permission mode set that `claude --help` accepts on 2.1.x. */
export const CLI_PERMISSION_MODES = [
  'acceptEdits',
  'auto',
  'bypassPermissions',
  'manual',
  'dontAsk',
  'plan',
] as const;

export type CliPermissionMode = (typeof CLI_PERMISSION_MODES)[number];

export function isCliPermissionMode(value: unknown): value is CliPermissionMode {
  return typeof value === 'string' && (CLI_PERMISSION_MODES as readonly string[]).includes(value);
}

/** Engine-level intents. Each maps to a CLI permission mode + prompt framing. */
export const ENGINE_MODES = ['plan', 'execute', 'edit', 'review'] as const;
export type EngineMode = (typeof ENGINE_MODES)[number];

export interface EngineModePolicy {
  readonly permissionMode: CliPermissionMode;
  /** Appended to the system prompt to frame the mode. Empty string = no append. */
  readonly systemPromptAppend: string;
}

/**
 * Mode → CLI policy.
 *
 * `plan` and `review` are read-only intents, so they run under the CLI's own
 * `plan` permission mode: the model cannot write files even if it decides to
 * try. This is what enforces "Không bao giờ edit file ngay" at the process
 * boundary rather than by asking the model nicely.
 */
export const DEFAULT_MODE_POLICIES: Readonly<Record<EngineMode, EngineModePolicy>> = {
  plan: {
    permissionMode: 'plan',
    systemPromptAppend:
      'You are running inside Claude Studio in PLAN mode. Investigate and produce a concrete, ordered plan. Do not modify any file.',
  },
  review: {
    permissionMode: 'plan',
    systemPromptAppend:
      'You are running inside Claude Studio in REVIEW mode. Read and critique the code. Do not modify any file.',
  },
  edit: {
    // `manual`, not `acceptEdits`. This is what makes mechanism (iv) work: the
    // CLI announces the edit as a tool_use block and its own write is refused,
    // so the host can render the diff and apply it only once the user accepts.
    // `acceptEdits` would let the write land before anyone saw it.
    //
    // Not `dontAsk` either. Spike V4 found its refusal tells the model it "may
    // attempt to accomplish this action using other tools", which invites it to
    // write through Bash and past an interceptor watching the edit path.
    permissionMode: 'manual',
    systemPromptAppend:
      'You are running inside Claude Studio in EDIT mode. Apply the requested change. Every edit is surfaced to the user for review before it is kept.',
  },
  execute: {
    permissionMode: 'acceptEdits',
    systemPromptAppend:
      'You are running inside Claude Studio in EXECUTE mode. Carry out the approved plan.',
  },
};

/** Which engine drives a run. */
export const ENGINE_BACKENDS = ['cli', 'api'] as const;
export type EngineBackend = (typeof ENGINE_BACKENDS)[number];

export function isEngineBackend(value: unknown): value is EngineBackend {
  return typeof value === 'string' && (ENGINE_BACKENDS as readonly string[]).includes(value);
}

/**
 * Settings for talking to the Messages API directly.
 *
 * Separate from `EngineConfig` because almost nothing carries over: the API has
 * no executable, no permission mode, no MCP config. Sharing one shape would
 * mean half its fields were meaningless whichever backend was selected.
 */
export interface ApiEngineConfig {
  /**
   * Where requests go. Empty means the SDK's default (`api.anthropic.com`).
   *
   * Configurable because the SDK is: enterprise relays, self-hosted gateways
   * and test doubles all sit behind a different host and are otherwise
   * identical. Claude Studio does not alter the request beyond this.
   */
  readonly baseUrl: string;
  /**
   * The key, when it is not supplied through the environment.
   *
   * `ANTHROPIC_API_KEY` wins. A key stored in settings ends up in a JSON file
   * that Settings Sync copies between machines and that a workspace-level
   * `.vscode/settings.json` can commit, so the environment is the safer of the
   * two and the code prefers it.
   */
  readonly apiKey: string;
  /**
   * A bearer token, for hosts that authenticate that way rather than with a key.
   *
   * Sent as `Authorization: Bearer` instead of `x-api-key`, and **never
   * alongside a key** — the SDK would send both headers and the API rejects
   * that outright. `resolveAuth` is what enforces the either/or.
   */
  readonly authToken: string;
  /** Full model id — `claude-opus-5`, not the CLI's `opus` alias. */
  readonly model: string;
  /** Ceiling on a single response, covering thinking and text together. */
  readonly maxTokens: number;
  /** How hard the model works: `low` … `max`. Empty leaves the API default. */
  readonly effort: string;
}

/**
 * Which credential a request carries.
 *
 * A key and a bearer token are mutually exclusive: the SDK sends a header for
 * each field it is given, and a request carrying both is rejected. Deciding it
 * once, here, is what stops that combination ever being constructed — the
 * alternative is every call site remembering the rule.
 */
export type ResolvedAuth =
  | { readonly kind: 'apiKey'; readonly value: string }
  | { readonly kind: 'authToken'; readonly value: string }
  | { readonly kind: 'none' };

/**
 * Picks the credential to send.
 *
 * The key wins when both are present, matching the SDKs' own precedence —
 * a caller who set both gets the behaviour they would have got anywhere else,
 * rather than a rejected request.
 */
export function resolveAuth(config: ApiEngineConfig): ResolvedAuth {
  if (config.apiKey !== '') {
    return { kind: 'apiKey', value: config.apiKey };
  }
  if (config.authToken !== '') {
    return { kind: 'authToken', value: config.authToken };
  }
  // The SDK still resolves its own sources from the environment. "None here"
  // is not "unauthenticated".
  return { kind: 'none' };
}

export const DEFAULT_API_ENGINE_CONFIG: ApiEngineConfig = {
  baseUrl: '',
  apiKey: '',
  authToken: '',
  model: 'claude-opus-5',
  // Large because thinking is on by default on Opus 5 and shares this ceiling
  // with the response text — a budget sized for the answer alone truncates.
  maxTokens: 32000,
  effort: '',
};

export interface EngineConfig {
  /** Path or name of the CLI binary. */
  readonly executable: string;
  /** Working directory for the child process. */
  readonly cwd: string;
  /** Model alias or full id; empty string means "let the CLI decide". */
  readonly model: string;
  /** Extra directories the CLI may read, passed as `--add-dir`. */
  readonly additionalDirectories: readonly string[];
  /** Milliseconds before an idle run is force-killed. */
  readonly runTimeoutMs: number;
  /** Grace period between SIGTERM and SIGKILL on cancel. */
  readonly killGraceMs: number;
  /** Max buffered engine events per run before the oldest are dropped. */
  readonly eventBufferCapacity: number;
  /** Ignore ambient MCP config and use only what the extension supplies. */
  readonly strictMcpConfig: boolean;
  /** Include hook lifecycle events; useful for the Timeline, noisy otherwise. */
  readonly includeHookEvents: boolean;
  /** Stream assistant text token by token instead of one block per turn. */
  readonly includePartialMessages: boolean;
  /**
   * The user's choice from the mode picker, when they have made one.
   *
   * Applies only to write-capable intents. `plan` and `review` stay read-only
   * whatever the picker says — a user asking a question must never end up
   * granting write access by having left the picker somewhere permissive.
   */
  readonly permissionModeOverride?: CliPermissionMode;
  /**
   * Which credentials the CLI may see.
   *
   * `inherit` matches what running `claude` in a terminal would do. Choose
   * `subscription` when an inherited `ANTHROPIC_API_KEY` is overriding your
   * login and disabling claude.ai connectors.
   */
  readonly authSource: AuthSource;
  readonly modePolicies: Readonly<Record<EngineMode, EngineModePolicy>>;
}

export const DEFAULT_ENGINE_CONFIG: Omit<EngineConfig, 'cwd'> = {
  executable: 'claude',
  model: '',
  additionalDirectories: [],
  runTimeoutMs: 10 * 60 * 1000,
  killGraceMs: 5000,
  eventBufferCapacity: 20_000,
  strictMcpConfig: false,
  includeHookEvents: false,
  includePartialMessages: true,
  authSource: 'inherit',
  modePolicies: DEFAULT_MODE_POLICIES,
};

export function createEngineConfig(
  cwd: string,
  overrides: Partial<EngineConfig> = {},
): EngineConfig {
  return { ...DEFAULT_ENGINE_CONFIG, cwd, ...overrides };
}
