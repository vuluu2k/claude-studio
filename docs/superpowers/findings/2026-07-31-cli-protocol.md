# CLI protocol findings

**CLI version:** 2.1.220 (Claude Code)
**Date:** 2026-07-31
**Fixture:** `packages/core/src/engine/__fixtures__/v1-manual-edit.ndjson`

Answers to the four spikes in the Cursor-feel design spec. Every answer quotes
real captured output. A finding with no evidence line is not a finding.

## V1 — Permission requests over stream-json

> **⚠ Overturned by [V6](#v6--the-permission-broker-does-exist). Mechanism (iii)
> exists.** The verdict below was reached by running without the flag that asks
> for the permission channel, and then concluding from its silence that no
> channel existed. Everything V1 observed is still accurate; the inference from
> it was not. Read V6 before relying on any conclusion in this section.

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

|                                      | Parses prose | Writes before review | Needs an undocumented protocol                          |
| ------------------------------------ | ------------ | -------------------- | ------------------------------------------------------- |
| (i) read-only + parse                | yes          | no                   | no                                                      |
| (ii) write then revert               | no           | yes                  | no                                                      |
| (iii) permission broker              | no           | no                   | yes — ~~and it does not exist~~ **and it does; see V6** |
| **(iv) blocked write, host applies** | **no**       | **no**               | **no**                                                  |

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

## V6 — The permission broker does exist

**Verdict: mechanism (iii) is real, and it is what Cursor's accept/reject is.**
**Probe:** `scripts/probes/v6-permission-broker.mjs`

`claude --help` does not list `--permission-prompt-tool`, which is why V1 ruled
the broker out. `@anthropic-ai/claude-agent-sdk` 0.3.220 — Anthropic's own SDK,
which spawns this same CLI — passes it whenever a `canUseTool` callback is
given:

```js
if (canUseTool) {
  if (permissionPromptToolName)
    throw Error('canUseTool callback cannot be used with permissionPromptToolName.');
  args.push('--permission-prompt-tool', 'stdio');
}
```

With `--permission-mode manual --permission-prompt-tool stdio`, the CLI asks:

```json
{
  "type": "control_request",
  "request_id": "…",
  "request": {
    "subtype": "can_use_tool",
    "tool_name": "Edit",
    "input": {
      "file_path": "…/probe.txt",
      "old_string": "the value is alpha",
      "new_string": "the value is beta",
      "replace_all": false
    }
  }
}
```

Answering allow, in the SDK's own shape, lets the write land:

```json
{ "type": "control_response", "response": { "subtype": "success",
    "request_id": "…", "response": { "behavior": "allow", "updatedInput": { … } } } }
```

`probe.txt` afterwards: `"the value is beta\n"`. No `is_error` tool_result, so
the model is never told the edit failed.

### Why this matters more than it looks

Mechanism (iv)'s cost is documented above: the model receives `is_error: true`
and reasons about a failure that did not happen. That cost is the entire reason
Composer was given mechanism (ii) — write first, checkpoint, review afterwards —
and it is why the two surfaces disagree. The broker removes it. One mechanism
can serve both: the CLI asks, the host shows the diff, the user accepts, the CLI
writes, and the model's world stays consistent.

`--permission-mode manual` is still required. **Both** flags are needed and the
first run of this probe proved it the hard way: without `manual` the default
mode simply performed the edit, no request was ever needed, and the empty
`control_request` list looked like a negative result. A broker can only be
observed when something would otherwise block.

### The methodological error in V1

V1 asked "is there a permission channel?" and answered it by running the CLI
_without requesting one_. Silence was read as absence. The lesson is narrow and
worth keeping: `--help` is not the CLI's API surface, and a capability that has
to be switched on cannot be ruled out by an experiment that leaves it off.

## V8 — the broker needs stdin left open

**Verdict: the assembled engine did not work, and only the real CLI said so.**
**Probe:** `scripts/probes/v8-engine-broker-e2e.mjs`

Twelve unit tests against `FakeProcessRunner` passed. The first run of the
engine against the real CLI got **zero** permission requests and left the file
untouched on both accept and reject.

`CliEngineRun.start` wrote the prompt and closed stdin immediately — correct for
a single-turn run, and fatal here, because stdin is the channel the answer goes
back on. With it shut the CLI does not ask and fall silent; it does not ask at
all, and quietly falls back to blocking the write. The review prompt the whole
feature exists for never appears.

The probe library had the answer written down the whole time:

> stdin is deliberately left open so a probe can answer a mid-run request

V6 and V7 worked because they used that library. The engine did the opposite.

Stdin cannot simply stay open either: with a live stdin the CLI waits for more
input instead of exiting, so the run would end only at the idle timeout. It now
closes on the `result` line — the end of the turn, and the last moment a
permission can be requested.

### The fake was more forgiving than the real thing

`FakeProcessHandle.write` recorded every chunk, while the real handle returns
early once stdin is closed. So the tests asserted that answers were written into
a pipe that, in production, was already dead. Making the fake drop writes after
close turned five of them red immediately.

A fake that accepts what the real implementation refuses does not test anything.
That is the general lesson, and it is the second time this file records a
version of it.

After the fix, against CLI 2.1.220:

```
accept → requests ["Edit"] → probe.txt "the value is beta\n"
reject → requests ["Edit"] → probe.txt "the value is alpha\n"
```

## V9 — an `ask` rule routes Bash through the same broker

**Verdict: the shell gap closes with configuration, not new machinery.**
**Probe:** `scripts/probes/v9-ask-rules.mjs`

V7 found the broker gates writes only: `echo hello` ran with no request under
`--permission-mode manual`. Reviewing every file edit while shell commands pass
straight through is the wrong way round.

`examples/settings/settings-strict.json` in the anthropics/claude-code checkout
sets `permissions.ask: ["Bash"]`. Passing such a file with `--settings`
alongside `--permission-prompt-tool stdio` produces:

```
asked: [ { tool: "Bash",  detail: "echo marker-v9" },
         { tool: "Edit",  detail: "…/probe.txt" } ]
```

Both arrive as ordinary `can_use_tool` requests, so one broker and one prompt
surface cover both. `deny: ["WebSearch", "WebFetch"]` and the `sandbox` block in
the same file are the other two knobs worth knowing about.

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
