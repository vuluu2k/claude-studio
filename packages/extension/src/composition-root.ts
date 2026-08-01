/**
 * Composition root — the one place that knows every concrete implementation.
 *
 * Nothing else in the codebase calls a constructor of a service it does not
 * own. Swapping the CLI engine for a Gemini adapter, or the output-channel
 * logger for a test double, is a change to this file alone.
 */

import {
  CliClaudeEngine,
  CLI_PERMISSION_MODES,
  isCliPermissionMode,
  CommandBus,
  NodeProcessRunner,
  ServiceContainer,
  TaskQueue,
  Tokens,
  type EngineConfig,
} from '@claude-studio/core';
import { ContextEngine } from '@claude-studio/context';
import {
  type Clock,
  type HostCapabilities,
  type IdGenerator,
  type ILogger,
  PROTOCOL_VERSION,
  createIdGenerator,
  systemClock,
  type EngineAvailability,
} from '@claude-studio/shared';
import * as vscode from 'vscode';

/**
 * Model aliases offered in the composer.
 *
 * The empty string means "let the CLI decide", which is the honest default: the
 * CLI knows which model it is currently on better than a hardcoded list does.
 */
const MODEL_CHOICES: readonly string[] = ['', 'opus', 'sonnet', 'haiku'];

import { registerChatParticipant } from './chat/participant.js';
import { CommandRegistry } from './chat/command-registry.js';
import { Composer } from './edits/composer.js';
import { PermissionQueue } from './edits/permission-queue.js';
import { registerInlineEdit } from './edits/inline-edit.js';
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
  readConfiguration,
  type StudioConfiguration,
} from './vscode/configuration.js';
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
    publish: (prompt) => {
      broadcaster.publish({ type: 'host/permissionRequested', prompt });
      // A blocked run is not something to discover later in a collapsed panel.
      void sidebar.show('chat');
    },
    withdraw: (requestId) => {
      broadcaster.publish({ type: 'host/permissionResolved', requestId });
    },
  });

  container.registerSingleton(
    Tokens.claudeEngine,
    (resolver) =>
      new CliClaudeEngine({
        processRunner: resolver.get(Tokens.processRunner),
        clock: resolver.get(Tokens.clock),
        ids: resolver.get(Tokens.ids),
        logger: resolver.get(Tokens.logger),
        getConfig: resolver.get(Tokens.engineConfigProvider),
        permissionBroker: (request) => permissionQueue.ask(request),
      }),
  );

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

  const sidebar = new SidebarViewProvider({
    extensionUri: context.extensionUri,
    taskQueue,
    commandBus,
    broadcaster,
    logger: rootLogger,
    decideReview: (decision, path) => {
      void composer.decide(decision, path);
    },
    decidePermission: (requestId, decision) => {
      permissionQueue.decide(requestId, decision);
    },
    searchFiles: async (query) => {
      // The host searches; the webview has no filesystem of its own. Excluding
      // node_modules matters more than it looks — without it the first twelve
      // results for almost any query are dependencies.
      const pattern = query === '' ? '**/*' : `**/*${query}*`;
      const found = await vscode.workspace.findFiles(pattern, '**/node_modules/**', 50);
      return found.map((uri) => vscode.workspace.asRelativePath(uri, false)).sort();
    },
    setEngineSetting: (setting, value) => {
      if (setting === 'model') {
        void vscode.workspace
          .getConfiguration(CONFIG_SECTION)
          .update('engine.model', value, vscode.ConfigurationTarget.Workspace);
        return;
      }
      if (isCliPermissionMode(value)) {
        modeStatusBar.set(value);
      }
    },
    getEngineSettings: () => ({
      model: configuration.engine.model,
      models: MODEL_CHOICES,
      permissionMode: modeStatusBar.current(),
      permissionModes: [...CLI_PERMISSION_MODES],
      commands: commandRegistry.commands,
    }),
    getCapabilities: (): HostCapabilities => ({
      protocolVersion: PROTOCOL_VERSION,
      extensionVersion: readExtensionVersion(context),
      engine: engineAvailability,
      ...(vscode.workspace.name === undefined ? {} : { workspaceName: vscode.workspace.name }),
    }),
  });

  // Not awaited: activation must not wait on a filesystem walk. The composer
  // works from the built-in list until this lands.
  void commandRegistry.refresh();

  context.subscriptions.push(
    broadcaster,
    planGate,
    sidebar,
    commandRegistry,
    permissionQueue,
    vscode.window.registerWebviewViewProvider(SIDEBAR_VIEW_TYPE, sidebar, {
      // Keep chat scroll position and streaming state when the sidebar is hidden.
      webviewOptions: { retainContextWhenHidden: true },
    }),
    registerCommands({ commandBus, taskQueue, sidebar, contextEngine, logger: rootLogger }),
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
      rootLogger.info('configuration reloaded');
    }),
    container,
  );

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
