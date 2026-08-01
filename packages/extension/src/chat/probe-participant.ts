/**
 * Spike V3 — a throwaway chat participant.
 *
 * It exists to answer three questions that cannot be answered by reading
 * `@types/vscode`: whether a participant registers at all on the VS Code
 * version we claim to support, whether `ChatRequest.references` is populated
 * when the user attaches a file, and whether `ChatRequest.command` is populated
 * when a declared slash command is used.
 *
 * Deleted in Task V5 of the verification-spike plan. The real participant
 * arrives in Milestone 3. Nothing else may import this file.
 */

import { CHAT_PARTICIPANT_ID, type ILogger } from '@claude-studio/shared';
import * as vscode from 'vscode';

/*
 * V3 originally declared a throwaway `claudeStudio.probe`. It now registers the
 * real id and the real commands from the shared catalogue, so the spike
 * exercises the surface that ships rather than a rehearsal of it. Only the
 * handler below is still temporary.
 */

/**
 * Renders a `ChatPromptReference.value`, which the API types as `unknown`
 * because a reference may carry a Uri, a Location, a string, or an extension's
 * own object. Narrow rather than stringify blindly — the shape *is* the finding.
 */
function describeReferenceValue(value: unknown): string {
  if (value instanceof vscode.Uri) {
    return `Uri ${value.fsPath}`;
  }
  if (value instanceof vscode.Location) {
    return `Location ${value.uri.fsPath}:${String(value.range.start.line + 1)}`;
  }
  if (typeof value === 'string') {
    return `string ${JSON.stringify(value.slice(0, 120))}`;
  }
  // `JSON.stringify` is typed as returning `string`, but returns `undefined`
  // for these three. Excluding them up front is what makes the `.slice` below
  // safe without a check the linter would reject as unnecessary.
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return typeof value;
  }
  return `${typeof value} ${JSON.stringify(value).slice(0, 120)}`;
}

export function registerProbeParticipant(logger: ILogger): vscode.Disposable {
  const participant = vscode.chat.createChatParticipant(
    CHAT_PARTICIPANT_ID,
    (request, _context, stream) => {
      const lines = [
        `**prompt** \`${request.prompt}\``,
        `**command** \`${request.command ?? '(none)'}\``,
        `**references** ${String(request.references.length)}`,
      ];
      for (const reference of request.references) {
        lines.push(`- \`${reference.id}\` → ${describeReferenceValue(reference.value)}`);
      }

      // Also to the output channel: the chat view is transient, and the spike
      // needs evidence that survives the window being closed.
      logger.info(`[V3] ${lines.join(' | ')}`);
      stream.markdown(lines.join('\n\n'));
    },
  );

  return participant;
}
