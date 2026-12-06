# Workflow: Run an eval

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path. `{RUN}` and `{SCORE}` below are:

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py"
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/score.py"
```

For `claude plugin eval`, the same steps apply with the wrapper of `reference/plugin-eval.md`: write the budget down, pass `--max-cost-usd`, never publish.

### 1. Write the budget down

```text
trials = agents × versions × cases × repeats
smoke checks = agents × versions
```

A planning figure per trial, from short lookups in a small folder: about $0.25 to $0.45 on Claude Code with its largest model, and 15 to 90 seconds on any agent. Codex, Grok and Antigravity draw on their own plans. Long tasks cost more: use the pilot's numbers (`workflows/design.md`).

Tell the user, in one message, the number of trials, the expected cost and time, the ceiling you stop at, and the model each agent runs on. **Stop and wait.** Nothing that calls a model runs before their yes. To cut a run: `--agents claude`, a cheaper model for a first pass (`--model claude=sonnet`), `--split dev`, `--only-cases`, one repeat. Say in the result which model ran.

### 2. Check the inputs

- **The versions.** A `ref:` is read at its commit, a `path:` as the folder stands when the run starts, uncommitted changes included. Each is copied for the run. Make sure the candidate is what you mean to judge.
- **The baseline** is the first version named: `none` for "is the plugin worth having", the version that runs today for "is the change better".
- **The workspace** (`--workspace`): every version reads the same folder and the agents can write there, so use a copy when the folder matters. Keep the results folder and the cases outside it, and the workspace outside the checkout of the plugin under test.
- **Other plugins** that would change the result, log the session or send data out: `--also-disable name@marketplace`.
- **User-level copies** of the plugin's skills load in every arm and fail the isolation gate (the folders are in `reference/harness.md`). Move them away first.
- **The agents.** A plugin with no skill runs with `--agents claude`. Antigravity runs only when named (`--agents claude,antigravity`). It works on your real home: your own skills, rules and installed plugins load in every arm, its trials are saved in `~/.gemini/antigravity-cli/`, and an installed copy of the plugin under test stays on. Tell the user before it runs, and suggest moving an installed copy out of `~/.gemini/config/plugins/` for the run: it fails the isolation gate even when disabled.
- **What stays visible.** Name earlier results or an answer key in the workspace with `--hide`.

### 3. Launch

```bash
{RUN} --plugin pier-notes --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases pier --workspace /work/pier-vault --agents claude,codex,grok --reps 2
```

Run it in the background for anything beyond a few trials, and note the results folder it prints. When it hides paths, its first lines say where they are held (`<results>/hidden/`).

It starts with the smoke checks (`reference/harness.md`). **A failed smoke check is the finding.** That agent and version is skipped, its trials are recorded as `skipped`, and the run still ends `complete` with the gate failed. Do not work around it with `--skip-smoke`: read the answer in `raw/smoke/`, fix what leaked (usually an installed copy or a user-level skill with the same name) and start again.

### 4. Watch

`progress.log` in the results folder gets a line when a trial starts and when it ends. `manifest.json` has the counts so far.

| Status | Meaning | Do |
| --- | --- | --- |
| `ok` | The trial ran | Nothing |
| `timeout` | Over `--timeout` | Raise it if the task needs the time, then resume with `--retry-failed` |
| `quota` | The provider refused: no balance, or a rate limit | Top up or wait, then resume with `--retry-failed`, once and not in a loop |
| `error` | The CLI failed, or the trial loaded another copy of the plugin (reason `isolation`) | Read the trial's `.stderr`. An isolation error is a setup problem, not noise |
| `skipped` | Its smoke check failed | Fix the isolation and resume |

Stop a run with one interrupt (Ctrl-C, a termination signal, or closing its terminal): it ends the trials in flight, puts everything back and marks the run `interrupted`.

### 5. Resume

Run the same command with the same `--out`, or with `--resume <run-id>` in its place. Finished trials stay, `--retry-failed` repeats the failed ones, and you may add an agent. Any other difference is refused with "use a fresh results folder" (`reference/harness.md`).

### 6. Clean up after a crash

After a run that was killed outright (a kill signal, a power cut):

```bash
{RUN} --cleanup
```

It deletes the work area of every killed run with its sign-in copies, puts hidden paths back and marks the run `interrupted`. The next start of any run does the same first. When a file appeared where a hidden one belongs, it keeps both, prints the paths and exits non-zero: move the one you do not want and run it again. Until then, a new run on that workspace stops. Then check that the workspace has its files back, that a second `--cleanup` prints nothing and exits with 0, and that the work area under the cache folder is gone.

### 7. Score

The run scores itself and writes `report.md`. Score again at any time, offline:

```bash
{SCORE} --out <results>
```

`--reparse` rebuilds the records from the saved streams. `--baseline` and `--primary` ask the same data another question. `--judge` adds blind judges, which call models and need the user's OK first (`workflows/decide.md`). A folder a run is using is not scored, and scoring never completes an interrupted run: resume it. Then read `workflows/decide.md`.

## What to report

The results folder, the trials by status, the model and CLI version of each agent, the cost, and the verdict line with its reason. Say what was skipped, failed or cut for budget before the verdict.
