/**
 * Slash commands Claude Studio contributes to its chat participant.
 *
 * These are the Studio verbs. Anything else beginning with `/` is forwarded to
 * the CLI unchanged — spike V2 confirmed the CLI expands its own commands from
 * a stream-json prompt, so there is nothing to reimplement here.
 *
 * The extension manifest is a second copy of this list. `definitions.test.ts`
 * is what stops the two drifting, the same mechanism already used for command
 * ids and titles.
 */

/** The participant id. Must match `contributes.chatParticipants[0].id`. */
export const CHAT_PARTICIPANT_ID = 'claudeStudio.chat';

export interface ChatCommandDefinition {
  readonly name: string;
  readonly description: string;
  /**
   * The engine mode this command runs under.
   *
   * Read-only only. `/edit` arrives in Milestone 4 together with the mechanism
   * that makes applying an edit safe; contributing a write verb now would put
   * it in the user's command picker with nothing behind it.
   */
  readonly mode: 'plan' | 'review';
}

export const CHAT_COMMANDS: readonly ChatCommandDefinition[] = [
  { name: 'plan', description: 'Investigate and propose an ordered plan', mode: 'plan' },
  { name: 'review', description: 'Read and critique the code', mode: 'review' },
  { name: 'explain', description: 'Explain the attached code', mode: 'plan' },
] as const;

/** Resolves `ChatRequest.command`. Undefined means "not one of ours — forward it". */
export function findChatCommand(name: string | undefined): ChatCommandDefinition | undefined {
  return name === undefined ? undefined : CHAT_COMMANDS.find((command) => command.name === name);
}

/**
 * Commands Studio answers itself, because the CLI will not.
 *
 * These are all TUI-only in Claude Code: asked for through `claude -p` they
 * answer "isn't available in this environment" (measured against 2.1.220 in
 * `scripts/probes/v5-builtin-commands.mjs`). Forwarding them would put a
 * guaranteed error in the transcript, so they never reach the CLI — the
 * composer intercepts the name and performs the action here.
 *
 * They are not a reimplementation of the CLI's versions. `/clear` starts a new
 * chat in this panel; it does not reach into a session the CLI is running
 * elsewhere. The overlap is in what the user wants, not in what runs.
 */
export const NATIVE_COMMANDS = [
  'clear',
  'resume',
  'help',
  'permissions',
  'model',
  'memory',
] as const;

export type NativeCommandName = (typeof NATIVE_COMMANDS)[number];

/**
 * What each one does, in the words the composer menu shows.
 *
 * Kept beside the names rather than in the extension so the webview — which
 * must not import the host — can describe a command it is about to run.
 */
export const NATIVE_COMMAND_DESCRIPTIONS: Readonly<Record<NativeCommandName, string>> = {
  clear: 'Start a new chat',
  resume: 'Reopen a past conversation',
  help: 'List every command available here',
  permissions: 'Choose what Claude may do without asking',
  model: 'Choose which model answers',
  memory: "Edit this workspace's CLAUDE.md",
};

export function isNativeCommand(name: string): name is NativeCommandName {
  return (NATIVE_COMMANDS as readonly string[]).includes(name);
}

/**
 * Where a command in the composer menu came from.
 *
 * Protocol vocabulary rather than an extension detail: the webview groups by it,
 * so both sides have to agree on the spelling. Ordered by precedence — when two
 * sources define the same name, the earlier one is what the CLI will run.
 */
export const COMMAND_SOURCES = ['studio', 'project', 'user', 'plugin', 'cli'] as const;
export type CommandSource = (typeof COMMAND_SOURCES)[number];

/** What the user sees in the `/` menu. */
export interface ComposerCommand {
  readonly name: string;
  readonly description: string;
  readonly source: CommandSource;
  /**
   * Arguments the command expects, e.g. `[pr-number] [priority]`.
   *
   * Absent for commands that take none. Claude Code's own command-development
   * guidance calls this field's purpose autocomplete, and this menu is where
   * that lands: without it, a command needing three arguments is drawn exactly
   * like one needing none.
   */
  readonly argumentHint?: string;
}

/** Heading for a group of commands, keyed by source. */
export const COMMAND_SOURCE_LABELS: Readonly<Record<CommandSource, string>> = {
  studio: 'Claude Studio',
  project: 'This workspace',
  user: 'Your commands',
  plugin: 'Plugins',
  cli: 'Claude Code',
};
