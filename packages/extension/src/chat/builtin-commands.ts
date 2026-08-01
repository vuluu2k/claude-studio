/**
 * Built-in CLI commands that actually work through `claude -p`.
 *
 * Measured against CLI 2.1.220, not remembered: most of the commands a Claude
 * Code user knows from the terminal are TUI-only and answer "/x isn't available
 * in this environment" when the print path is asked for them. `/help`,
 * `/resume`, `/permissions`, `/memory`, `/export` and about twenty others are
 * all in that category. Listing them would fill the composer with entries that
 * return an error the moment they are picked.
 *
 * Two more were excluded despite not being refused outright: `/todos` and
 * `/pr-comments` answer "Unknown command", and `/agents` answers that the
 * wizard has been removed. Available is not the same as useful.
 *
 * Anything absent here is still typeable — the prompt is forwarded to the CLI
 * verbatim, so a command this list has not caught up with still runs. The list
 * governs what is advertised, not what is allowed.
 *
 * Re-run `scripts/probes/v5-builtin-commands.mjs` after a CLI upgrade.
 */

import { type BuiltinCommand } from './command-catalogue.js';

export const VERIFIED_BUILTIN_COMMANDS: readonly BuiltinCommand[] = [
  { name: 'context', description: 'Show context window usage' },
  { name: 'cost', description: 'Show what this session has cost' },
  { name: 'usage', description: 'Show subscription usage and limits' },
  { name: 'model', description: 'Show or set the model the CLI uses' },
  { name: 'mcp', description: 'Show MCP server status' },
  { name: 'config', description: 'Show or set CLI configuration' },
  { name: 'compact', description: 'Summarise the conversation to free context' },
  // Writes CLAUDE.md, so the description says so: under the default `manual`
  // mode the write is refused and comes back as a diff to accept, but the user
  // should know what they are asking for before that point.
  { name: 'init', description: 'Analyse the repo and write CLAUDE.md' },
] as const;
