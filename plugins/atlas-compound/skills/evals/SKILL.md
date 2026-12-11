---
name: evals
description: Designs, runs, scores and decides evals that compare versions of any plugin on the same cases in Claude Code, Codex, Grok and Antigravity, or check one version with Claude Code's own plugin eval. Use for "eval this plugin", "did this change make the skill better", "compare the branch with main", "write eval cases for this skill", "does the skill trigger", "score the run", "is this result real". Not for capturing one observation about an agent (the feedback skill) or querying many finished runs (the analytics skill).
---

# Evals

An eval answers one question with evidence: is this version of a plugin better than that one, on cases that stand for real work? It ends with Better, Worse or No evidence.

**Brain level: none.** Do not load `second-brain` for it. A results path the user gives wins.

`{SKILL_DIR}` in this skill's files, and `${CLAUDE_SKILL_DIR}` where an agent leaves it unfilled, is the folder this SKILL.md was loaded from.

## Two ways to run

| | The harness | `claude plugin eval` |
| --- | --- | --- |
| Compares | Versions of a plugin, or one against no plugin | One version against no plugin |
| Agents | Claude Code, Codex, Grok, Antigravity (weaker isolation) | Claude Code only |
| Cases | One JSON file, public or private, on a real folder or an empty one | The plugin's `.compound/evals/`, in a temporary home |
| Graders | Code: the `retrieval` and `content` scorers | Code and LLM graders |

Use the harness to judge a change against the version before it, across agents, or on real files and real sessions; `claude plugin eval` for a quick check of one version in Claude Code (did the skill load, use the right tool, write the file). Both file their results where the `analytics` skill reads them. Evals require `atlas-agents`, which runs each trial and judge vote as a job: Claude Code installs it with `atlas-compound`; in other agents, ask the user to install it.

| For | Read |
| --- | --- |
| Turn failures into cases, write or review a cases file | `workflows/design.md` |
| Launch, watch, resume, clean up after a crash | `workflows/run.md` |
| Read a report, decide whether a result is real | `workflows/decide.md` |
| The cases format, each scorer's `expect` keys, a new scorer | `reference/cases.md` |
| Isolation, what gets hidden, the results layout | `reference/harness.md` |
| `claude plugin eval`: its format and the wrapper | `reference/plugin-eval.md` |

## The tools

```bash
# Run, then score again at any time (offline, from the saved streams)
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/harness/run.ts" --plugin NAME --versions base=ref:origin/main new=path:FOLDER --cases CASES.json
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/harness/score.ts" --out RESULTS

# Claude Code's own eval for one version, filed like a harness run. Never published
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/harness/plugin-eval.ts" --plugin NAME --max-cost-usd 2

# The harness's checks: no model calls, no network
bun test "${CLAUDE_SKILL_DIR}/harness"
```

They need Bun and Git. A live run also needs the CLI of each agent you name, signed in.

## Rules

- **A budget before a launch.** The number of trials, the expected cost and a ceiling, and the user's yes, before any command that calls a model. **Stop and wait.**
- **Nothing is published.** Every `claude plugin eval` command carries `--no-publish`, or the report goes to claude.ai: the wrapper adds it and refuses a flag that would undo it. Results, transcripts and reports stay on this computer.
- **Never write to a plugin's repository or to an installed plugin.** The harness hands the agents a copy, and results go to a Git-ignored folder (`reference/harness.md`). By hand too: no checkout, stash or worktree in a repository you were only asked to measure.
- **Real cases stay private**, in the `ATLAS_COMPOUND_CASES` folder, never in a public repository. What ships is invented.
- **Only `passed` decides.** Seconds, calls, cost and tokens never turn a fail into a pass.
- **Read transcripts before you believe a number**, the biggest wins and losses first.
- **The machine tag stays local**: never in an issue, a pull request or anything else that leaves the computer.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. The harness runs from any agent with a shell; `claude plugin eval` needs Claude Code. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
