/**
 * Composition root — the one place that knows every concrete implementation.
 *
 * Nothing else in the codebase calls a constructor of a service it does not
 * own. Swapping the CLI engine for a Gemini adapter, or the output-channel
 * logger for a test double, is a change to this file alone.
 */

import {
  ApiClaudeEngine,
  CliClaudeEngine,
  CLI_PERMISSION_MODES,
  Commands,
  isCliPermissionMode,
  resolveAuth,
  CommandBus,
  NodeProcessRunner,
  ServiceContainer,
  TaskQueue,
  Tokens,
  type EngineConfig,
} from '@claude-studio/core';
import { ContextEngine } from '@claude-studio/context';
import {
  API_MODEL_OPTIONS,
  CLI_MODEL_OPTIONS,
  type Clock,
  type HostCapabilities,
  type IdGenerator,
  type ILogger,
  PROTOCOL_VERSION,
  createIdGenerator,
  systemClock,
  withConfiguredModel,
  type EngineAvailability,
} from '@claude-studio/shared';
import * as vscode from 'vscode';

import { registerChatParticipant } from './chat/participant.js';
import { ChatHistory } from './chat/chat-history.js';
import { nodeTranscriptFileSystem, claudeProjectsRoot } from './chat/transcript-fs.js';
import { CommandRegistry } from './chat/command-registry.js';
import { searchContext } from './chat/suggestion-source.js';
import { Composer } from './edits/composer.js';
import { PermissionQueue } from './edits/permission-queue.js';
import { registerInlineEdit } from './edits/inline-edit.js';
import { registerInlineReview } from './edits/inline-review.js';
import { TimelineStore } from '@claude-studio/timeline';
import { ActiveFileSource } from './context/sources/active-file-source.js';
import { DiagnosticsSource } from './context/sources/diagnostics-source.js';
import { GitDiffSource } from './context/sources/git-diff-source.js';
import { MemorySource } from './context/sources/memory-source.js';
import { OpenEditorsSource } from './context/sources/open-editors-source.js';
import { SelectionSource } from './context/sources/selection-source.js';
import { VsCodeEditorFacade } from './context/vscode-editor-facade.js';
import { registerCommands } from './commands/register-commands.js';
import { registerWorkspaceCommands } from './commands/workspace-commands.js';
import { EngineTaskExecutor } from './runtime/engine-task-executor.js';
import { createCheckpoint } from './runtime/checkpoint.js';
import { probeEngine } from './runtime/engine-availability.js';
import { registerModeStatusBar } from './runtime/mode-status-bar.js';
import { RunBroadcaster } from './runtime/run-broadcaster.js';
import { PlanGate } from './runtime/plan-gate.js';
import { safeRegister } from './runtime/safe-register.js';
import { recordBroadcastsInTimeline } from './runtime/timeline-recorder.js';
import { OutputChannelLogger } from './vscode/output-channel-logger.js';
import {
  affectsStudioConfiguration,
  CONFIG_SECTION,
  ConfigKeys,
  hasApiSettings,
  readConfiguration,
  type StudioConfiguration,
} from './vscode/configuration.js';
import { type ChatHostDeps } from './views/chat-host.js';
import { ChatOwnership } from './views/chat-ownership.js';
import { ChatPanelManager } from './views/chat-panel-manager.js';
import { SIDEBAR_VIEW_TYPE, SidebarViewProvider } from './views/sidebar-view-provider.js';

export interface StudioRuntime extends vscode.Disposable {
  readonly container: ServiceContainer;
  readonly sidebar: SidebarViewProvider;
  readonly logger: ILogger;
}

