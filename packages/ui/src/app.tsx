import {
  COMMAND_IDS,
  isTerminalTaskState,
  type NativeCommandName,
  type PromptAttachment,
} from '@claude-studio/shared';
import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useReducer } from 'react';

import { onHostMessage, postToHost, sendReady } from './bridge/vscode-api.js';
import { ChatHeader, type OverflowAction } from './components/chat-header.js';
import { ChatView } from './components/chat-view.js';
import { HistoryPanel } from './components/history-panel.js';
import { helpText } from './state/help-text.js';
import { resumableSessionId } from './state/session.js';
import { initialState, reducer } from './state/store.js';

/**
 * The sidebar.
 *
 * One panel: a chat, a header, and a history overlay. It used to be a tab strip
 * over ten views, six of which rendered a card saying which milestone would
 * build them — a shell advertising itself rather than doing anything. What
 * those tabs promised now lives where the work is: proposed writes are decided
 * in the transcript, and running work is reported above the composer.
 */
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
    [state.tasks],
  );
  const busy = activeTask !== undefined || state.pendingRequestId !== undefined;
  // The run's own start time, not the moment the spinner appeared: a reopened
  // sidebar must not restart the counter on work already in flight.
  const busySince = activeTask?.createdAt ?? Date.now();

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

  /**
   * Empties this chat and starts a fresh session in place.
   *
   * What `/clear` does, and what the `+` button used to do. It is now the
   * quieter of the two: `+` opens a conversation beside this one rather than
   * replacing it.
   */
  const clearChat = useCallback(() => {
    dispatch({ type: 'newChat', timestamp: Date.now() });
    // The host closes the index entry for the outgoing chat. Without telling
    // it, the next run would be filed under the conversation just left.
    postToHost({ type: 'webview/newChat' });
  }, []);

  /** Opens a separate chat as an editor tab, with a session of its own. */
  const newChatPanel = useCallback(() => {
    postToHost({ type: 'webview/executeCommand', commandId: COMMAND_IDS.newChatPanel });
  }, []);

  const toggleHistory = useCallback(() => {
    dispatch({ type: 'setHistoryOpen', open: !state.historyOpen });
    if (!state.historyOpen) {
      // Asked for on every open rather than cached: a chat may have been
      // continued from the terminal since the last look.
      postToHost({ type: 'webview/listChats' });
    }
  }, [state.historyOpen]);

  const openChat = useCallback((sessionId: string) => {
    postToHost({ type: 'webview/openChat', sessionId });
  }, []);

  /**
   * The slash commands Studio answers itself.
   *
   * `permissions` and `model` are absent by design — the composer opens its own
   * pickers for those without a round trip through here.
   */
  const runNativeCommand = useCallback(
    (name: Exclude<NativeCommandName, 'permissions' | 'model'>) => {
      switch (name) {
        case 'clear':
          clearChat();
          return;
        case 'resume':
          if (!state.historyOpen) {
            toggleHistory();
          }
          return;
        case 'help':
          dispatch({
            type: 'localNote',
            text: helpText(state.engine.commands),
            timestamp: Date.now(),
          });
          return;
        case 'memory':
          postToHost({ type: 'webview/executeCommand', commandId: COMMAND_IDS.openMemory });
          return;
      }
    },
    [clearChat, toggleHistory, state.historyOpen, state.engine.commands],
  );

  const searchFiles = useCallback((query: string) => {
    postToHost({ type: 'webview/searchFiles', query });
  }, []);

  const setEngineSetting = useCallback((setting: 'model' | 'permissionMode', value: string) => {
    postToHost({ type: 'webview/setEngineSetting', setting, value });
  }, []);

  const submitPrompt = useCallback(
    (prompt: string, attachments: readonly PromptAttachment[]) => {
      const requestId = crypto.randomUUID();
      dispatch({ type: 'promptSubmitted', requestId, prompt, timestamp: Date.now() });
      // Continue the conversation rather than starting a new one. Without this
      // every message reached a model that had never seen the previous turn.
      // A reopened chat names its session explicitly; a live one is inferred
      // from the runs this chat has produced.
      const resumeSessionId =
        state.resumedSessionId ?? resumableSessionId(state.tasks, state.chatStartedAt);
      postToHost({
        type: 'webview/submitPrompt',
        requestId,
        prompt,
        ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
        ...(attachments.length === 0 ? {} : { attachments }),
      });
    },
    // Depends on tasks: the session to continue changes as runs complete.
    [state.tasks, state.chatStartedAt, state.resumedSessionId],
  );

  const cancelTask = useCallback((taskId: string) => {
    postToHost({ type: 'webview/cancelTask', taskId });
  }, []);

  const cancelActive = useCallback(() => {
    if (activeTask) {
      cancelTask(activeTask.id);
    }
  }, [activeTask, cancelTask]);

  const overflow = useMemo<readonly OverflowAction[]>(
    () => [
      {
        label: 'Clear this chat',
        run: clearChat,
      },
      {
        label: 'Edit workspace memory (CLAUDE.md)',
        run: () => {
          postToHost({ type: 'webview/executeCommand', commandId: COMMAND_IDS.openMemory });
        },
      },
      {
        label: 'Settings',
        run: () => {
          postToHost({ type: 'webview/executeCommand', commandId: COMMAND_IDS.openSettings });
        },
      },
    ],
    [],
  );

  return (
    <div className="app">
      <ChatHeader
        title={state.capabilities?.workspaceName ?? 'Claude Studio'}
        onNewChat={newChatPanel}
        onToggleHistory={toggleHistory}
        historyOpen={state.historyOpen}
        overflow={overflow}
      />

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

      {state.historyOpen ? (
        <HistoryPanel
          chats={state.chats}
          now={Date.now()}
          onOpen={openChat}
          onClose={() => {
            dispatch({ type: 'setHistoryOpen', open: false });
          }}
        />
      ) : (
        <ChatView
          {...(state.permission === undefined ? {} : { permission: state.permission })}
          fileResults={state.fileResults}
          engine={state.engine}
          review={state.review}
          restoreFailed={state.restoreFailed === true}
          {...(state.workspaceRoot === undefined ? {} : { workspaceRoot: state.workspaceRoot })}
          onOpenHistory={toggleHistory}
          onNativeCommand={runNativeCommand}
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
      )}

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
}
