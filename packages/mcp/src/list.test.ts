import { describe, expect, it } from 'vitest';

import { parseMcpList } from './list.js';

/** Captured verbatim from `claude mcp list` on CLI 2.1.220. */
const REAL_OUTPUT = `Checking MCP server health…

claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ! Needs authentication
plugin:context7:context7: npx -y @upstash/context7-mcp - ✔ Connected
plugin:figma:figma: https://mcp.figma.com/mcp (HTTP) - ✔ Connected
plugin:github:github: https://api.githubcopilot.com/mcp/ (HTTP) - ✘ Failed to connect — HTTP 400: bad request
`;

describe('parseMcpList', () => {
  it('reads every server from real CLI output', () => {
    expect(parseMcpList(REAL_OUTPUT)).toHaveLength(5);
  });

  it('keeps a name that contains colons intact', () => {
    const servers = parseMcpList(REAL_OUTPUT);

    expect(servers.map((server) => server.name)).toContain('plugin:context7:context7');
  });

  it('keeps a name that contains spaces and dots intact', () => {
    expect(parseMcpList(REAL_OUTPUT)[0]?.name).toBe('claude.ai Google Drive');
  });

  it('does not mistake the scheme colon in a URL for the name separator', () => {
    expect(parseMcpList(REAL_OUTPUT)[0]?.command).toBe('https://drivemcp.googleapis.com/mcp/v1');
  });

  it('classifies the three states the CLI reports', () => {
    const byName = new Map(parseMcpList(REAL_OUTPUT).map((s) => [s.name, s.status]));

    expect(byName.get('claude.ai Google Drive')).toBe('connected');
    expect(byName.get('claude.ai Gmail')).toBe('needs-auth');
    expect(byName.get('plugin:github:github')).toBe('failed');
  });

  it('keeps the failure reason, which is the only useful part of a failure', () => {
    const failed = parseMcpList(REAL_OUTPUT).find((server) => server.status === 'failed');

    expect(failed?.detail).toContain('HTTP 400');
  });

  it('ignores the health-check header and blank lines', () => {
    expect(parseMcpList('Checking MCP server health…\n\n')).toEqual([]);
  });

  it('ignores a line it cannot classify rather than inventing a server', () => {
    expect(parseMcpList('something unexpected\n')).toEqual([]);
  });
});
