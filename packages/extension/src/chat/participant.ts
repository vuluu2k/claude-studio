/**
 * The Claude Studio chat participant.
 *
 * VS Code owns the surface — the `@` picker, the file-attach control, the
 * slash-command autocomplete — and hands us a `ChatRequest`. This module is the
 * adapter between that and `ClaudeEngine`: it narrows references, collects
 * ranked context, runs the engine, and streams text back.
 *
 * Everything it can delegate, it delegates. `reference-mapper` and
 * `reference-source` hold the logic worth unit-testing; what stays here needs a
 * running VS Code and is deliberately thin.
 */

import { ContextEngine, type IContextSource } from '@claude-studio/context';
import { type ClaudeEngine } from '@claude-studio/core';
import {
  CHAT_PARTICIPANT_ID,
  DisposableStore,
  findChatCommand,
  type Clock,
  type ILogger,
} from '@claude-studio/shared';
import * as vscode from 'vscode';

import { type NarrowedReference } from './reference-mapper.js';
import { ReferenceSource } from './reference-source.js';

export interface ChatParticipantDeps {
  readonly engine: ClaudeEngine;
  /** The workspace sources. The per-turn reference source is added on top. */
  readonly baseSources: readonly IContextSource[];
  readonly clock: Clock;
  readonly logger: ILogger;
}

/**
 * Turns a `ChatPromptReference` into something testable.
 *
 * `value` is typed `unknown` because it may be a Uri, a Location, a string, or
 * another extension's object. This is the only place that inspects it.
 */
async function narrow(reference: vscode.ChatPromptReference): Promise<NarrowedReference> {
  const value: unknown = reference.value;

  if (value instanceof vscode.Uri) {
    const document = await vscode.workspace.openTextDocument(value);
    return {
      kind: 'file',
      id: reference.id,
      path: vscode.workspace.asRelativePath(value, false),
      text: document.getText(),
    };
  }

  if (value instanceof vscode.Location) {
    const document = await vscode.workspace.openTextDocument(value.uri);
    return {
      kind: 'range',
      id: reference.id,
      path: vscode.workspace.asRelativePath(value.uri, false),
      startLine: value.range.start.line,
      endLine: value.range.end.line,
      text: document.getText(value.range),
    };
  }

  return { kind: 'unsupported', id: reference.id, description: typeof value };
}

/**
 * Milestone 3 is read-only, so only `plan` and `review` are reachable. An
 * unrecognised command is not an error: spike V2 proved the CLI expands its own
 * slash commands, so anything we do not own is forwarded verbatim as prompt
 * text and `plan` is the safe mode to run it under.
 */
function resolveMode(command: string | undefined): 'plan' | 'review' {
  return findChatCommand(command)?.mode ?? 'plan';
}

function buildPrompt(request: vscode.ChatRequest): string {
  const studioCommand = findChatCommand(request.command);
  if (studioCommand !== undefined || request.command === undefined) {
    return request.prompt;
  }
  // Not ours. Hand the CLI back its own command, intact.
  return `/${request.command} ${request.prompt}`.trim();
}

export function registerChatParticipant(deps: ChatParticipantDeps): vscode.Disposable {
  const logger = deps.logger.child('chat');
  /**
   * The CLI session this conversation is continuing.
   *
   * Without it every turn reached a model that had never seen the previous
   * one, so a follow-up like "what about the other one?" had nothing to refer
   * to. VS Code gives no conversation id, but an empty history is an
   * unambiguous signal that this is a new conversation.
   */
  let sessionId: string | undefined;

  const participant = vscode.chat.createChatParticipant(
    CHAT_PARTICIPANT_ID,
    async (request, chatContext, stream, token) => {
      if (chatContext.history.length === 0) {
        sessionId = undefined;
      }
      // One store per turn. A run outlives nothing here: when the turn ends,
      // every subscription and the run itself go with it.
      const store = new DisposableStore();

      try {
        const references = await Promise.all(request.references.map((item) => narrow(item)));

        const contextEngine = new ContextEngine({
          sources: [...deps.baseSources, new ReferenceSource(references)],
          clock: deps.clock,
          logger: deps.logger,
        });
        const collected = await contextEngine.collect();

        logger.debug('turn context', {
          references: references.length,
          included: collected.included.length,
          dropped: collected.dropped.length,
          tokensUsed: collected.tokensUsed,
          failedSources: collected.failedSources,
        });

        const mode = resolveMode(request.command);
        const run =
          sessionId === undefined
            ? deps.engine[mode]({
                prompt: buildPrompt(request),
                ...(collected.text === '' ? {} : { systemPromptAppend: collected.text }),
              })
            : deps.engine.resume(sessionId, {
                prompt: buildPrompt(request),
                ...(collected.text === '' ? {} : { systemPromptAppend: collected.text }),
              });
        store.add(run);
        store.add(
          token.onCancellationRequested(() => {
            run.cancel();
          }),
        );

        // Deltas and the final text event describe the same words: the CLI
        // sends the block token by token, then repeats it whole. Emitting both
        // doubles every message, so once a delta has arrived the full events
        // are ignored for the rest of the run.
        let streamed = false;
        for await (const event of run.events) {
          if (event.kind === 'text_delta') {
            streamed = true;
            stream.markdown(event.text);
          } else if (event.kind === 'text' && !streamed) {
            stream.markdown(event.text);
          }
        }

        const summary = await run.completed;
        // Remember it even on failure: the exchange happened, and the next
        // question is often about what went wrong.
        if (summary.sessionId !== '') {
          sessionId = summary.sessionId;
        }
        if (summary.outcome === 'error') {
          stream.markdown(`\n\n_Run failed: ${summary.errorMessage ?? 'unknown error'}_`);
        }
      } catch (error) {
        // A thrown handler leaves the chat view spinning with no explanation.
        const reason = error instanceof Error ? error.message : String(error);
        logger.error('chat turn failed', { reason });
        stream.markdown(`\n\n_Claude Studio could not complete this turn: ${reason}_`);
      } finally {
        store.dispose();
      }
    },
  );

  return participant;
}
