---
name: agents
description: Runs a code review, an adversarial review or a task on another coding agent (Codex, Claude Code, Grok or agy), several at once and in the background, and waits for, reads or cancels those jobs. Use for "ask Codex to review this", "adversarial review of the branch", "get a second opinion from Grok", "hand this task to Codex", "is the Codex review done", "what did Grok find", "which models can Codex use". Not for marketing drafts (content-review).
---

# Agents

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it.

Run `bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/agents.mjs" <command> [options]`: the two flags keep the repository's own Bun settings from running. If `${CLAUDE_SKILL_DIR}` is still a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. It needs Bun and the CLI of each agent you call, logged in. It uses the network and keeps its jobs outside the repository, so a sandboxed agent runs it with the sandbox off.

## Commands

| Command | What it does |
| --- | --- |
| `review` | Reviews the change: the working tree when it has changes (new files count), otherwise the branch against its base. For a branch or a PR, pass `--scope branch`. Codex without focus text uses its own reviewer |
| `adversarial-review` | Tries to break the change: assumptions, failure paths, concurrency, the design |
| `task <prompt>` | Any other work. Read-only unless you pass `--write` |
| `status [job...] [--wait]`, `result [job...]` | `status` lists the last 10 jobs (`--all` for every one). `status --wait` and `result` take the ids you pass, or else the repository's last batch, which can be another session's: pass the ids the launch printed |
| `cancel <job...>` | Stops a job and its agent |
| `setup`, `models` | Each agent's CLI version and login (and quota where the CLI shows it); the models each one offers |

Options:

- `--agent codex,claude,grok,agy`: one or several. Default `codex`; pick one other than yourself.
- `--focus "<risk>"`, repeatable: one job per focus and agent, all in parallel. Text after the command counts as one focus.
- `--base <ref>`, `--scope auto|working-tree|branch`.
- `--model`, `--effort`: passed as written, so use names that agent knows (`models`). `--model` takes a single agent. Unset, they come from `ATLAS_AGENTS_<AGENT>_<REVIEW|TASK>_MODEL` and `_EFFORT` in `~/.config/atlas/.env`, then from the agent's own config.
- `--write`: full access and no permission prompts. Without it the agent can only read. Reviews always read only.
- `--resume <session>`, `--resume-last`. `--prompt-file <file>` for a long prompt.
- `--background`. `--timeout <minutes>`: the job's limit (default 90), or how long `status --wait` waits (default 120). `--cwd <dir>`.

## How to run it

1. **Anything slower than a quick question** starts with `--background`. Then run `status --wait --timeout 8 <ids>` again while it exits 1 (still running), so your shell's own time limit never cuts the wait, and read them with `result <ids>`. A job keeps running if the shell that started it stops.
2. **A review that matters** gets one focus per risk, on two agents: `adversarial-review --scope branch --agent codex,claude --focus "data loss on retry" --focus "permission checks"`.

## Reading a result

Each result opens with its status (`[DONE]`, `[FAILED]`, `[CANCELLED]`, `[RUNNING]`), then the model and effort ("requested" or "from config" when the agent does not report them), the CLI version, the time taken and the session when there is one, with the command that opens it.

- `FAILED` and `CANCELLED` are never a pass: the line under the header says why. On `quota` or `auth`, run it on another agent.
- Findings are another model's claims. Check each one against the code, and give the user the findings with your verdict on each.
- agy without `--write` runs in plan mode, so a task can come back as a plan.
