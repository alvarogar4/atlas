---
name: agents
description: Runs a code review, an adversarial review or a task on another coding agent (Codex, Claude Code, Grok or agy), several at once and in the background. Use for "ask Codex to review this", "adversarial review of the branch", "hand this task to Grok", "is the Codex review done". Not for marketing drafts (content-review).
---

# Agents

**Brain level: none.** Do not load `second-brain` for it.

Run `bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/agents.mjs" <command> [options]`. Its flags keep the repository's Bun settings out; `help` prints every option. If `${CLAUDE_SKILL_DIR}` is still a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Run it outside any sandbox: it needs the network and writes its jobs outside the repository.

## Commands

- `review`: the working tree when it has changes, otherwise the branch against its base (`--base`). `--scope branch` for a branch or a PR. Codex without focus text runs its own reviewer.
- `adversarial-review`: tries to break the change.
- `task <prompt>`, or `--prompt-file <file>`. `--resume <session>` or `--resume-last` continues a session.
- `status [--wait]`, `result`, `cancel <ids>`: without ids, `status --wait` and `result` take the repository's last batch, which can be another session's: pass ids. `cancel` stops a job and its agent.
- `setup`, `models`: each agent's CLI version, login and quota where shown; the models it offers.

## Options

- `--agent codex,claude,grok,agy`: default `codex`; pick one other than yourself. `--cwd <dir>` works on another repository; pass it to `status`, `result` and `cancel` too.
- `--focus "<risk>"`, repeatable: one job per focus and agent. A review that matters gets one focus per risk, on two agents.
- `--model`, `--effort`: that agent's own names (`models`). `--model` takes one agent.
- `--write`: full access, no permission prompts. Without it, and always for reviews, the agent gets its CLI's read-only settings, and agy works in plan mode, so a task can come back as a plan. Outside macOS, Grok resumes a session only with the `--write` setting it started with.
- `--no-web-search`: Grok and Claude Code, a task without web search. Otherwise their tasks keep it, read-only included; their reviews never have it.
- `--timeout <minutes>`: how long the job may run (default 90), or how long `status --wait` waits (default 120).

Start anything slower than a quick question with `--background`. Then repeat `status --wait --timeout 8 <ids>` while it exits 1, giving each call a shell timeout above 8 minutes so your shell does not cut the wait short, and read them with `result <ids>`.

## Reading a result

`FAILED` and `CANCELLED` are never a pass. On `quota` or `auth`, run it on another agent. Findings are another model's claims: check each against the code and give the user your verdict on each.
