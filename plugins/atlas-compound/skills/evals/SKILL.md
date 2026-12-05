---
name: evals
description: Designs, runs, scores and decides evals for any plugin, comparing versions of it on the same cases in Claude Code, Codex, Grok and Antigravity with a cross-agent harness, or checking one version with Claude Code's own plugin eval. Use for "eval this plugin", "did this change make the skill better", "compare the branch with main", "write eval cases for this skill", "does the skill trigger", "score the run", "is this result real". Not for capturing one observation about how an agent behaved (the feedback skill) or for queries over many finished runs (the analytics skill).
---

# Evals

An eval answers one question with evidence: is this version of a plugin better than that one, on cases that stand for real work. This skill takes you from real failures to cases, runs them in isolation, scores them without a judge, and ends with one of three labels: Better, Worse or No evidence.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. A folder you are given as a workspace is just a folder, and a results path the user gives wins.

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## Two ways to run

| | The harness | `claude plugin eval` |
| --- | --- | --- |
| Compares | Two or more versions of a plugin, or a version against no plugin | One version against no plugin |
| Agents | Claude Code, Codex, Grok and Antigravity (with weaker isolation) | Claude Code only |
| Works on | A real folder (`--workspace`) or an empty test folder | A temporary home with only the plugin |
| Cases live in | One JSON file, public or private | The plugin's own `.compound/evals/` folder |
| Graders | Code only: the `retrieval` and `content` scorers | Code graders, plus LLM graders |
| Use it when | A change must be judged against the version before it, other agents matter, or the cases need real files | You want a quick check of one version in Claude Code: did the skill load, did it use the right tool, did it write the file |

Both write the same `manifest.json` and `derived/trials.jsonl`, in the same results folder, so the `analytics` skill reads them together.

## What to read

| What the user wants | Read |
| --- | --- |
| Turn failures into cases, choose a path, write or review a cases file | `workflows/design.md` |
| Launch a run, watch it, resume it, clean up after a crash | `workflows/run.md` |
| Read a report, decide whether a result is real | `workflows/decide.md` |
| The cases format and each scorer's `expect` keys, or add a scorer | `reference/cases.md` |
| Every flag, how each agent is isolated and where that stops, the results layout | `reference/harness.md` |
| The native format and the wrapper around `claude plugin eval` | `reference/plugin-eval.md` |

## The tools

```bash
# The harness: run, then score again at any time (works offline, from the saved streams)
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/harness/run.py" --plugin NAME --versions base=ref:origin/main new=path:FOLDER --cases CASES.json
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/harness/score.py" --out RESULTS

# Claude Code's own eval for one version, filed like a harness run. Never published
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/harness/plugin_eval.py" --plugin NAME --max-cost-usd 2

# Undo what a killed run left behind
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/harness/run.py" --cleanup

# The harness's own checks: no model calls, no network
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/harness/selftest.py"
```

If a command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place. All of them need [uv](https://docs.astral.sh/uv/) and Git. A live run also needs the CLI of each agent you name, signed in.

## Rules

- **A budget before a launch.** Write down the number of trials, the expected cost and a ceiling, and get the user's yes, before any command that calls a model. **Stop and wait.**
- **Nothing is published.** Every `claude plugin eval` command carries `--no-publish`: without it the report goes to claude.ai. The wrapper adds it and refuses a flag that would undo it. Results, transcripts and reports stay on this computer.
- **Never write to a plugin's repository or to an installed plugin.** The harness reads a version with `git archive` or copies its folder, and hands the agents the copy. Do the same by hand: no checkout, no stash, no worktree in a repository you were only asked to measure. Results never change it either: for a plugin whose checkout is in the Atlas config, they go to the plugin's private folder, `<checkout>/.compound/.local/<plugin>/`, which Git ignores (the state folder for a repository that is one plugin).
- **Real cases stay private.** Cases made from real sessions go to the folder `ATLAS_COMPOUND_CASES` names, never into a public repository. What ships is invented.
- **Only `passed` decides.** Seconds, calls, cost and tokens are reported and never turn a fail into a pass.
- **Read transcripts before you believe a number.** A label is a claim about cases. Open the biggest wins and losses first.
- **The machine tag stays local.** It is in every path and row. Leave it out of issues, pull requests and anything else that leaves the computer.

## Outside Claude Code

Names such as `/atlas-compound:feedback` are Claude Code names: elsewhere, use the skill after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). The harness runs from any agent that has a shell. `claude plugin eval` needs Claude Code installed. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
