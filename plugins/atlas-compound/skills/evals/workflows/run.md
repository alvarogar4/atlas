# Workflow: Run an eval

`{SKILL_DIR}` is the `evals` skill's folder. `{RUN}` and `{SCORE}` are:

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/harness/run.ts"
bun --no-env-file --config=/dev/null "{SKILL_DIR}/harness/score.ts"
```

Steps 1 to 3 come in order. For `claude plugin eval`, the same steps apply with the wrapper of `reference/plugin-eval.md`: write the budget down, pass `--max-cost-usd`, never publish.

### 1. Write the budget down

```text
trials = agents × versions × cases × repeats
smoke checks = agents × versions
```

A planning figure per trial, from short lookups in a small folder: about $0.25 to $0.45 on Claude Code with its largest model, and 15 to 90 seconds on any agent. Codex, Grok and Antigravity draw on their own plans. Long tasks cost more: use the pilot's numbers (`workflows/design.md`).

Tell the user, in one message, the number of trials, the expected cost and time, the ceiling you stop at, and the model each agent runs on. **Stop and wait.** Nothing that calls a model runs before their yes. To cut a run: `--agents claude`, a cheaper model for a first pass (`--model claude=sonnet`), `--split dev`, `--only-cases`, one repeat. Say in the result which model ran.

### 2. Check the inputs

- **The versions** (`--versions NAME=SPEC ...`): each is `ref:<git ref>`, `path:<folder>`, `installed` or `none`. A `path:` is read as it stands when the run starts, uncommitted changes included.
- **The baseline** is the first version named: `none` for "is the plugin worth having", the version that runs today for "is the change better".
- **The cases** (`--cases`): a file, or a suite name in the `ATLAS_COMPOUND_CASES` folder.
- **The workspace** (`--workspace`): every version reads the same folder and the agents can write there, so use a copy when the folder matters, and keep it out of the plugin's checkout. A results folder inside it is refused. A cases file inside it has its folder moved out for the run: keep it in a subfolder of its own. Name earlier results or an answer key in it with `--hide`.
- **The agents** (`--agents`): every prompt goes to each agent's provider, so a run with a case not marked `"private": false` must name them. With every case so marked, the default is `claude,codex,grok`. A plugin with no skill runs with `--agents claude`. Antigravity runs only when named (`--agents claude,antigravity`) and works on your real home (`reference/harness.md`): tell the user before it runs, and suggest moving an installed copy out of `~/.gemini/config/plugins/` for the run.
- **Other plugins** that would change the result, log the session or send data out: `--also-disable name@marketplace`.
- **User-level copies** of the plugin's skills load in every arm and fail the isolation gate. The run names them at its start (the folders it checks are in `reference/harness.md`): move them away first.

### 3. Launch

```bash
{RUN} --plugin pier-notes --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases pier --workspace /work/pier-vault --agents claude,codex,grok --reps 2
```

By default each case runs 2 times, 4 trials run at once and a trial is cut off after 900 seconds (`--reps`, `--parallel`, `--timeout`). `{RUN} --help` lists every flag. Run it in the background for anything beyond a few trials, and note the results folder it prints. When it hides paths, its first lines say where they are held (`<results>/hidden/`).

It starts with a smoke check per agent and version: the agent loads one skill from that version's copy and repeats its marker. A failed smoke check is the finding. That agent and version is skipped, its trials are recorded as `skipped`, and the run still ends `complete`, with the "Smoke checks" and "Infra failures" gates failed and the verdict No evidence. Do not work around it with `--skip-smoke`: read the answer in `raw/smoke/`, fix what leaked (usually an installed copy or a user-level skill with the same name) and start again.

## Watch

`progress.log` in the results folder gets a line when a trial starts and ends. `manifest.json` has the counts so far.

| Status | Means | Do |
| --- | --- | --- |
| `ok` | The stream reached the session's end | Nothing |
| `timeout` | The trial ran past `--timeout` | Raise `--timeout` if the task needs the time, then resume with `--retry-failed` |
| `quota` | The provider refused for balance or rate | Top up or wait, then resume with `--retry-failed`, once and not in a loop |
| `error` | The CLI failed, or the reason is `session` (the stream never reached its end), `isolation` (a Claude Code trial loaded another copy of the plugin, or one that was to be off), `changed` (the version's copy lost its hash during the trial) or `evidence` (an `ok` trial's record or file listing is gone) | Read the trial's `.stderr`. An `isolation` error is a setup problem, not noise |
| `skipped` | Its smoke check failed | Fix the isolation and resume |

All but `ok` are infra failures: counted, shown, and left out of the pairs.

Stop a run with one interrupt (Ctrl-C, a termination signal, or closing its terminal): it ends the trials in flight, puts everything back and marks the run `interrupted`.

## Resume

Run the same command with the same `--out`, or with `--resume <run-id>` in its place. It keeps finished trials and runs skipped ones again; add `--retry-failed` to repeat the failed ones.

A results folder holds one experiment: you may add an agent, and any other change is refused with "use a fresh results folder" (`reference/harness.md` lists what counts as a change and what else a resume reruns). Pass `--model` for every agent of a run you plan to resume: a CLI that does not name its model records `default`.

## Clean up after a crash

A run killed outright (a kill signal, a power cut) stays `running`. A stopped run whose hidden path found its place taken leaves the same work, and its last line says so. For both:

```bash
{RUN} --cleanup
```

It deletes the work area of each such run with its sign-in copies, stops the jobs it left, puts hidden paths back and marks the run `interrupted`; the next start of any run, or scoring, does the same first. When a file appeared where a hidden one belongs, it keeps both, prints the paths and exits non-zero, and a new run on that workspace stops: move the one you do not want and run it again.

Cleanup is done when a second `--cleanup` prints nothing and exits with 0. Keep the results folder until then, and copy or move one only after its run has ended and cleanup has nothing left to do: the hidden copies wait in it.

## Score

The run scores itself and writes `report.md`. Score again at any time, offline:

```bash
{SCORE} --out <results>
```

`--reparse` rebuilds the records from the saved streams. `--baseline` and `--primary` ask the same data another question, and `--report FILE` writes the answer to a new file. `--judge` adds blind judges, which call models and need the user's OK first (`workflows/judges.md`). A folder a run is using is not scored, and scoring never completes an interrupted run: resume it. Then read `workflows/decide.md`.

## What to report

The results folder, the trials by status, the model and CLI version of each agent, the cost, and the verdict line with its reason. Say what was skipped, failed or cut for budget before the verdict.
