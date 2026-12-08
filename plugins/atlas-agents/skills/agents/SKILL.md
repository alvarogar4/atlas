---
name: agents
description: Runs a code review, an adversarial review or a task on another coding agent (Codex, Claude Code, Grok or agy), several at once and in the background. Use for "ask Codex to review this", "adversarial review of the branch", "hand this task to Grok", "is the Codex review done". Not for marketing drafts (content-review).
---

# Agents

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it.

Run `bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/agents.mjs" <command> [options]`, flags included, so the repository's Bun settings never load. If `${CLAUDE_SKILL_DIR}` is still a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. It needs network access and writes its jobs outside the repository: in a sandbox, run it with the sandbox off.

The runtime also runs eval trials and judge votes for `atlas-compound`. Use `agy` or its alias `antigravity` for Antigravity.

## Commands

| Command | What it does |
| --- | --- |
| `review` | The working tree when it has changes, otherwise the branch against its base. For a branch or a PR, pass `--scope branch`. Codex without focus text uses its own reviewer |
| `adversarial-review` | Tries to break the change: assumptions, failure paths, concurrency, the design |
| `task <prompt>` | Any other work |
| `status [job...] [--wait]`, `result [job...]` | `status --wait` and `result` take the ids you pass, else the repository's last batch, which can be another session's: pass ids |
| `cancel <job...>` | Stops a job and its agent |
| `setup`, `models` | Each agent's CLI version, login and quota where shown; the models each offers |

Options:

- `--agent codex,claude,grok,agy`: one or several. Default `codex`; pick one other than yourself.
- `--focus "<risk>"`, repeatable: one job per focus and agent, in parallel.
- `--base <ref>`, `--scope auto|working-tree|branch`.
- `--model`, `--effort`: passed as written, so use that agent's names (`models`). `--model` takes one agent. Unset, the agent's own config decides.
- `--write`: full access, no permission prompts. Without it, and always for reviews, the agent gets its CLI's read-only settings and, on macOS, a sandbox that lets it write only temp folders and its own transcripts and logs, never the repository.
- Tasks only: `--resume <session>`, `--resume-last`, `--prompt-file <file>`. Outside macOS, Grok resumes a session only with the same `--write` setting it started with.
- `--background`, `--cwd <dir>`. `--timeout <minutes>`: the job's limit (default 90), or how long `status --wait` waits (default 120).

## How to run it

1. **Anything slower than a quick question** starts with `--background`. Then repeat `status --wait --timeout 8 <ids>` while it exits 1, so your shell's time limit never cuts the wait, and read them with `result <ids>`.
2. **A review that matters** gets one focus per risk, on two agents: `adversarial-review --scope branch --agent codex,claude --focus "data loss on retry" --focus "permission checks"`.

## Reading a result

- `FAILED` and `CANCELLED` are never a pass: the line under the header says why. On `quota` or `auth`, run it on another agent.
- Findings are another model's claims. Check each against the code and give the user your verdict on each.
- Read-only agy runs in plan mode, so a task can come back as a plan.
