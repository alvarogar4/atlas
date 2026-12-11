# atlas-agents

Lets one coding agent call another. Codex, Claude Code, Grok and Antigravity (`agy`) can each run a review, an adversarial review or a task on any of the others, on one agent or several at once, and get each result back with the model, the session and the reason when it failed.

The runtime also runs eval trials and judge votes for `atlas-compound`.

## Skills

| Skill | What it does | Example request |
| --- | --- | --- |
| `agents` | Runs reviews and tasks on other agents as background jobs, then waits for, reads or cancels them | "Have Codex and Claude review the branch, one pass on data loss and one on permissions" |

In Claude Code each command is also a slash command that hands its arguments to the skill: `/atlas-agents:review --agent codex,grok`, `/atlas-agents:task --write <prompt>`, `/atlas-agents:status --wait`, and the same for `adversarial-review`, `result`, `cancel`, `setup` and `models`.

## Install

```bash
claude plugin install atlas-agents --marketplace alvarogar4/atlas
```

This adds the Atlas marketplace first when you have not added it yet. Inside a session, once it is added: `/plugin install atlas-agents@atlas-marketplace`. In another agent: `bunx skills add alvarogar4/atlas --skill agents -a <agent>`.

You need [Bun](https://bun.sh) (tested with 1.4.4) and the CLI of each agent you want to call, logged in. `setup` checks them.

## How it runs

Each call starts the agent's own CLI headless (`codex exec`, `claude -p`, `grok`, `agy -p`) as a job. The job ends with the answer, at its time limit or on cancel, and stops the agent's whole process group when it does. No server stays up between calls, and each call runs the agent version installed at that moment. A run that fails, runs out of quota, returns nothing or breaks the findings format comes back as `FAILED` with the reason.

Without `--write`, each agent gets its CLI's read-only settings:

- **Codex**: its read-only sandbox, whatever profile its config sets; exec-policy rules, hooks, plugins, apps and MCP servers off.
- **Claude Code**: Read, Grep and Glob, plus WebSearch in a task (not a review; `--no-web-search` turns it off); MCP servers and hooks off.
- **Grok**: read tools and deny rules, plus web search in a task (not a review; `--no-web-search` turns it off). Outside macOS, its read-only sandbox, which can write `/tmp`, `/var/tmp` and Grok's own folder, so a repository there is refused. The job stops if Grok cannot apply its sandbox.
- **agy**: plan mode, in its sandbox.

On macOS, read-only Claude Code, Grok and agy jobs also run in a system sandbox: they write only temp folders, the keychain and their own transcripts, logs and login, never their settings, hooks, memory or code, and never the repository, its worktrees, git folders or the jobs folder. A repository that holds your home folder cannot run read-only. `--write` gives full access, with no permission prompts.

Jobs live in `~/.local/state/atlas-agents/`, one folder per repository: the prompt, the agent's output and a JSON record per job. Each new job clears finished jobs older than a day beyond the newest 50.

## Works best with

Nothing else from Atlas. It calls the agents you have installed.

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md
