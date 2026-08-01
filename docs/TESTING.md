# Testing Claude Studio in VS Code

Nothing in Milestones 3–5 has ever run inside a real VS Code window. This is the
checklist that changes that. It takes about ten minutes and every step tells you
something the unit tests cannot.

## Before you start

```bash
pnpm install
pnpm build          # required — F5 loads dist/, not src/
pnpm verify         # must exit 0
claude --version    # 2.1.x or newer
```

## Launch

1. Open this repository in VS Code.
2. Press <kbd>F5</kbd>, choose **Run Claude Studio (watch)**.
3. A second window opens, titled `[Extension Development Host]`.

**Open the log first.** In the new window: `View → Output`, pick **Claude Studio**
from the dropdown. Then run `Developer: Set Log Level…` → **Debug** so context
lines appear.

The first line you should see names your VS Code version:

```
Claude Studio registering features { vscode: "1.x.x", workspace: "..." }
```

If a feature fails to register, the next line says which one and why, and
everything else keeps working. That is deliberate — one broken feature must not
cost you the whole session.

---

## The checks

Work down the list. **Stop at the first failure and record it** — later checks
often depend on earlier ones.

### 1. Activation — does anything load at all?

Click the **Claude Studio** icon in the Activity Bar (left edge).

- [ ] The sidebar opens and shows the Chat view
- [ ] The status bar (bottom right) shows `⚖ Claude: manual`

**If the sidebar is empty or missing:** activation failed. The Output channel is
the only thing that matters — copy everything in it.

### 2. Chat participant — spike V3, the biggest open question

Open the Chat view (`View → Chat`, or <kbd>Ctrl/Cmd+Alt+I</kbd>) and type:

```
@claude
```

- [ ] `claude` appears in the `@` picker

**This is the one that decides the most.** If `@claude` is not offered, the
participant did not register on this VS Code version, and the chat surface of
Milestone 3 has to be redesigned. Everything else can still be tested.

Then send:

```
@claude what does packages/diff do?
```

- [ ] Text streams in progressively rather than appearing all at once
- [ ] The reply reflects the actual repository, not a guess

Then, with a file attached using the paperclip control in the chat box:

```
@claude summarise this file
```

- [ ] The Output channel logs `turn context { references: 1, included: N, ... }`
- [ ] The reply shows it read the file

Then a slash command:

```
@claude /review
```

- [ ] The Output channel shows the command arrived
- [ ] The reply reads as a critique rather than an ordinary answer

### 3. Cmd+K inline edit — Milestone 4's centrepiece

Open any source file. Select a few lines. Press <kbd>Cmd+K</kbd> (<kbd>Ctrl+K</kbd>
on Windows/Linux) and type something small, for example
`add a short comment explaining this`.

- [ ] An input box appears
- [ ] After several seconds, part of the file is highlighted
- [ ] <kbd>Tab</kbd> applies the change
- [ ] <kbd>Esc</kbd> (on a fresh attempt) leaves the file completely unchanged

Expect **5–10 seconds**. The CLI starts a fresh process per run; this is slower
than Cursor by design, and the trade-off buys real cancellation.

**If nothing is highlighted but the reply looked sensible:** the edit was
proposed but the decorations did not draw. Note whether the Output channel
mentions an edit.

### 4. Permission mode picker

Click `⚖ Claude: manual` in the status bar.

- [ ] Six modes are listed with descriptions
- [ ] Choosing `acceptEdits` in this repository succeeds (it is a git repo)

Now try the same in a folder that is **not** a git repository
(`File → Open Folder…` on any scratch directory, then repeat):

- [ ] Choosing `acceptEdits` is refused, with a message about a restore point
- [ ] Choosing `manual` still succeeds

That asymmetry is the safety rule working: `manual` reviews every edit, so it
needs no net.

### 5. Workspace commands

<kbd>Cmd+Shift+P</kbd>, then:

- [ ] `Claude: Show MCP Servers` lists your CLI's servers with status
- [ ] `Claude: Show Timeline` lists steps after you have run something
- [ ] `Claude: Commit with Claude` on staged changes suggests a message, and
      **asks for confirmation before committing**

Stage something small first — `git add` a single file — and check that the
confirmation dialog appears. If it commits without asking, stop and report it:
that is the most serious failure on this list.

### 6. Review panel

Only reachable once Composer proposes multi-file changes, which needs a
write-capable mode. With `acceptEdits` selected in a git repository, ask for a
change spanning two files, then open the **Review** view in the sidebar.

- [ ] Files are listed with `+`/`-` hunks
- [ ] **Keep** and **Revert** appear per file, and for all files

---

## Reporting back

For each failed check, the useful report is:

1. Which check number
2. What you saw instead
3. **The Output channel contents** — this is the part that identifies the cause

A failure is not a setback. Every one of these checks exists because a unit test
cannot reach it, so a failure here is information that was not obtainable any
other way.
