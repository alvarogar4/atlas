---
name: evals
description: Designs, runs, scores and decides evals that compare versions of any plugin on the same cases in Claude Code, Codex, Grok and Antigravity, or check one version with Claude Code's own plugin eval. Use for "eval this plugin", "did this change make the skill better", "compare the branch with main", "write eval cases for this skill", "does the skill trigger", "score the run", "is this result real". Not for capturing one observation about an agent (the feedback skill) or querying many finished runs (the analytics skill).
---

# Evals

An eval answers one question with evidence: is this version of a plugin better than that one, on cases that stand for real work. It ends with Better, Worse or No evidence.

**Brain level: none.** Do not load `second-brain` for it. A workspace folder is just a folder, and a results path the user gives wins.

**`{SKILL_DIR}`** in this skill's files, and `${CLAUDE_SKILL_DIR}` where an agent leaves it unfilled, is the folder this SKILL.md was loaded from.

## Two ways to run

| | The harness | `claude plugin eval` |
| --- | --- | --- |
| Compares | Versions of a plugin, or one against no plugin | One version against no plugin |
| Agents | Claude Code, Codex, Grok, Antigravity (weaker isolation) | Claude Code only |
| Works on | A real folder (`--workspace`) or an empty one | A temporary home with only the plugin |
| Cases | One JSON file, public or private | The plugin's `.compound/evals/` folder |
| Graders | Code: the `retrieval` and `content` scorers | Code and LLM graders |
| Use it when | A change is judged against the version before it, other agents matter, or the cases need real files or come from real sessions | A quick check of one version in Claude Code: did the skill load, use the right tool, write the file |

Evals require `atlas-agents`. Claude Code installs it with `atlas-compound`. In other agents, install it yourself. The harness starts each trial and judge vote as an `atlas-agents` job. Select Antigravity with `--agents agy` (`antigravity` also works). Set reasoning effort per agent with `--effort AGENT=LEVEL`.

Both write `manifest.json` and `derived/trials.jsonl` into the same results folders, which the `analytics` skill reads.

| For | Read |
| --- | --- |
| Turn failures into cases, write or review a cases file | `workflows/design.md` |
| Launch, watch, resume, clean up after a crash | `workflows/run.md` |
| Read a report, decide whether a result is real | `workflows/decide.md` |
| The cases format, each scorer's `expect` keys, a new scorer | `reference/cases.md` |
| Every flag, isolation, the results layout | `reference/harness.md` |
| `claude plugin eval`: its format and the wrapper | `reference/plugin-eval.md` |

## The tools

```bash
# Run, then score again at any time (offline, from the saved streams)
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/harness/run.ts" --plugin NAME --versions base=ref:origin/main new=path:FOLDER --cases CASES.json
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/harness/score.ts" --out RESULTS

# Claude Code's own eval for one version, filed like a harness run. Never published
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/harness/plugin-eval.ts" --plugin NAME --max-cost-usd 2

# Undo what a killed run left
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/harness/run.ts" --cleanup

# The harness's checks: no model calls, no network
bun test "${CLAUDE_SKILL_DIR}/harness"
```

They need Bun and Git. A live run also needs the CLI of each agent you name, signed in.

## Rules

- **A budget before a launch.** The number of trials, the expected cost and a ceiling, and the user's yes, before any command that calls a model. **Stop and wait.**
- **Nothing is published.** Every `claude plugin eval` command carries `--no-publish`, or the report goes to claude.ai. The wrapper adds it and refuses a flag that would undo it. Results, transcripts and reports stay on this computer.
- **Never write to a plugin's repository or to an installed plugin.** The harness hands the agents a copy. By hand too: no checkout, stash or worktree in a repository you were only asked to measure. Results go to the checkout's Git-ignored `.compound/.local/<plugin>/` (`reference/harness.md`).
- **Real cases stay private**, in the `ATLAS_COMPOUND_CASES` folder, never in a public repository. What ships is invented.
- **Only `passed` decides.** Seconds, calls, cost and tokens never turn a fail into a pass.
- **Read transcripts before you believe a number**, the biggest wins and losses first.
- **The machine tag stays local.** Leave it out of issues, pull requests and anything else that leaves the computer.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. The harness runs from any agent with a shell. `claude plugin eval` needs Claude Code installed. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
