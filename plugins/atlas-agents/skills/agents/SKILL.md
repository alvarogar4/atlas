---
name: agents
description: Runs a code review, an adversarial review or a task on another coding agent (Codex, Claude Code, Grok or Antigravity) from any of them, several at once and in the background, and reports each result with the model, effort and session it used. Use for "ask Codex to review this", "adversarial review of the branch", "get a second opinion from Grok", "hand this task to Codex", "run it on agy too", "is Codex logged in", "which models can Codex use". Not for marketing drafts (content-review).
---

# Agents

Calls another coding agent headless. Each call is a job: one process per agent that ends with the answer or at its time limit, so nothing stays running.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it.

Run `bun "${CLAUDE_SKILL_DIR}/tools/agents.mjs" <command> [options]`. If `${CLAUDE_SKILL_DIR}` is still a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. It needs Bun and the CLI of each agent you call (`codex`, `claude`, `grok`, `agy`), logged in. It uses the network and keeps its jobs outside the repository, so a sandboxed agent runs it with the sandbox off.

## Commands

| Command | What it does |
| --- | --- |
| `review` | Reviews the change: the working tree when it has changes, otherwise the branch against its base. Codex without focus text uses its own reviewer |
| `adversarial-review` | Tries to break the change: assumptions, failure paths, concurrency, the design itself |
| `task <prompt>` | Hands over any other work. Read-only unless you pass `--write` |
| `status [job...] [--wait]` | Lists this workspace's jobs. `--wait` blocks until they finish (no ids: the last batch) |
| `result [job...]` | Prints the results (no ids: the last batch) |
| `cancel <job...>` | Stops a job and its agent |
| `setup`, `models` | Install, login and quota of each agent; the models each one offers |

Options:

- `--agent codex,claude,grok,agy`: one or several, comma-separated. Default `codex`.
- `--focus "<risk>"`, repeatable: one review per focus and agent, all in parallel. Plain text after the command works as one focus.
- `--base <ref>`, `--scope auto|working-tree|branch`: what a review covers.
- `--model`, `--effort`: passed to the agent as written. Unset, they come from `ATLAS_AGENTS_<AGENT>_<REVIEW|TASK>_MODEL` and `_EFFORT` (the environment, then `~/.config/atlas/.env`), then from the agent's own config.
- `--write`: the agent may change files and run anything, with no permission prompts. Without it the agent can only read: reviews always run that way.
- `--resume <session>`, `--resume-last`: continue an earlier task's session.
- `--background`, `--timeout <minutes>` (default 90), `--cwd <dir>`, `--prompt-file <file>`.

## How to run it

1. **Anything slower than a quick question** runs with `--background`, then `status --wait` and `result`. If your shell stops a foreground call, the job keeps running: read it with `status` and `result`.
2. **One job per risk.** For a review that matters, name each angle: `adversarial-review --agent codex,claude --focus "data loss on retry" --focus "permission checks"`. Two models find different problems.
3. **A long or multi-line prompt** goes in a file with `--prompt-file`.
4. **Before choosing a model**, run `models`. Before a long batch, `setup` shows logins and the quota where the CLI reports it.

## Reading a result

Each result opens with `[DONE]` or `[FAILED]`, then the agent, model, effort, CLI version, time taken and the session, with the command that opens it.

- `FAILED` is never a pass. Its reason says what happened: `quota`, `auth`, `timeout`, `empty`, `unreadable`, `worker-died`. Tell the user, then retry or run the review on another agent.
- Findings are another model's claims. Check each one against the code before you act on it, and give the user the findings with your own verdict on each.
- agy without `--write` runs in plan mode, so a task can come back as a plan instead of an answer.
