import { isTerminalTaskState, type TaskSnapshot } from '@claude-studio/shared';
import type { JSX } from 'react';

interface TasksViewProps {
  readonly tasks: readonly TaskSnapshot[];
  readonly onCancel: (taskId: string) => void;
  readonly onRetry: (taskId: string) => void;
}

export function TasksView({ tasks, onCancel, onRetry }: TasksViewProps): JSX.Element {
  if (tasks.length === 0) {
    return <p className="empty">No tasks yet. Anything you ask becomes a task you can track.</p>;
  }

  return (
    <div className="scroll">
      {tasks.map((task) => {
        const terminal = isTerminalTaskState(task.state);
        return (
          <article className="task" key={task.id}>
            <header className="task__header">
              <span className="task__title">{task.title}</span>
              <span className={`task__state task__state--${task.state}`}>{task.state}</span>
            </header>
            <div className="muted">
              {task.kind}
              {task.attempt > 1 ? ` · attempt ${String(task.attempt)}` : ''}
              {task.startedAt !== undefined && task.finishedAt !== undefined
                ? ` · ${formatDuration(task.finishedAt - task.startedAt)}`
                : ''}
            </div>
            {task.errorMessage === undefined ? null : (
              <div className="entry--error">{task.errorMessage}</div>
            )}
            <div className="task__actions">
              {terminal ? (
                <button
                  type="button"
                  className="button button--ghost"
                  disabled={task.state === 'completed'}
                  title={
                    task.state === 'completed'
                      ? 'Completed tasks cannot be retried — start a new one'
                      : 'Run this task again'
                  }
                  onClick={() => {
                    onRetry(task.id);
                  }}
                >
                  Retry
                </button>
              ) : (
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => {
                    onCancel(task.id);
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${String(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}
