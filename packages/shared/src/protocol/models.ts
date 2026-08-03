/**
 * The models the composer may offer, per backend.
 *
 * The picker used to send bare strings — `'opus'`, `'sonnet'`, `''` — and let
 * the webview invent names for them. That worked while the CLI was the only
 * engine, because those aliases are exactly what `--model` wants. It breaks the
 * moment a request goes to the Messages API, which has never heard of `opus`
 * and answers a 404: an alias is a CLI convenience, not a model id.
 *
 * So each option now carries both. The `id` is what goes on the wire for the
 * backend it belongs to; the `label` is what a person reads. Neither side has
 * to derive one from the other, and adding a model means editing one table.
 *
 * Lives in `shared` because both ends need it: the host picks the list from the
 * backend it is running, the webview renders it.
 */

export interface ModelOption {
  /** Exactly what the backend is sent. Empty means "let the engine decide". */
  readonly id: string;
  /** What the picker shows. */
  readonly label: string;
  /** The one line under the label. Enough to choose by, not a spec sheet. */
  readonly detail: string;
}

/**
 * Aliases, because that is what `claude --model` takes.
 *
 * The empty id is not a placeholder: it is how the CLI is told to keep whatever
 * it was already configured with, including a model that predates this list.
 */
export const CLI_MODEL_OPTIONS: readonly ModelOption[] = [
  { id: '', label: 'Auto', detail: 'Whatever the CLI is configured for' },
  { id: 'opus', label: 'Opus', detail: 'Deepest reasoning' },
  { id: 'sonnet', label: 'Sonnet', detail: 'Balanced' },
  { id: 'haiku', label: 'Haiku', detail: 'Fastest' },
];

/**
 * Full ids, because that is what `POST /v1/messages` takes.
 *
 * No "Auto" row: the API has no notion of a configured default, so every
 * request names a model. The ids are complete as written — appending a date
 * suffix produces a model that does not exist.
 *
 * This list is a convenience, not a limit. A gateway or relay serving its own
 * model names is reached by typing the id into `claudeStudio.api.model`, which
 * the picker then shows verbatim rather than discarding.
 */
export const API_MODEL_OPTIONS: readonly ModelOption[] = [
  { id: 'claude-opus-5', label: 'Opus 5', detail: 'Deepest reasoning · 1M context' },
  { id: 'claude-sonnet-5', label: 'Sonnet 5', detail: 'Balanced · 1M context' },
  { id: 'claude-haiku-4-5', label: 'Haiku 4.5', detail: 'Fastest · 200K context' },
  { id: 'claude-fable-5', label: 'Fable 5', detail: 'Most capable · costs more than Opus' },
];

/**
 * Puts a configured model in the list even when it is not one of ours.
 *
 * Without this a user pointing at a gateway sees the picker reading "Opus 5"
 * while every request carries the id they actually set — the control would be
 * lying about the state it exists to show.
 */
export function withConfiguredModel(
  options: readonly ModelOption[],
  configured: string,
): readonly ModelOption[] {
  if (options.some((option) => option.id === configured)) {
    return options;
  }
  return [...options, { id: configured, label: configured, detail: 'From your settings' }];
}
