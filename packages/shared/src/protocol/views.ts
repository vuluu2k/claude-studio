/** The sidebar's view set. Single source of truth for extension and webview. */

export const SIDEBAR_VIEWS = [
  'chat',
  'tasks',
  'timeline',
  'review',
  'workspace',
  'memory',
  'git',
  'terminal',
  'mcp',
  'settings',
] as const;

export type SidebarViewId = (typeof SIDEBAR_VIEWS)[number];

export interface SidebarViewDescriptor {
  readonly id: SidebarViewId;
  readonly title: string;
  /** Milestone that makes this view functional; earlier ones render a roadmap card. */
  readonly availableFrom: 1 | 2 | 3 | 4 | 5;
  /** One line explaining what the view will do, shown while it is not yet built. */
  readonly summary: string;
}

export const SIDEBAR_VIEW_DESCRIPTORS: readonly SidebarViewDescriptor[] = [
  {
    id: 'chat',
    title: 'Chat',
    availableFrom: 1,
    summary: 'Talk to Claude Code with the active editor as context.',
  },
  {
    id: 'tasks',
    title: 'Tasks',
    availableFrom: 1,
    summary: 'Queue, cancel, retry and resume agent tasks.',
  },
  {
    id: 'timeline',
    title: 'Timeline',
    availableFrom: 2,
    summary: 'Every step the agent takes, streamed in real time.',
  },
  {
    id: 'review',
    title: 'Review',
    availableFrom: 3,
    summary: 'Inspect proposed changes and accept or reject them per hunk.',
  },
  {
    id: 'workspace',
    title: 'Workspace',
    availableFrom: 2,
    summary: 'What the Context Engine collected and how it ranked it.',
  },
  {
    id: 'memory',
    title: 'Memory',
    availableFrom: 4,
    summary: 'Per-workspace conventions sent with every request.',
  },
  {
    id: 'git',
    title: 'Git',
    availableFrom: 4,
    summary: 'Branch, modified files and AI commit messages you confirm first.',
  },
  {
    id: 'terminal',
    title: 'Terminal',
    availableFrom: 4,
    summary: 'Streaming command output with elapsed time and cancel.',
  },
  {
    id: 'mcp',
    title: 'MCP',
    availableFrom: 4,
    summary: 'Connected MCP providers and their status.',
  },
  {
    id: 'settings',
    title: 'Settings',
    availableFrom: 1,
    summary: 'Engine executable, model, timeouts and concurrency.',
  },
];

export function isSidebarViewId(value: unknown): value is SidebarViewId {
  return typeof value === 'string' && (SIDEBAR_VIEWS as readonly string[]).includes(value);
}
