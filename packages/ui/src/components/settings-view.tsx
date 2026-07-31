import type { HostCapabilities } from '@claude-studio/shared';
import type { JSX } from 'react';

interface SettingsViewProps {
  readonly capabilities: HostCapabilities | undefined;
  readonly onOpenSettings: () => void;
}

export function SettingsView({ capabilities, onOpenSettings }: SettingsViewProps): JSX.Element {
  const engine = capabilities?.engine;

  return (
    <div className="scroll">
      <article className="task">
        <header className="task__header">
          <span className="task__title">Claude Code CLI</span>
          <span
            className={`task__state task__state--${engine?.available === true ? 'completed' : 'failed'}`}
          >
            {engine?.available === true ? 'ready' : 'unavailable'}
          </span>
        </header>
        <div className="muted">{engine?.executable ?? 'unknown'}</div>
        {engine?.version === undefined ? null : <div className="muted">{engine.version}</div>}
        {engine?.problem === undefined ? null : (
          <div className="entry--error">{engine.problem}</div>
        )}
        <div className="task__actions">
          <button type="button" className="button button--ghost" onClick={onOpenSettings}>
            Open extension settings
          </button>
        </div>
      </article>

      <article className="task">
        <header className="task__header">
          <span className="task__title">Extension</span>
        </header>
        <div className="muted">version {capabilities?.extensionVersion ?? '—'}</div>
        <div className="muted">protocol v{String(capabilities?.protocolVersion ?? '—')}</div>
        {capabilities?.workspaceName === undefined ? null : (
          <div className="muted">workspace {capabilities.workspaceName}</div>
        )}
      </article>
    </div>
  );
}
