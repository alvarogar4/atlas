---
name: agents
description: Runs a code review, an adversarial review or a task on another coding agent (Codex, Claude Code, Grok or agy), several at once and in the background. Use for "ask Codex to review this", "adversarial review of the branch", "hand this task to Grok", "is the Codex review done". Not for marketing drafts (content-review) or questions about the agents themselves, such as how they differ or which is better.
---

# Agents

**Brain level: none.** Do not load `second-brain` for it.

Run `bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/agents.mjs" <command> [options]`, flags included so the repository's Bun settings stay out; `help` lists every option. Where `${CLAUDE_SKILL_DIR}` is not filled in, use this SKILL.md's folder. Run it outside any sandbox: it needs the network and writes its jobs outside the repository.

## Commands

- `review`: the working tree when it has changes, otherwise the branch against its base (`--base`); `--scope branch` for a branch or a PR. Codex without focus text runs its own reviewer.
- `adversarial-review`: tries to break the change.
- `task <prompt>` or `--prompt-file <file>`; `--resume <session>` or `--resume-last` continues a session.
- `status [--wait]`, `result`, `cancel <ids>`. Without ids, `status --wait` and `result` take the repository's last batch, which can be another session's: pass ids.
- `setup`, `models`: each agent's CLI version, login and quota; the models it offers.

## Options

- `--agent codex,claude,grok,agy`: default `codex`; pick one other than yourself. `--cwd <dir>` works on another repository; pass it to `status`, `result` and `cancel` too.
- `--focus "<risk>"`, repeatable: one job per focus and agent. A review that matters gets one focus per risk, on two agents.
- `--model`, `--effort`: the agent's own names (`models`); `--model` takes one agent.
- `--write`: full access, no permission prompts. Without it, and always for reviews, the agent runs read-only and agy in plan mode, so a task can come back as a plan. Outside macOS, Grok resumes a session only with the `--write` setting it started with.
- `--no-web-search`: a Grok or Claude Code task without web search, which their tasks otherwise keep, read-only included. Reviews never have it.
- `--timeout <minutes>`: the job's limit (default 90), or how long `status --wait` waits (default 120).

Start anything slower than a quick question with `--background`. Repeat `status --wait --timeout 8 <ids>` while it exits 1, each call with a shell timeout above 8 minutes, then read them with `result <ids>`.

## Reading a result

`FAILED` and `CANCELLED` are never a pass. On `quota` or `auth`, run it on another agent. Findings are another model's claims: check each against the code and give the user your verdict on each.
