/**
 * Service identifiers.
 *
 * Declared in `core` so every package refers to the same key, while the
 * concrete implementation is chosen by the composition root in
 * `packages/extension`.
 */

import { type Clock, type IdGenerator, type ILogger } from '@claude-studio/shared';

import { type CommandBus } from '../commands/command-bus.js';
import { type ClaudeEngine } from '../engine/claude-engine.js';
import { type EngineConfig } from '../engine/engine-config.js';
import { type IProcessRunner } from '../engine/process-runner.js';
import { type TaskQueue } from '../tasks/task-queue.js';
import { createServiceId } from './container.js';

export const Tokens = {
  logger: createServiceId<ILogger>('ILogger'),
  clock: createServiceId<Clock>('Clock'),
  ids: createServiceId<IdGenerator>('IdGenerator'),
  processRunner: createServiceId<IProcessRunner>('IProcessRunner'),
  /** Resolved per call so a settings change lands on the next run. */
  engineConfigProvider: createServiceId<() => EngineConfig>('EngineConfigProvider'),
  claudeEngine: createServiceId<ClaudeEngine>('ClaudeEngine'),
  commandBus: createServiceId<CommandBus>('CommandBus'),
  taskQueue: createServiceId<TaskQueue>('TaskQueue'),
} as const;
