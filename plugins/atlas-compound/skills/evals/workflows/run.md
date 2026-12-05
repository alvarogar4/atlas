# Workflow: Run an eval

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `workflows/` folder. That skill's SKILL.md gives the real path.

**Purpose**: launch a run that costs what you said it would, tests the version you meant to test, and leaves the computer as it found it.

Every command below starts with one of the two tools, written `{RUN}` and `{SCORE}`:

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/harness/run.py"
uv run --no-project --quiet python -I "{SKILL_DIR}/harness/score.py"
```

For a run with `claude plugin eval`, the same steps apply with the wrapper in `reference/plugin-eval.md`: write the budget down, pass `--max-cost-usd`, never publish.

## Steps

### 1. Write the budget down

Count before you launch:

```text
trials = agents × versions × cases × repeats
smoke checks = agents × versions
```

A planning figure per trial, from short lookups in a small folder: about $0.25 to $0.45 on Claude Code with its largest model and 15 to 90 seconds on any of the three. Codex and Grok draw on their own plans. Long tasks cost more: run the pilot from `workflows/design.md` and use its numbers.

Tell the user, in one message: the number of trials, the expected cost and time, the ceiling you will stop at, and the model each agent runs on. **Stop and wait** for a yes. Nothing that calls a model runs before it.

Ways to cut a run: fewer agents (`--agents claude`), a cheaper model for a first pass (`--model claude=sonnet`), one split (`--split dev`), some cases (`--only-cases`), one repeat. Say in the result which model ran.

### 2. Check the inputs

- **The versions.** A `ref:` is read at its commit, a `path:` as the folder stands now, uncommitted changes included. Make sure the candidate is what you mean to judge.
- **The baseline.** The first version named is the baseline. For "is the plugin worth having", make it `none`. For "is the change better", make it the version that runs today.
- **The workspace.** If the cases need a folder to work on, pass `--workspace`. The agents can write there: use a copy when the folder matters. Keep the results folder and the cases outside it. A cases file inside it is moved out for the run and put back after.
- **Other plugins.** A plugin that would change the result, log the session or send data out goes in `--also-disable name@marketplace`.
- **What stays visible.** Read "Where isolation stops" in `reference/harness.md` once. If the workspace holds earlier results or an answer key, name them with `--hide`.

### 3. Launch

```bash
{RUN} --plugin pier-notes --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases pier --workspace /work/pier-vault --agents claude,codex,grok --reps 2
```

Run it in the background for anything beyond a few trials, and note the results folder it prints.

The run starts with the smoke checks. Each agent, on each version, must load one skill of the plugin from the version under test and from nowhere else, and on `none` must find no such skill. **A failed smoke check is the finding.** That agent and version is skipped. Do not work around it with `--skip-smoke`: read the answer in `raw/smoke/`, fix what leaked (usually an installed copy or a user-level skill with the same name) and start again.

### 4. Watch

`progress.log` in the results folder gets a line when a trial starts and when it ends, with its status. `manifest.json` has the counts so far.

| Status | Meaning | What to do |
| --- | --- | --- |
| `ok` | The trial ran | Nothing |
| `timeout` | Over `--timeout` | Raise it if the task needs the time, then resume with `--retry-failed` |
| `quota` | The provider refused: no balance, or a rate limit | Top up or wait, then resume with `--retry-failed`. Retry once, not in a loop |
| `error` | The CLI failed, or the trial loaded another copy of the plugin (reason `isolation`) | Read the trial's `.stderr`. An isolation error is a setup problem, not noise |
| `skipped` | Its smoke check failed | Fix the isolation and resume |

Stop the run with one interrupt (Ctrl-C, or a termination signal to the runner). It ends the trials in flight, puts everything back and marks the run `interrupted`.

### 5. Resume

Run the same command again with the same `--out`, or with `--resume <run-id>` in place of `--out`. Finished trials are kept. Add `--retry-failed` to repeat the failed ones. A resume with other inputs is refused: a changed cases file, version or model means a new results folder, because trials from two different experiments do not belong in one table.

### 6. Clean up after a crash

A run that was killed outright (a kill signal, a power cut) cannot put things back. Until something does, a test folder is still trusted in Grok, a copy of the Codex credentials sits in the work area, and hidden paths are still out of the workspace.

```bash
{RUN} --cleanup
```

That undoes every registered run and marks each `interrupted`. The next start of any run does the same on its own. If it reports a conflict (a file appeared where a hidden one belongs), it keeps both copies and prints the paths: move the newer one away and run `{RUN} --cleanup --out <results>` again.

After a run that ended badly, check three things: the workspace has its files back, a second `--cleanup` prints no warning, and the work area under the cache folder is gone.

### 7. Score

The run scores itself when it ends and writes `report.md`. Score again at any time, offline:

```bash
{SCORE} --out <results>
```

`--reparse` rebuilds the records from the saved streams, `--baseline` and `--primary` ask the same data another question, and `--judge` adds two blind judges as a second opinion that never changes the verdict (it calls models: it belongs in the budget).

Then read `workflows/decide.md`.

## What to report

The results folder, the number of trials by status, what ran on which model and CLI version, the cost, and the verdict line with its reason. If anything was skipped, failed or cut for budget, say it before the verdict.
