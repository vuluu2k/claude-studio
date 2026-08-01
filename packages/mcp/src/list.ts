/**
 * `claude mcp list` parsing.
 *
 * Claude Studio does not run MCP servers. The CLI does — `ARCHITECTURE.md` calls
 * that inheritance the reason this project exists — so this package only
 * *reports* what the CLI already has. There is no provider to implement and no
 * second configuration to keep in sync.
 *
 * The format was captured from CLI 2.1.220 rather than assumed:
 *
 *   plugin:context7:context7: npx -y @upstash/context7-mcp - ✔ Connected
 *   claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ! Needs authentication
 *   plugin:github:github: https://api.../mcp/ (HTTP) - ✘ Failed to connect — HTTP 400: bad request
 */

export type McpStatus = 'connected' | 'needs-auth' | 'failed';

export interface McpServer {
  readonly name: string;
  /** Command line or URL, as the CLI reported it. */
  readonly command: string;
  readonly status: McpStatus;
  /** Present for failures: the reason, which is the only useful part. */
  readonly detail?: string;
}

const STATUS_MARKERS: readonly { readonly marker: string; readonly status: McpStatus }[] = [
  { marker: ' - ✔ ', status: 'connected' },
  { marker: ' - ! ', status: 'needs-auth' },
  { marker: ' - ✘ ', status: 'failed' },
];

export function parseMcpList(output: string): McpServer[] {
  const servers: McpServer[] = [];

  for (const line of output.split('\n')) {
    const match = STATUS_MARKERS.map((entry) => ({
      ...entry,
      at: line.indexOf(entry.marker),
    })).find((entry) => entry.at !== -1);
    if (match === undefined) {
      continue;
    }

    const head = line.slice(0, match.at);
    const tail = line.slice(match.at + match.marker.length);

    // Names contain colons (`plugin:figma:figma`) but never a colon followed by
    // a space; URLs contain `://`. So the first `: ` is the real separator.
    const separator = head.indexOf(': ');
    if (separator === -1) {
      continue;
    }

    const status = match.status;
    servers.push({
      name: head.slice(0, separator),
      command: head.slice(separator + 2),
      status,
      ...(status === 'failed' ? { detail: tail.trim() } : {}),
    });
  }

  return servers;
}
