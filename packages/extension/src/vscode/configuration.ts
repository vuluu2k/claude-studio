/**
 * Reads VS Code settings into typed core config.
 *
 * The only place in the extension that knows setting keys. Everything else
 * receives a plain `EngineConfig`, which is why `core` stays testable without
 * a VS Code instance.
 */

import {
  DEFAULT_ENGINE_CONFIG,
  isAuthSource,
  type AuthSource,
  type EngineConfig,
} from '@claude-studio/core';
import { LOG_LEVELS, type LogLevel } from '@claude-studio/shared';
import * as vscode from 'vscode';

export const CONFIG_SECTION = 'claudeStudio';

/** Setting keys, relative to {@link CONFIG_SECTION}. Declared once, matched by a test. */
export const ConfigKeys = {
  engineExecutable: 'engine.executable',
  engineModel: 'engine.model',
  engineRunTimeoutMs: 'engine.runTimeoutMs',
  engineAdditionalDirectories: 'engine.additionalDirectories',
  engineStrictMcpConfig: 'engine.strictMcpConfig',
  engineIncludeHookEvents: 'engine.includeHookEvents',
  engineAuthSource: 'engine.authSource',
  tasksConcurrency: 'tasks.concurrency',
  logLevel: 'logLevel',
} as const;

export interface StudioConfiguration {
  readonly engine: EngineConfig;
  readonly tasksConcurrency: number;
  readonly logLevel: LogLevel;
}

/**
 * Resolves the working directory the CLI runs in.
 *
 * Falls back to the active editor's folder in a multi-root workspace so the
 * engine sees the code the user is actually looking at, and finally to the
 * process cwd for the no-folder-open case.
 */
export function resolveWorkspaceCwd(): string {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const activeUri = vscode.window.activeTextEditor?.document.uri;
  if (activeUri) {
    const owning = vscode.workspace.getWorkspaceFolder(activeUri);
    if (owning) {
      return owning.uri.fsPath;
    }
  }
  return folders[0]?.uri.fsPath ?? process.cwd();
}

export function readConfiguration(cwd = resolveWorkspaceCwd()): StudioConfiguration {
  const section = vscode.workspace.getConfiguration(CONFIG_SECTION);

  return {
    engine: {
      ...DEFAULT_ENGINE_CONFIG,
      cwd,
      executable: nonEmpty(
        section.get<string>(ConfigKeys.engineExecutable),
        DEFAULT_ENGINE_CONFIG.executable,
      ),
      model: section.get<string>(ConfigKeys.engineModel) ?? DEFAULT_ENGINE_CONFIG.model,
      runTimeoutMs: positive(
        section.get<number>(ConfigKeys.engineRunTimeoutMs),
        DEFAULT_ENGINE_CONFIG.runTimeoutMs,
      ),
      additionalDirectories:
        section.get<string[]>(ConfigKeys.engineAdditionalDirectories) ??
        DEFAULT_ENGINE_CONFIG.additionalDirectories,
      strictMcpConfig:
        section.get<boolean>(ConfigKeys.engineStrictMcpConfig) ??
        DEFAULT_ENGINE_CONFIG.strictMcpConfig,
      includeHookEvents:
        section.get<boolean>(ConfigKeys.engineIncludeHookEvents) ??
        DEFAULT_ENGINE_CONFIG.includeHookEvents,
      authSource: toAuthSource(section.get<string>(ConfigKeys.engineAuthSource)),
    },
    tasksConcurrency: positive(section.get<number>(ConfigKeys.tasksConcurrency), 1),
    logLevel: toLogLevel(section.get<string>(ConfigKeys.logLevel)),
  };
}

/** True when `event` touches any Claude Studio setting. */
export function affectsStudioConfiguration(event: vscode.ConfigurationChangeEvent): boolean {
  return event.affectsConfiguration(CONFIG_SECTION);
}

function nonEmpty(value: string | undefined, fallback: string): string {
  return value === undefined || value.trim() === '' ? fallback : value.trim();
}

function positive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function toLogLevel(value: string | undefined): LogLevel {
  return LOG_LEVELS.includes(value as LogLevel) ? (value as LogLevel) : 'info';
}

/** An unrecognised value falls back to inheriting, never to hiding credentials. */
function toAuthSource(value: string | undefined): AuthSource {
  return isAuthSource(value) ? value : DEFAULT_ENGINE_CONFIG.authSource;
}
