/** `ILogger` backed by a VS Code output channel. */

import {
  BaseLogger,
  type Clock,
  formatLogRecord,
  type IDisposable,
  type ILogger,
  type LogLevel,
  type LogRecord,
} from '@claude-studio/shared';
import * as vscode from 'vscode';

export class OutputChannelLogger extends BaseLogger implements IDisposable {
  readonly #channel: vscode.OutputChannel;
  readonly #clock: Clock;
  /** Only the root logger owns the channel; children borrow it. */
  readonly #ownsChannel: boolean;

  constructor(
    channel: vscode.OutputChannel,
    clock: Clock,
    level: LogLevel,
    scope = '',
    ownsChannel = true,
  ) {
    super(scope, level);
    this.#channel = channel;
    this.#clock = clock;
    this.#ownsChannel = ownsChannel;
  }

  static create(name: string, clock: Clock, level: LogLevel): OutputChannelLogger {
    return new OutputChannelLogger(vscode.window.createOutputChannel(name), clock, level);
  }

  protected override write(record: LogRecord): void {
    this.#channel.appendLine(formatLogRecord(record, new Date(this.#clock.now()).toISOString()));
  }

  protected override createChild(scope: string, level: LogLevel): ILogger {
    return new OutputChannelLogger(this.#channel, this.#clock, level, scope, false);
  }

  show(): void {
    this.#channel.show(true);
  }

  dispose(): void {
    if (this.#ownsChannel) {
      this.#channel.dispose();
    }
  }
}
