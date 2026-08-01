import { COMMAND_IDS, isTerminalTaskState, type SidebarViewId } from '@claude-studio/shared';
import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useReducer } from 'react';

import { onHostMessage, postToHost, sendReady } from './bridge/vscode-api.js';
import { ChatView } from './components/chat-view.js';
import { ReviewView } from './components/review-view.js';
import { preferredView } from './state/disclosure.js';
import { resumableSessionId } from './state/session.js';
import { RoadmapView } from './components/roadmap-view.js';
import { SettingsView } from './components/settings-view.js';
import { TasksView } from './components/tasks-view.js';
import { ViewSwitcher } from './components/view-switcher.js';
import { initialState, reducer } from './state/store.js';

export function App(): JSX.Element {
  const [state, dispatch] = useReducer(reducer, initialState);

  useEffect(() => {
    const unsubscribe = onHostMessage((message) => {
      dispatch({ type: 'host', message });
    });
    sendReady();
    return unsubscribe;
  }, []);

  const activeTask = useMemo(
    () => state.tasks.find((task) => !isTerminalTaskState(task.state)),
    [state.tasks, state.chatStartedAt],
  );
  const busy = activeTask !== undefined || state.pendingRequestId !== undefined;
  // The run's own start time, not the moment the spinner appeared: a reopened
  // sidebar must not restart the counter on work already in flight.
  const busySince = activeTask?.createdAt ?? Date.now();

  const selectView = useCallback((view: SidebarViewId) => {
    dispatch({ type: 'selectView', view });
    postToHost({ type: 'webview/selectView', view });
  }, []);

  // Stable identities. The composer's search effect depends on this callback,
  // and a fresh arrow every render made it fire on every render rather than
  // when the query actually changed.
  const rewind = useCallback((entryId: string, prompt: string) => {
    const timestamp = Date.now();
    dispatch({ type: 'rewindTo', entryId, prompt, timestamp });
    const requestId = crypto.randomUUID();
    dispatch({ type: 'promptSubmitted', requestId, prompt, timestamp });
    // Deliberately no resumeSessionId. Rewinding means the later turns did
    // not happen; resuming a session that still remembers them would put the
    // model and the transcript in disagreement.
    postToHost({ type: 'webview/submitPrompt', requestId, prompt });
  }, []);

  const newChat = useCallback(() => {
    dispatch({ type: 'newChat', timestamp: Date.now() });
  }, []);

  const searchFiles = useCallback((query: string) => {
    postToHost({ type: 'webview/searchFiles', query });
  }, []);

  const setEngineSetting = useCallback((setting: 'model' | 'permissionMode', value: string) => {
    postToHost({ type: 'webview/setEngineSetting', setting, value });
  }, []);

  const submitPrompt = useCallback(
    (prompt: string) => {
      const requestId = crypto.randomUUID();
      dispatch({ type: 'promptSubmitted', requestId, prompt, timestamp: Date.now() });
      // Continue the conversation rather than starting a new one. Without this
      // every message reached a model that had never seen the previous turn.
      const resumeSessionId = resumableSessionId(state.tasks, state.chatStartedAt);
      postToHost({
        type: 'webview/submitPrompt',
        requestId,
        prompt,
        ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
      });
    },
    // Depends on tasks: the session to continue changes as runs complete.
    [state.tasks, state.chatStartedAt],
  );

  const cancelTask = useCallback((taskId: string) => {
    postToHost({ type: 'webview/cancelTask', taskId });
  }, []);

  const retryTask = useCallback((taskId: string) => {
    postToHost({ type: 'webview/retryTask', taskId });
  }, []);

  const cancelActive = useCallback(() => {
    if (activeTask) {
      cancelTask(activeTask.id);
    }
  }, [activeTask, cancelTask]);

  return (
    <div className="app">
      <ViewSwitcher active={state.activeView} onSelect={selectView} />

      {state.notice === undefined ? null : (
        <div className={`notice notice--${state.notice.severity}`} role="status">
          <span className="notice__message">{state.notice.message}</span>
          <button
            type="button"
            className="notice__dismiss"
            aria-label="Dismiss"
            onClick={() => {
              dispatch({ type: 'dismissNotice' });
            }}
          >
            ×
          </button>
        </div>
      )}

      {renderView()}

      <div className="status">
        <span
          className={`status__dot${state.capabilities?.engine.available === true ? '' : ' status__dot--offline'}`}
          aria-hidden="true"
        />
        <span>
          {state.capabilities === undefined
            ? 'Connecting…'
            : state.capabilities.engine.available
              ? `Claude Code ${state.capabilities.engine.version ?? ''}`.trim()
              : 'Claude Code CLI unavailable'}
        </span>
        {busy ? <span>· working</span> : null}
      </div>
    </div>
  );

  function renderView(): JSX.Element {
    // Progressive disclosure: until the user picks a view, open on whatever
    // most needs an answer. `userSelectedView` is what stops it choosing again.
    switch (
      preferredView({
        reviewPending: state.review.filter((file) => file.decision === 'pending').length,
        tasks: state.tasks,
        ...(state.userSelectedView === undefined ? {} : { userSelected: state.userSelectedView }),
      })
    ) {
      case 'chat':
        return (
          <ChatView
            {...(state.permission === undefined ? {} : { permission: state.permission })}
            fileResults={state.fileResults}
            engine={state.engine}
            onNewChat={newChat}
            busySince={busySince}
            onRewind={rewind}
            onSearchFiles={searchFiles}
            onEngineSetting={setEngineSetting}
            entries={state.entries}
            busy={busy}
            engineAvailable={state.capabilities?.engine.available ?? false}
            onSubmit={submitPrompt}
            onCancel={cancelActive}
          />
        );
      case 'tasks':
        return <TasksView tasks={state.tasks} onCancel={cancelTask} onRetry={retryTask} />;
      case 'review':
        return <ReviewView files={state.review} />;

      case 'settings':
        return (
          <SettingsView
            capabilities={state.capabilities}
            onOpenSettings={() => {
              postToHost({ type: 'webview/executeCommand', commandId: COMMAND_IDS.openSettings });
            }}
          />
        );
      default:
        return <RoadmapView view={state.activeView} />;
    }
  }
}
