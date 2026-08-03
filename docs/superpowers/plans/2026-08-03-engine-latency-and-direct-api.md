# Plan — cutting response latency: three engines, measured

**Status:** proposal, not started. Written because "gọi thẳng Anthropic API cho nhanh"
turns out to be a choice between three engines, not two, and the measurement says
the slow part is not where it was assumed to be.

---

## What was measured

`claude -p` on this machine, `--model haiku`, prompt "Reply with the single word: ok".
`init` is when the CLI emits `system/init` — **before any byte reaches Anthropic.**

| configuration                                   | `init` | first event | first text |  total |
| ----------------------------------------------- | -----: | ----------: | ---------: | -----: |
| default                                         | 2031ms |      1633ms |     4302ms | 5043ms |
| `--strict-mcp-config` (what Studio sends today) | 1112ms |       937ms |     6002ms | 6948ms |
| `--bare --strict-mcp-config`                    |  341ms |       340ms |      356ms |  882ms |

`first text` is noisy — model latency varies run to run, which is why `strict-mcp`
appears slower than default. The deterministic columns are `init` and `first event`.

**Finding: ~1.7s per run is local startup** — hooks, plugin discovery, LSP,
`CLAUDE.md` walk. This machine has 91 plugin command files. None of that time is
an API call, so no change to _how we call Anthropic_ can recover it.

**Second finding:** `CliEngineRun` spawns a process per run
(`packages/core/src/engine/cli-claude-engine.ts:272`) and closes it when the run
ends. Every message pays the startup cost again.

---

## Three engines — and one of them is the first one wearing a hat

