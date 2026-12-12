# Workflow: Run an eval

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path. `{RUN}` and `{SCORE}` are:

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/harness/run.ts"
bun --no-env-file --config=/dev/null "{SKILL_DIR}/harness/score.ts"
```

`claude plugin eval` follows the same steps through the wrapper of `reference/plugin-eval.md`: a budget, `--max-cost-usd`, never published.

### 1. Write the budget down

Trials are agents × versions × cases × repeats, plus one smoke check per agent and version. For short lookups, plan on $0.15 to $0.45 a trial on Claude Code with the default `opus` model (Opus 5.5, measured in December 2026) and 15 to 90 seconds on any agent; the other agents draw on their own plans, and long tasks take the pilot's numbers (`workflows/design.md`).

Tell the user, in one message, the trials, the expected cost and time, the ceiling you stop at, and each agent's model. **Stop and wait.** To cut a run: fewer agents, a cheaper model for a first pass (`--model claude=sonnet`), `--split dev`, `--only-cases`, one repeat.

### 2. Check the inputs

- **Versions.** A `path:` is read as it stands at the start, uncommitted changes included. The first is the baseline: `none` for "is the plugin worth having", what runs today for "is the change better".
- **Workspace.** Every version shares it and the agents can write there: use a copy, and `--hide` earlier results or an answer key in it.
- **What else loads.** Switch off other plugins that would change the result, log the session or send data out (`--also-disable`). Move user-level copies of the plugin's skills away: they fail the isolation gate.
- **Agents.** A plugin with no skill runs with `--agents claude`. Antigravity works on your real home: tell the user first, and suggest moving an installed copy out of `~/.gemini/config/plugins/`.

### 3. Launch

```bash
{RUN} --plugin pier-notes --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases pier --workspace /work/pier-vault --agents claude,codex,grok --reps 2
```

`--help` lists every flag; defaults are 2 repeats, 4 trials at once, 900 seconds a trial and `opus` on Claude Code. Run more than a few trials in the background and note the results folder it prints.

**A failed smoke check is the finding.** That agent and version is skipped. Never work around it with `--skip-smoke`: read `raw/smoke/`, fix what leaked (usually an installed copy or a user-level skill of the same name) and start again.

### 4. Watch and resume

`progress.log` in the results folder logs each trial; `manifest.json` has the counts.

| Status | Do |
| --- | --- |
| `ok` | Nothing |
| `timeout` | Raise `--timeout` if the task needs it, then resume with `--retry-failed` |
| `quota` | Top up or wait, then resume with `--retry-failed`, once and not in a loop |
| `error` | Read the trial's `.stderr`. Reason `isolation` (another copy of the plugin loaded) is a setup problem, not noise; `session` means the stream never reached the session's end |
| `skipped` | Fix the isolation and resume |

To resume, run the same command with the same `--out` (or `--resume <run-id>`), plus `--retry-failed` for failed trials; only an added agent fits the same folder. One interrupt (Ctrl-C, closing the terminal) stops a run cleanly as `interrupted`.

### 5. Clean up after a crash

After a run killed outright, run `{RUN} --cleanup` (any new run does it first): it deletes the work area, puts hidden paths back and marks the run `interrupted`. When a file appeared where a hidden one belongs, it keeps both, prints the paths and exits non-zero: move the one you do not want and run it again until it prints nothing and exits 0.

### 6. Score

The run scores itself into `report.md`. `{SCORE} --out <results>` scores again offline: `--reparse` rebuilds the records, `--baseline` and `--primary` ask another question, and `--judge` adds blind judges, paid and only with the user's OK. Scoring never completes an interrupted run: resume it. Then follow `workflows/decide.md`.

