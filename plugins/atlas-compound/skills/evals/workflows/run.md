# Workflow: Run an eval

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `workflows/` folder. That skill's SKILL.md gives the real path.

**Purpose**: launch a run that costs what you said it would, tests the version you meant to test, and leaves the computer as it found it.

Every command below starts with one of the two tools, written `{RUN}` and `{SCORE}`:

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py"
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/score.py"
```

For a run with `claude plugin eval`, the same steps apply with the wrapper in `reference/plugin-eval.md`: write the budget down, pass `--max-cost-usd`, never publish.

## Steps

### 1. Write the budget down

Count before you launch:

```text
trials = agents × versions × cases × repeats
smoke checks = agents × versions
```

A planning figure per trial, from short lookups in a small folder: about $0.25 to $0.45 on Claude Code with its largest model and 15 to 90 seconds on any of the three. Codex, Grok and Antigravity draw on their own plans. Long tasks cost more: run the pilot from `workflows/design.md`, after the user's yes on its own budget, and use its numbers.

Tell the user, in one message: the number of trials, the expected cost and time, the ceiling you will stop at, and the model each agent runs on. **Stop and wait** for a yes. Nothing that calls a model runs before it.

Ways to cut a run: fewer agents (`--agents claude`), a cheaper model for a first pass (`--model claude=sonnet`), one split (`--split dev`), some cases (`--only-cases`), one repeat. Say in the result which model ran.

### 2. Check the inputs

- **The versions.** A `ref:` is read at its commit, a `path:` as the folder stands when the run starts, uncommitted changes included. Each one is copied for the run, so later edits to the folder do not reach the trials. Make sure the candidate is what you mean to judge.
- **The baseline.** The first version named is the baseline. For "is the plugin worth having", make it `none`. For "is the change better", make it the version that runs today.
- **The workspace.** If the cases need a folder to work on, pass `--workspace`. All versions read the same folder, and the agents can write there: use a copy when the folder matters. Keep the results folder and the cases outside it, and keep the workspace outside the checkout of the plugin under test (a run with either inside is refused). A cases file inside it is moved out for the run and put back after.
- **Other plugins.** A plugin that would change the result, log the session or send data out goes in `--also-disable name@marketplace`.
- **Copies of the plugin's skills.** A skill of the plugin that also sits in `~/.claude/skills`, `~/.agents/skills` or `~/.codex/skills` (with Antigravity also `~/.gemini/config/skills`, `~/.gemini/skills`, `~/.gemini/antigravity-cli/skills` or an installed Antigravity plugin) loads in every arm. The run warns and its isolation gate fails: move the copy away first.
- **The agents.** Codex, Grok and Antigravity load a plugin's skills and nothing else. A plugin that has no skill (commands, hooks or agents only) runs with `--agents claude`. Antigravity runs only when named (`--agents claude,antigravity`): it works on your real home, so your own skills, rules and installed plugins load in every arm, its trials are saved in `~/.gemini/antigravity-cli/`, and an installed copy of the plugin under test stays on. Tell the user before it runs. An installed copy of the plugin's skills in `~/.gemini/config/plugins/` fails the isolation gate even when it is disabled: suggest moving it away for the run.
- **What stays visible.** Read "Where isolation stops" in `reference/harness.md` once. If the workspace holds earlier results or an answer key, name them with `--hide`.

### 3. Launch

```bash
{RUN} --plugin pier-notes --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases pier --workspace /work/pier-vault --agents claude,codex,grok --reps 2
```

Run it in the background for anything beyond a few trials, and note the results folder it prints. Every new run gets a folder of its own. When the run hides paths of the workspace, its first lines say where they are held (`<results>/hidden/`).

The run starts with the smoke checks. Each agent, on each version, must load one skill of the plugin from the version under test and from nowhere else, and on `none` must find no such skill. A plugin with no skill is checked in Claude Code by the CLI's own plugin list. **A failed smoke check is the finding.** That agent and version is skipped: its trials are recorded as `skipped`, and the run still ends `complete`, with the gate failed. Do not work around it with `--skip-smoke`: read the answer in `raw/smoke/`, fix what leaked (usually an installed copy or a user-level skill with the same name) and start again.

### 4. Watch

`progress.log` in the results folder gets a line when a trial starts and when it ends, with its status. `manifest.json` has the counts so far.

| Status | Meaning | What to do |
| --- | --- | --- |
| `ok` | The trial ran | Nothing |
| `timeout` | Over `--timeout` | Raise it if the task needs the time, then resume with `--retry-failed` |
| `quota` | The provider refused: no balance, or a rate limit | Top up or wait, then resume with `--retry-failed`. Retry once, not in a loop |
| `error` | The CLI failed, or the trial loaded another copy of the plugin (reason `isolation`) | Read the trial's `.stderr`. An isolation error is a setup problem, not noise |
| `skipped` | Its smoke check failed | Fix the isolation and resume |

Stop the run with one interrupt (Ctrl-C, a termination signal to the runner, or closing its terminal). It ends the trials in flight, puts everything back and marks the run `interrupted`.

### 5. Resume

Run the same command again with the same `--out`, or with `--resume <run-id>` in place of `--out`. Finished trials are kept. Add `--retry-failed` to repeat the failed ones. You may add an agent. A resume with any other difference is refused with "use a fresh results folder": the cases file, the selected cases, the split, the repeats, the versions, a model, a CLI version or the machine. Trials from two different experiments do not belong in one table.

### 6. Clean up after a crash

A run that was killed outright (a kill signal, a power cut) cannot put things back. Until something does, copies of the Codex and Grok sign-in files sit in the work area, and hidden paths are still out of the workspace.

```bash
{RUN} --cleanup
```

That undoes every registered run, lists what each one still held, and marks each `interrupted`. The next start of any run does the same on its own, before anything else. It exits non-zero when a run could not be undone:

- **An agent of the killed run is still running.** Nothing is restored under it. The message names the process: stop it (`kill <pid>`), then run `--cleanup` again. The harness never stops a process itself.
- **A conflict** (a file appeared where a hidden one belongs). It keeps both copies and prints the paths: move the one you do not want away and run `{RUN} --cleanup --out <results>` again.

Until it is resolved, a new run on the same workspace stops.

After a run that ended badly, check three things: the workspace has its files back, a second `--cleanup` prints nothing and exits with 0, and the work area under the cache folder is gone.

### 7. Score

The run scores itself when it ends and writes `report.md`. Score again at any time, offline:

```bash
{SCORE} --out <results>
```

`--reparse` rebuilds the records from the saved streams, `--baseline` and `--primary` ask the same data another question, and `--judge` adds two blind judges as a second opinion that never changes the verdict (it calls models and sends them the tasks, the expected answers, both answers and the tool calls' text, for the cases marked `"private": false` and no other: it belongs in the budget, and `workflows/decide.md` says what to ask the user first). Scoring a folder that a run is using is refused, and scoring never completes an interrupted run: resume it.

Then read `workflows/decide.md`.

## What to report

The results folder, the number of trials by status, what ran on which model and CLI version, the cost, and the verdict line with its reason. If anything was skipped, failed or cut for budget, say it before the verdict.