export function createRuntime(context: vscode.ExtensionContext): StudioRuntime {
  const container = new ServiceContainer();

  // Configuration is re-read on every access so a settings change takes effect
  // on the next run without reloading the window.
  let configuration: StudioConfiguration = readConfiguration();
  const rootLogger = OutputChannelLogger.create(
    'Claude Studio',
    systemClock,
    configuration.logLevel,
  );

  let engineAvailability: EngineAvailability = {
    available: false,
    executable: configuration.engine.executable,
    problem: 'Checking…',
  };

  container.registerValue<ILogger>(Tokens.logger, rootLogger, { owned: true });
  container.registerValue<Clock>(Tokens.clock, systemClock);
  container.registerValue<IdGenerator>(Tokens.ids, createIdGenerator());
  container.registerSingleton(Tokens.processRunner, () => new NodeProcessRunner());
  container.registerValue<() => EngineConfig>(Tokens.engineConfigProvider, () => ({
    ...configuration.engine,
    permissionModeOverride: modeStatusBar.current(),
  }));

  // Declared before the engine because the engine takes it as a dependency, but
  // publishing through closures that reach `broadcaster` and `sidebar` further
  // down: both exist long before a CLI run can ask anything.
  const permissionQueue = new PermissionQueue({
    ...(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath === undefined
      ? {}
      : { workspaceRoot: vscode.workspace.workspaceFolders[0].uri.fsPath }),
    logger: rootLogger,
    publish: (prompt, runId) => {
      broadcaster.publish({ type: 'host/permissionRequested', prompt, runId });
      // A blocked run is not something to discover later in a collapsed panel.
      void sidebar.reveal();
    },
    withdraw: (requestId) => {
      broadcaster.publish({ type: 'host/permissionResolved', requestId });
    },
  });

  container.registerSingleton(Tokens.claudeEngine, (resolver) => {
    // Chosen once, at activation. Switching backends mid-session would leave
    // runs in flight against an engine nobody could cancel, so the setting
    // takes effect on reload — which is also when the user changed it.
    if (configuration.backend === 'api') {
      rootLogger.info('engine backend: Messages API', {
        model: configuration.api.model,
        baseUrl: configuration.api.baseUrl === '' ? '(default)' : configuration.api.baseUrl,
        hasKey: configuration.api.apiKey !== '',
      });
      return new ApiClaudeEngine({
        ids: resolver.get(Tokens.ids),
        logger: resolver.get(Tokens.logger),
        getConfig: () => configuration.api,
        // No tool executor yet: this backend can answer, not act. Wiring tools
        // means routing each call through the permission queue and `diff`, and
        // shipping a half-gated executor would be worse than shipping none.
      });
    }
    return new CliClaudeEngine({
      processRunner: resolver.get(Tokens.processRunner),
      clock: resolver.get(Tokens.clock),
      ids: resolver.get(Tokens.ids),
      logger: resolver.get(Tokens.logger),
      getConfig: resolver.get(Tokens.engineConfigProvider),
      permissionBroker: (request, runId) => permissionQueue.ask(request, runId),
    });
  });

  container.registerSingleton(
    Tokens.commandBus,
    (resolver) => new CommandBus({ logger: resolver.get(Tokens.logger) }),
  );

  const broadcaster = new RunBroadcaster(systemClock);
  // Drives the `waiting` state that has existed since Milestone 1 unused.
  const planGate = new PlanGate();
  // A modal, not a notification: this is the gate between "Claude proposed" and
  // "Claude may change your files", and a confirmation you can miss is not one.
  planGate.onDidChange((plans) => {
    for (const plan of plans) {
      void (async () => {
        const choice = await vscode.window.showInformationMessage(
          'Claude has a plan. Review it before anything is changed.',
          { modal: true, detail: plan.plan.slice(0, 1500) },
          'Run it',
        );
        if (choice === 'Run it') {
          planGate.confirm(plan.taskId);
        } else {
          planGate.cancel(plan.taskId);
        }
      })();
    }
  });
  // Second consumer of the same stream the webview reads. Bounded, so a long
  // session cannot grow the extension-host heap for as long as the window lives.
  const timeline = new TimelineStore({ clock: systemClock, retention: 5000 });

  container.registerSingleton(
    Tokens.taskQueue,
    (resolver) =>
      new TaskQueue({
        executor: new EngineTaskExecutor({
          engine: resolver.get(Tokens.claudeEngine),
          broadcaster,
          planGate,
          clock: resolver.get(Tokens.clock),
          logger: resolver.get(Tokens.logger),
          review: {
            checkpoint: () =>
              createCheckpoint(resolver.get(Tokens.processRunner), configuration.engine.cwd),
            begin: async (edits, sha) => {
              const revertible = await composer.begin(edits, sha);
              if (!revertible) {
                // Said once, where it matters: the changes are on disk and
                // Reject has nothing to put back. Silence here would let a user
                // press Reject and watch nothing happen.
                sidebar.notify(
                  'warning',
                  'No restore point could be taken, so rejecting a change cannot undo it.',
                );
              }
            },
          },
        }),
        clock: resolver.get(Tokens.clock),
        ids: resolver.get(Tokens.ids),
        logger: resolver.get(Tokens.logger),
        concurrency: configuration.tasksConcurrency,
      }),
  );

  // Registered before the engine config provider reads it: the picker is the
  // source of truth for how much the CLI may do, and Milestone 3 left it inert.
  const modeStatusBar = registerModeStatusBar({
    context,
    processRunner: container.get(Tokens.processRunner),
    cwd: configuration.engine.cwd,
    logger: rootLogger,
  });
  rootLogger.info('Claude Studio registering features', {
    vscode: vscode.version,
    workspace: vscode.workspace.name ?? '(none)',
  });

  const taskQueue = container.get(Tokens.taskQueue);
  const commandBus = container.get(Tokens.commandBus);

  // Constructed here and passed directly, like `sidebar`, rather than behind a
  // container token. A token in `core` would make core depend on context and
  // add an edge the dependency rule does not have; the engine has exactly one
  // producer and one consumer, and they are both in this package.
  const editorFacade = new VsCodeEditorFacade();
  const baseSources = [
    new SelectionSource(editorFacade),
    new ActiveFileSource(editorFacade),
    new DiagnosticsSource(editorFacade),
    new OpenEditorsSource(editorFacade),
    new GitDiffSource(container.get(Tokens.processRunner), configuration.engine.cwd),
    new MemorySource(vscode.workspace.workspaceFolders?.[0]?.uri, rootLogger),
  ];
  const contextEngine = new ContextEngine({
    sources: baseSources,
    clock: systemClock,
    logger: rootLogger,
  });

  // Publishes through the broadcaster so a collapsed sidebar does not lose a
  // review: the webview replays state when it comes back.
  const composer = new Composer({
    processRunner: container.get(Tokens.processRunner),
    cwd: configuration.engine.cwd,
    workspaceRoot: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
    logger: rootLogger,
    fs: {
      // `workspace.fs` rather than `node:fs`: it goes through VS Code, so a
      // file open in an editor sees the rewrite instead of silently diverging
      // from what is on disk.
      read: async (path) => {
        try {
          return new TextDecoder().decode(
            await vscode.workspace.fs.readFile(vscode.Uri.file(path)),
          );
        } catch {
          return undefined;
        }
      },
      write: async (path, content) => {
        await vscode.workspace.fs.writeFile(
          vscode.Uri.file(path),
          new TextEncoder().encode(content),
        );
      },
    },
    publish: (files) => {
      broadcaster.publish({ type: 'host/reviewChanged', files });
    },
  });

  // Declared before the sidebar so `getEngineSettings` can read it, and refreshed
  // after, so the walk publishes into a webview that exists. The closure below
  // is only ever called from `refresh()`, which runs once both are constructed.
  const commandRegistry = new CommandRegistry({
    ...(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath === undefined
      ? {}
      : { workspaceRoot: vscode.workspace.workspaceFolders[0].uri.fsPath }),
    onChanged: () => {
      sidebar.refreshState();
    },
  });

  const chatHistory = new ChatHistory({
    fs: nodeTranscriptFileSystem,
    projectsRoot: claudeProjectsRoot(),
    cwd: configuration.engine.cwd,
    store: {
      get: (key) => context.workspaceState.get(key),
      update: (key, value) => context.workspaceState.update(key, value),
    },
    logger: rootLogger,
  });

  // The index learns session ids from the task queue rather than from the
  // engine: a task already carries the id the CLI reported, and subscribing
  // here keeps the history service out of the run path entirely.
  context.subscriptions.push(
    taskQueue.onDidChange((tasks) => {
      for (const task of tasks) {
        if (task.sessionId !== undefined && task.sessionId !== '') {
          chatHistory.record(task.sessionId, task.title, task.updatedAt);
        }
      }
    }),
  );

  const ownership = new ChatOwnership();

  /**
   * Everything a chat needs, whichever surface it is drawn on.
   *
   * `reveal` is the only part that differs between the sidebar and an editor
   * tab, so it is a parameter: a blocked run has to bring *its own* chat
   * forward, not whichever one happens to be the sidebar's.
   */
  const chatHostDeps = (reveal: () => void | Promise<void>): ChatHostDeps => ({
    taskQueue,
    commandBus,
    broadcaster,
    logger: rootLogger,
    ...(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath === undefined
      ? {}
      : { workspaceRoot: vscode.workspace.workspaceFolders[0].uri.fsPath }),
    reveal,
    decideReview: (decision, path) => {
      void composer.decide(decision, path);
    },
    decidePermission: (requestId, decision, rejectedLines) => {
      permissionQueue.decide(requestId, decision, rejectedLines);
    },
    // The host searches: the webview has neither a filesystem nor a language
    // server, and both are what make the answer worth ranking.
    searchFiles: (query) => searchContext(query),
    setEngineSetting: async (setting, value) => {
      if (setting === 'model') {
        // Which setting depends on which engine is running: `engine.model` is a
        // CLI alias, `api.model` is a full model id, and writing one while the
        // other is in use is a control that changes nothing.
        await vscode.workspace
          .getConfiguration(CONFIG_SECTION)
          .update(
            configuration.backend === 'api' ? ConfigKeys.apiModel : ConfigKeys.engineModel,
            value,
            vscode.ConfigurationTarget.Workspace,
          );
        // Refreshed here rather than left to `onDidChangeConfiguration`: the
        // order of that event against this promise is not ours to rely on, and
        // the caller echoes the snapshot the moment we return.
        configuration = readConfiguration();
        return;
      }
      if (isCliPermissionMode(value)) {
        // Awaited, not fired and forgotten: a mode needing a restore point runs
        // git and can be refused, and the caller echoes the snapshot as soon as
        // we return. Returning early would show the composer a mode that was
        // never taken.
        await modeStatusBar.set(value);
      }
    },
    openAtLine: async (path, line, focus) => {
      // The path in a prompt is workspace-relative where it could be made so,
      // which is what the heading shows — resolved back against the folder
      // rather than guessed at.
      const folder = vscode.workspace.workspaceFolders?.[0];
      const uri =
        folder === undefined || path.startsWith('/')
          ? vscode.Uri.file(path)
          : vscode.Uri.joinPath(folder.uri, path);
      try {
        const document = await vscode.workspace.openTextDocument(uri);
        const at = new vscode.Position(Math.max(0, Math.min(line, document.lineCount - 1)), 0);
        const editor = await vscode.window.showTextDocument(document, {
          selection: new vscode.Range(at, at),
          // Beside, not on top: the point is to read the change next to the
          // question about it.
          viewColumn: vscode.ViewColumn.Active,
          preserveFocus: focus !== true,
        });
        // `selection` alone scrolls the line barely into view, which puts a
        // change at the very bottom of the viewport with none of the code it
        // replaced visible above it. Centring is what makes the jump land
        // somewhere you can read rather than somewhere you have to scroll.
        editor.revealRange(
          new vscode.Range(at, at),
          vscode.TextEditorRevealType.InCenterIfOutsideViewport,
        );
      } catch (error) {
        rootLogger.info('could not open a reviewed file', {
          path,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    },
    listChats: () => chatHistory.list(),
    readChat: (sessionId) => chatHistory.read(sessionId),
    startNewChat: () => {
      chatHistory.startNewChat();
    },
    getEngineSettings: () => {
      const api = configuration.backend === 'api';
      const model = api ? configuration.api.model : configuration.engine.model;
      return {
        model,
        // Widened by whatever is configured, so a gateway's own model name shows
        // as itself instead of the picker reading as some model nobody chose.
        models: withConfiguredModel(api ? API_MODEL_OPTIONS : CLI_MODEL_OPTIONS, model),
        permissionMode: modeStatusBar.current(),
        // The Messages API backend has no permission modes: it is sent no tools
        // at all, so there is nothing for a mode to permit. An empty list is the
        // composer's signal to hide the picker rather than show a dead control.
        permissionModes: api ? [] : [...CLI_PERMISSION_MODES],
        commands: commandRegistry.commands,
      };
    },
    getCapabilities: (): HostCapabilities => ({
      protocolVersion: PROTOCOL_VERSION,
      extensionVersion: readExtensionVersion(context),
      engine: engineAvailability,
      ...(vscode.workspace.name === undefined ? {} : { workspaceName: vscode.workspace.name }),
    }),
  });

  // Annotated because `reveal` closes over `sidebar` itself: the call is lazy,
  // but without the type TypeScript cannot infer a binding used in its own
  // initializer.
  const sidebar: SidebarViewProvider = new SidebarViewProvider({
    ...chatHostDeps(() => sidebar.reveal()),
    extensionUri: context.extensionUri,
    ownership,
  });

  const chatPanels = new ChatPanelManager({
    extensionUri: context.extensionUri,
    ownership,
    logger: rootLogger,
    createHostDeps: (reveal) => chatHostDeps(reveal),
  });

  // Not awaited: activation must not wait on a filesystem walk. The composer
  // works from the built-in list until this lands.
  void commandRegistry.refresh();

  context.subscriptions.push(
    broadcaster,
    planGate,
    sidebar,
    chatPanels,
    commandRegistry,
    permissionQueue,
    vscode.window.registerWebviewViewProvider(SIDEBAR_VIEW_TYPE, sidebar, {
      // Keep chat scroll position and streaming state when the sidebar is hidden.
      webviewOptions: { retainContextWhenHidden: true },
    }),
    registerCommands({ commandBus, taskQueue, sidebar, contextEngine, logger: rootLogger }),
    commandBus.register(Commands.newChatPanel, () => {
      chatPanels.open();
    }),
    registerInlineReview({
      composer,
      logger: rootLogger,
      workspaceRoot: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
      extensionUri: context.extensionUri,
    }),
    safeRegister('chat participant', rootLogger, () =>
      registerChatParticipant({
        engine: container.get(Tokens.claudeEngine),
        baseSources,
        clock: systemClock,
        logger: rootLogger,
      }),
    ),
    modeStatusBar,
    timeline,
    recordBroadcastsInTimeline(broadcaster, timeline),
    registerWorkspaceCommands({
      processRunner: container.get(Tokens.processRunner),
      clock: systemClock,
      engine: container.get(Tokens.claudeEngine),
      timeline,
      cwd: configuration.engine.cwd,
      executable: configuration.engine.executable,
      logger: rootLogger,
    }),
    safeRegister('inline edit', rootLogger, () =>
      registerInlineEdit({
        engine: container.get(Tokens.claudeEngine),
        logger: rootLogger,
      }),
    ),

    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!affectsStudioConfiguration(event)) {
        return;
      }
      configuration = readConfiguration();
      rootLogger.setLevel(configuration.logLevel);
      // The model picker mirrors configuration, so a change made in the
      // Settings editor has to reach it too — otherwise the pill keeps
      // advertising a model the next run will not use.
      sidebar.refreshState();
      rootLogger.info('configuration reloaded');
    }),
    container,
  );

  if (configuration.backend === 'api') {
    // The CLI is not in the request path, so probing it would report on
    // something that is not running the work — and, worse, would disable the
    // composer on a machine that has no CLI but a perfectly good API key.
    // What "available" means here is instead: do we have somewhere to send a
    // request, and something to authenticate it with.
    const auth = resolveAuth(configuration.api);
    const endpoint =
      configuration.api.baseUrl === '' ? 'api.anthropic.com' : configuration.api.baseUrl;
    engineAvailability = {
      // `none` is not a hard failure: the SDK resolves its own credential
      // sources, so a request may still authenticate. It is reported as a
      // problem because it is the likeliest reason one will not.
      available: true,
      executable: endpoint,
      version: `${configuration.api.model} via ${endpoint}`,
      ...(auth.kind === 'none'
        ? { problem: 'No API key or auth token configured; the SDK will look for its own.' }
        : {}),
    };
    if (auth.kind === 'none') {
      sidebar.notify(
        'warning',
        'No Anthropic credential is configured. Set ANTHROPIC_API_KEY, or claudeStudio.api.key in Settings.',
      );
    }
  } else {
    // Configuring a base URL and a key, then watching the CLI run anyway, is a
    // dead end with nothing on screen to explain it: the settings are read, they
    // are simply read by an engine that is not running. Say so where it happens.
    if (hasApiSettings()) {
      sidebar.notify(
        'warning',
        'Claude Studio API settings are filled in, but the engine backend is still "cli", so they are unused. Set claudeStudio.engine.backend to "api" and reload the window.',
      );
    }
    // Probing spawns a process, so it must not block activation.
    void probeEngine({
      processRunner: container.get(Tokens.processRunner),
      executable: configuration.engine.executable,
      cwd: configuration.engine.cwd,
      logger: rootLogger,
    }).then((availability) => {
      engineAvailability = availability;
      // The webview may already have its initial state; push the probe result.
      sidebar.refreshState();
      if (!availability.available) {
        sidebar.notify(
          'error',
          `Claude Code CLI not usable ('${availability.executable}'): ${availability.problem ?? 'unknown problem'}`,
        );
      }
    });
  }

  return {
    container,
    sidebar,
    logger: rootLogger,
    dispose: () => {
      container.dispose();
    },
  };
}

function readExtensionVersion(context: vscode.ExtensionContext): string {
  // `packageJSON` is typed as `any` by @types/vscode; narrow it before reading.
  const manifest: unknown = context.extension.packageJSON;
  if (typeof manifest !== 'object' || manifest === null) {
    return '0.0.0';
  }
  const version: unknown = (manifest as { version?: unknown }).version;
  return typeof version === 'string' ? version : '0.0.0';
}
