# atlas-agents

Lets any coding agent call another one: Codex, Claude Code, Grok and Antigravity (`agy`) can each drive or be driven. You ask for a review, an adversarial review or a task, on one agent or several at once, and get each result back with the model, effort and session it used.

## Skills

| Skill | What it does | Example request |
| --- | --- | --- |
| `agents` | Runs reviews and tasks on other agents in the background, tracks them as jobs, and reports model, effort, session and failures | "Have Codex and Claude review the branch, one pass on data loss and one on permissions" |

## Install

```bash
claude plugin install atlas-agents --marketplace alvarogar4/atlas
```

You need [Bun](https://bun.sh) and the CLI of each agent you want to call, logged in. `setup` checks them.

## How it runs

Each call starts the agent's own CLI headless (`codex exec`, `claude -p`, `grok`, `agy -p`) as one job, and the job ends with the answer or at its time limit (90 minutes unless you pass `--timeout`). No server stays up between calls, and every call runs the agent version that is installed at that moment. A run that fails, runs out of quota, returns nothing or breaks the findings format comes back as `FAILED` with the reason.

Reviews and tasks without `--write` run read-only: Codex in its read-only sandbox, Claude Code with read tools only, Grok with its read tools and deny rules, agy in plan mode. A task with `--write` runs with full access and no permission prompts.

Jobs live in `~/.local/state/atlas-agents/` (or `$XDG_STATE_HOME`), one folder per repository: the prompt, the agent's output and a JSON record per job.

## Configuration

Optional defaults per agent and use, in `~/.config/atlas/.env` or the environment: `ATLAS_AGENTS_<AGENT>_<REVIEW|TASK>_MODEL` and `ATLAS_AGENTS_<AGENT>_<REVIEW|TASK>_EFFORT`, for example `ATLAS_AGENTS_CODEX_REVIEW_EFFORT=high`. Unset, each agent uses its own config.

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md
