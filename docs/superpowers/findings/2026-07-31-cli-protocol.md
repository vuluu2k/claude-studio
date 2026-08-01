# CLI protocol findings

**CLI version:** 2.1.220 (Claude Code)
**Date:** 2026-07-31
**Fixture:** `packages/core/src/engine/__fixtures__/v1-manual-edit.ndjson`

Answers to the four spikes in the Cursor-feel design spec. Every answer quotes
real captured output. A finding with no evidence line is not a finding.

## V1 — Permission requests over stream-json

**Verdict: mechanism (iii) does not exist. Mechanism (iv), better than all three
candidates in the spec, does.**

There is no `control_request` line, and no separate permission channel of any
kind. Running `--permission-mode manual` with stream-json in both directions,
the only line types observed were `system/init`, `system/hook_started`,
`system/hook_response`, `system/thinking_tokens`, `assistant`, `user`,
`rate_limit_event` and `result/success`.

What happens instead is better. The CLI emits an ordinary `tool_use` block
carrying the full structured edit, then blocks the write itself:

```
ASSISTANT tool_use: Edit {
  "file_path": "/…/probe.txt",
  "old_string": "the value is alpha",
  "new_string": "the value is beta",
  "replace_all": false
}
USER tool_result is_error=true:
  "Claude requested permissions to write to /…/probe.txt,
   but you haven't granted it yet."
```

`probe.txt` was unchanged at the end of the run. The CLI states the constraint
in its own words: _"the write was blocked by the permission system, and this
session is non-interactive so there's no way to approve the prompt here."_

### Mechanism (iv)

Intercept the `Edit` tool_use from the stream, render `old_string` → `new_string`
as an inline diff, and **apply it from the extension** with a `WorkspaceEdit` when
the user accepts. The CLI never writes.

|                                      | Parses prose | Writes before review | Needs an undocumented protocol |
| ------------------------------------ | ------------ | -------------------- | ------------------------------ |
| (i) read-only + parse                | yes          | no                   | no                             |
| (ii) write then revert               | no           | yes                  | no                             |
| (iii) permission broker              | no           | no                   | yes — and it does not exist    |
| **(iv) blocked write, host applies** | **no**       | **no**               | **no**                         |

### The cost, and what it means for Composer

The model receives `is_error: true` and believes the edit failed. For a
single-shot Cmd+K that is harmless — the turn is over. For multi-file agentic
work it is not: the model would be blocked at every step and would start
reasoning about the failure instead of continuing.

**Therefore the two surfaces take different mechanisms:**

- **Cmd+K** — mechanism (iv). Writes stay blocked; the host applies.
- **Composer** — mechanism (ii). Writes are allowed, a checkpoint is taken
  first, and review happens against the checkpoint.

This is evidence for the permission mode picker rather than against it: the
modes are not cosmetic, they select genuinely different execution shapes.

### Two incidental findings

**`--bare` breaks authentication.** The first run of the probe used it, seeking a
recording uncontaminated by this machine's hooks. The run died with
`Not logged in · Please run /login` and `result.is_error: true`. Probes cannot
use `--bare`; hook noise is the lesser evil, and `stream-mapper` already turns
unknown line types into `raw` events.

**`system/init` reports `permissionMode: default` when `--permission-mode manual` was passed.**
~~The field cannot be trusted.~~ **Corrected by V4:** the field is accurate for `auto`,
`dontAsk` and `acceptEdits`, which each report their own name. `manual` is an alias that
resolves to `default`. The original conclusion generalised from a single sample.

**Fixture contamination.** `system/init` lists this machine's MCP tools (Figma,
Google Drive) and the run carried five hook pairs. `--strict-mcp-config` should be
added to future probes so the fixture reflects the CLI rather than one developer's
setup.

## V2 — CLI slash command passthrough

**Verdict: passthrough works. No work required beyond forwarding the text.**

A custom command was written to `.claude/commands/probecmd.md` in the sandbox,
instructing the model to reply with the single word `zarquon-7` — a token that
appears nowhere else, so a match proves expansion rather than coincidence.
Sending `/probecmd` as an ordinary stream-json user message produced:

```
expanded: true
assistant text: zarquon-7
RESULT is_error: false | zarquon-7
```

The CLI expanded the command before the model saw it. The spec's two-kind
split stands: Studio commands are declared statically in the manifest and get
platform autocomplete, and anything else beginning with `/` is forwarded
verbatim.

## V3 — Chat participant version floor

_Not yet run._ Requires a human to press <kbd>F5</kbd>; it cannot be automated.

## V4 — Permission mode semantics

**Verdict: four modes, two distinguishable behaviours, one alias.**

The same edit request was issued in a fresh sandbox per mode. Only observable
outcomes were recorded — whether the file changed, and what was refused.

| Mode          | Wrote the file | `system/init` reports | Refusal message                                                      |
| ------------- | -------------- | --------------------- | -------------------------------------------------------------------- |
| `manual`      | no             | `default`             | "requested permissions to write to … but you haven't granted it yet" |
| `auto`        | **yes**        | `auto`                | —                                                                    |
| `dontAsk`     | no             | `dontAsk`             | "denied because Claude Code is running in don't ask mode"            |
| `acceptEdits` | **yes**        | `acceptEdits`         | —                                                                    |

**`manual` is an alias for `default`.** It is the only mode whose reported name
differs from the flag, and it is the mode mechanism (iv) depends on.

**`auto` and `acceptEdits` are indistinguishable in this test.** Both wrote
without refusing anything. The picker must not claim a difference it cannot
demonstrate — either a sharper probe finds one, or the two share a description.

**`dontAsk` blocks, but differently from `manual`, and the difference matters.**
Its refusal reads _"Permission to use Write has been denied … IMPORTANT: You
\*may\* attempt to accomplish this action using other tools"_ — wording that
invites the model to route around the block, for instance by writing through
`Bash`. `manual` says only that permission has not been granted yet. **Cmd+K
must use `manual`, not `dontAsk`**, or mechanism (iv) will leak writes through
tools it is not watching.

Note also that under `dontAsk` the model reached for `Write` rather than `Edit`.
An interceptor that watches only `Edit` would miss it.

## Packaging — `.vsix` build is blocked

**Verdict: `vsce package` fails before it reaches this repository's code.**

`@vscode/vsce@3.9.2` runs secretlint before packaging and cannot load its own
rule modules:

```
Failed to load rule module: @secretlint/secretlint-rule-preset-recommend
Error: Failed to load secretlint's rule module:
  "@secretlint/secretlint-rule-preset-recommend" is not found.
```

Three things were tried and ruled out as causes:

1. **Not a missing dependency.** Installing
   `@secretlint/secretlint-rule-preset-recommend` and
   `@secretlint/secretlint-rule-no-dotenv` into `packages/extension` changed
   nothing — secretlint resolves rules relative to itself, not to the caller.
2. **Not this repository's `hoist=false`.** A `public-hoist-pattern` for the
   `@secretlint` scope did not place the modules where vsce looks.
3. **Not the local install.** A fresh `npx --yes @vscode/vsce@3.9.2`, which
   brings its own dependency tree, fails identically.

So the failure is in vsce's own packaging of secretlint, not in anything Claude
Studio controls. The speculative fixes were reverted rather than left in the
tree looking like solutions.

**Milestone 6's packaging gate cannot be closed until this is resolved.** Next
steps for whoever picks it up: try a different vsce major, or `--allow-package-all-secrets`
(which does not help here — the failure is loading the rules, not finding a
secret), or file it upstream.