|                                                            | subprocess                | agent loop | tools    | permissions, sessions, MCP, skills | auth                              |
| ---------------------------------------------------------- | ------------------------- | ---------- | -------- | ---------------------------------- | --------------------------------- |
| **A. Claude Code CLI** (today)                             | yes — per run             | CLI        | CLI      | CLI                                | user's existing Claude Code login |
| **B. Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`) | **yes — the same binary** | CLI        | CLI      | CLI                                | same as the CLI                   |
| **C. Messages API direct** (`@anthropic-ai/sdk`)           | no                        | **ours**   | **ours** | **ours**                           | ours                              |

**The Agent SDK is not a library replacement for the subprocess.** Installing it
pulls `@anthropic-ai/claude-agent-sdk-darwin-arm64`, which contains a **257 MB
executable named `claude`**, and `sdk.mjs` spawns it. It is the Claude Code binary
with a typed JavaScript API in front. Measured on this machine:

| configuration                                  |    `init` | first event |    total |
| ---------------------------------------------- | --------: | ----------: | -------: |
| SDK, default                                   |    4724ms |      4204ms |   8162ms |
| SDK, `strictMcpConfig`                         | **955ms** |       814ms |   5644ms |
| SDK, `strictMcpConfig` + `settingSources: []`  | **874ms** |       874ms |   3971ms |
| _(CLI, `--strict-mcp-config`, for comparison)_ |  _1112ms_ |     _937ms_ | _6948ms_ |

955ms against the CLI's 1112ms is the same number. Even with **every** settings
source disabled it only reaches 874ms — still 2.5× the CLI's `--bare` 341ms.

So option B buys a nicer API and **no measurable latency**. It is worth
considering on its own merits — typed options instead of argv, no wire-format
translation layer to maintain — but it is not an answer to "responses are slow".

Option C is not a latency optimisation. The Messages API is one endpoint —
`POST /v1/messages`. Everything Claude Studio currently gets for free from the CLI
would have to be built:

- the agentic loop (`while stop_reason === "tool_use"`)
- every tool, including `Edit`'s `old_string`/`new_string` semantics that
  `packages/diff` already depends on
- the permission protocol the sidebar's accept/reject is built on (probes V1, V6,
  V7, V9 exist because that protocol was hard to establish)
- session persistence and `--resume`
- MCP, skills, slash commands, hooks

That is rewriting an agent, and it would delete work this repo has already
verified against the real CLI.

---

## What each option costs and buys

### A — keep the CLI, warm the process

**Buys:** removes ~1–2s from every turn after the first. Zero architectural change.
`CLAUDE.md`'s "the CLI is the brain" stands.

**Costs:** a long-lived child process to own and dispose. The engine already keeps
stdin open across a run for the permission broker, so the machinery is half there.

**Risk:** a wedged process now spans turns instead of dying with one. Needs an idle
timeout and a health check.

### B — Claude Agent SDK

**Buys:** a typed API instead of argv and hand-rolled `stream-json` parsing. The
wire-format translation layer in `packages/core/src/engine/` — the part
`CLAUDE.md` warns "belongs to someone else's tool and changes between versions" —
becomes someone else's problem.

**Does not buy:** speed. Measured above: 955ms vs the CLI's 1112ms.

**Costs:** a 257 MB binary vendored into the extension, on top of the `claude` the
user already has. `FakeProcessRunner` and the nine probe scripts test a wire
format that would no longer be ours to test.

**Verdict:** decide it on maintenance grounds, in its own plan. It is not part of
a latency fix.

### C — Messages API direct

**Buys:** full control of the request. Nothing else — the measurement says the API
call was never the bottleneck.

**Costs:** rebuild the agent. Also two things that are easy to miss:

- **Billing changes.** The CLI runs on the user's Claude Code authentication. A
  direct-API extension resolves its own credentials and bills per token. Users on
  a Claude subscription would be asked for an API key.
- **`CLAUDE.md` forbids it** — _"Never call the Anthropic API directly. If the CLI
  can do it, prompt the CLI."_ That is the project's own rule and can be changed,
  but it should be changed deliberately, not as a side effect.

If C is chosen anyway, the current model list needs replacing: `MODEL_CHOICES` in
`composition-root.ts` holds CLI aliases (`opus`, `sonnet`, `haiku`); the API needs
real IDs (`claude-opus-5`, `claude-sonnet-5`, `claude-haiku-4-5`). On Opus 5
`temperature`/`top_p`/`top_k` are rejected, thinking is on by default, and
`max_tokens` caps thinking _plus_ response text together.

---

## Recommended order

**A is the whole latency fix.** B was measured and does not move the number; C does
not touch the part that is slow. That leaves one piece of work.

1. **Keep the engine process warm across runs.** Removes ~1s from every turn after
   the first. This is the entire measured win, and it is contained inside
   `packages/core/src/engine/`.
2. **Then measure what the remaining ~1s is made of.** `--bare` reaches 341ms but
   drops `CLAUDE.md`, hooks and skills, all of which an IDE extension wants. Nobody
   has measured the parts separately, so nobody knows whether the cost is the 91
   plugin command files, the hook scripts, or the LSP probe. Measure before
   trimming.
3. **Decide B separately, on maintenance grounds** — not as a performance item.
4. **Leave C alone** unless the goal changes from "faster" to "different product".

---

## What would change the answer

- If step 2 finds the remaining second is dominated by plugin discovery, a flag
  narrower than `--bare` would be worth more than warming, and this plan is wrong
  about the order.
- If a warm process cannot be held safely across workspace changes, its payoff
  shrinks to within-workspace turns only.

## Open questions

- Idle timeout for a warm process, and its behaviour on workspace change.
- Whether a warm process can outlive a cancelled run cleanly: the permission
  broker holds stdin open for the run's lifetime
  (`cli-claude-engine.ts:332`), and that lifetime would no longer equal the
  process's.

## Measurement scripts

Both throwaway, in the session scratchpad rather than the repo — they are
evidence for this decision, not something to maintain. To re-run, re-create them
from the tables above: spawn `claude -p` with `--input-format stream-json` and
time `system/init`; and `query()` from `@anthropic-ai/claude-agent-sdk` with
`{model, permissionMode, cwd}`, timed the same way.
