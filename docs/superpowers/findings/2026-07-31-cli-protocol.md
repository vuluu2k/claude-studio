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

**`system/init` reports `permissionMode: default` even when `--permission-mode manual`
was passed.** Either the field reports something other than the effective mode, or
the flag is not applied the way the name suggests. Unresolved — V4 must not treat
this field as the source of truth for which mode is active.

**Fixture contamination.** `system/init` lists this machine's MCP tools (Figma,
Google Drive) and the run carried five hook pairs. `--strict-mcp-config` should be
added to future probes so the fixture reflects the CLI rather than one developer's
setup.

## V2 — CLI slash command passthrough

_Not yet run._

## V3 — Chat participant version floor

_Not yet run._

## V4 — Permission mode semantics

_Not yet run._ Note from V1: `system/init.permissionMode` cannot be trusted as
the effective mode. Observe behaviour, not the field.
