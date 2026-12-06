# The harness

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

`run.py` runs the same cases on several versions of one plugin, in several agents, and puts back everything it changed on the computer. `score.py` scores, `plugin_eval.py` wraps `claude plugin eval`, and `selftest.py` checks all of it with no model call and no network.

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py" --plugin pier-notes \
  --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases /work/private-cases/pier.json --workspace /work/pier-vault \
  --agents claude,codex,grok --reps 2
```

## Versions

`--versions` takes one or more `NAME=SPEC`, separated by spaces or commas. The first is the baseline unless `--baseline` names another.

| Spec | What it is | How it is read |
| --- | --- | --- |
| `ref:<git ref>`, or a bare `<git ref>` | The plugin at a commit of its source checkout | `git archive` of that commit into the work area. No worktree, no checkout |
| `path:<folder>` | A plugin folder, as it stands when the run starts | Copied without `.git` and `.local/`, a link as the content it points at (one into `.local/`, the results folder or a hidden path is left out). Its commit and whether it has uncommitted changes are recorded. A `plugin.json` that names another plugin is refused |
| `installed` or `installed:<name>@<marketplace>` | The copy Claude Code has installed | Copied the same way from its install path in Claude Code's list of installed plugins |
| `none` | No plugin at all | The baseline that shows what the plugin is worth |

The agents get the copy, and its hash is taken there: a trial cannot write into your plugin folder, and a copy that changes during the run fails "Versions unchanged". Where the plugin sits in a commit comes from that commit's `.claude-plugin/marketplace.json`, so a plugin that moved is still found, or from a `.claude-plugin/plugin.json` at the root of a repository that is one plugin. Its skills are in `skills/` and in the folders `plugin.json` names under `skills`. A `ref:` is read from the checkout the Atlas config lists (`ATLAS_COMPOUND_REPO`) or from `--repo` (a bare repository works), which also serves a plugin from another marketplace.

## Flags of `run.py`

| Flag | Meaning |
| --- | --- |
| `--plugin NAME` | The plugin under test. Required |
| `--versions NAME=SPEC ...` | The versions. Required. `--refs` is the old name |
| `--cases FILE` or `--cases SUITE` | A cases file, or a suite name in the `ATLAS_COMPOUND_CASES` folder. Required |
| `--workspace FOLDER` | The folder the agents work on. Without it, each trial runs in an empty folder |
| `--repo FOLDER` | The source checkout for `ref:` versions. Default: the configured one |
| `--agents claude,codex,grok` | Each agent sends every prompt to its provider, so a run with a case not marked `"private": false` must name them (a resume runs the agents the run named). The default, only when every case is marked `false`, is these three. `antigravity` (or `agy`) runs only when named. `opus` is an old name for `claude` |
| `--model AGENT=MODEL` | Such as `claude=sonnet` or `antigravity=gemini-4-hydrogen-medium`. Default: `opus` for Claude Code, each CLI's own default for the others |
| `--reps N` | Repeats of each case. Default 2 |
| `--parallel N` | Trials at once. Default 4 |
| `--timeout SECONDS` | Per trial. Default 900 |
| `--out FOLDER` | The results folder (default under "Results"). Keep it where git ignores it: transcripts hold what the agents read |
| `--resume RUN_ID` | Continue that run in the default results folder |
| `--retry-failed` | On a resume, run the failed trials again |
| `--only-cases c01,c03` | These cases only |
| `--split dev` | One split only |
| `--smoke-skill NAME` | The skill the smoke check loads. Default: the first skill of the first version that has one |
| `--skip-smoke` | No smoke check. Its gate then shows as failed |
| `--hide PATH ...` | Paths inside the workspace to move out of sight for the run |
| `--also-disable ID,ID` | Other installed plugins to switch off for the run, as `name@marketplace` |
| `--baseline NAME` | The version the others are compared with. Default: the first |
| `--primary AGENT` | The agent the verdict is for. Default: the first |
| `--cleanup` | Undo what killed runs left, then stop. With `--out`, that run too, when the folder is a run of this harness. Any other folder is refused. Exits non-zero when a hidden path could not be put back |

`score.py` takes `--out` (required), `--cases`, `--workspace`, `--baseline`, `--primary`, `--reparse` (rebuild the records from the saved streams), `--judge` (`workflows/decide.md`) and `--report FILE` (a new file). It does not score a folder that a run is using.

## Trials and isolation

A trial is one agent, one version, one case and one repeat, in a fresh working folder of its own with the case's `files`, erased when it ends. The runner sends `prompt_prefix + prompt + prompt_suffix` and keeps the stream, the arrival time of every line, stderr, the parsed record (answer, tool calls, usage, cost), a listing of the files left, the model that answered and the machine. A trial is `ok` only when its stream shows the session reached its end, otherwise it is an `error` with the reason `session`. For each agent, case and repeat the versions run back to back, so a pair shares the same machine load and provider speed.

Only the plugin under test is controlled. Your other plugins, user-level skills, MCP servers, connectors and instruction files (`CLAUDE.md`, `AGENTS.md`) load in every arm alike: switch a plugin off with `--also-disable`. Each version gets a test folder in the work area (a Git repository of its own), and each trial a subfolder of it.

| Agent | The version under test | The installed copy, and the rest |
| --- | --- | --- |
| Claude Code | `--plugin-dir <version's folder>`: skills, commands, agents, hooks and MCP servers all load | Every installed id of the plugin is switched off by the run's `--settings`, and your settings file is not edited. No session is saved, auto memory is off, and `--add-dir` gives the workspace |
| Codex | The version's skills, linked into the test folder's `.agents/skills/` | Switched off in a Codex home of its own per trial and smoke check: a copy of your config, credentials and `AGENTS.md`, deleted when it ends and first on every cleanup. Your own Codex home is never written |
| Grok | The version's skills, linked into the test folder's `.grok/skills/` | Switched off by name and id (Grok also loads Claude Code's plugins) in a `GROK_HOME` of its own per trial and smoke check: copies of your config, sign-in and `AGENTS.md`, and a trust file for the test folder only, deleted the same way. `--no-memory` |
| Antigravity | The version's skills copied into the trial folder's `.agents/skills/`, and the plugin into `.agents/plugins/<plugin>` | Left on, on your own home: only checked for copies of the plugin's skills. `agy -p <prompt> --output-format stream-json`, in its default mode |

Codex, Grok and Antigravity get the plugin's skills only. A suite about a hook or a command says something about Claude Code alone, and a plugin with no skill needs `--agents claude`. Read an Antigravity result as a signal next to the other agents, not as a clean comparison. `--also-disable` works in Claude Code, Codex and Grok. For Antigravity, move the plugin out of `~/.gemini/config/plugins/` for the run, or at least run `agy plugin disable <name>`.

No trial, smoke check or judge gets your telemetry switches or any `OTEL_*` variable, and Claude Code's exporters are set to `none`. The agents get your environment without the `ATLAS_*` variables and those that point git at a repository, plus the suite's `env` and `ATLAS_CONFIG` pointing at the run's own config file, which holds only the suite's `config` and `config_inherit`. When your Codex config sets `shell_environment_policy`, let `ATLAS_CONFIG` through. A list of installed plugins that cannot be read stops the run.

### The smoke check

Before any trial, each agent on each version is asked to load one named skill and repeat a marker from it. The harness writes `Eval marker: <random hex>` after the front matter of that skill's `SKILL.md` in the version's copy, a new value for each version on each start, and puts the file back before any trial. The check passes when the answer holds that version's marker, and for `none` when there is an answer and no skill was loaded. A plugin with no skill is checked by Claude Code's own plugin list. A failed check skips that agent on that version: its trials are `skipped`, the run still ends `complete`, the "Smoke checks" and "Infra failures" gates fail, and the verdict is No evidence.

Every Claude Code trial also reads which plugins loaded: another copy of the plugin, or one that was to be off, makes it an `error` with the reason `isolation`. A copy of one of the plugin's skills in a user-scope folder loads in every arm, is named at the start of the run, and fails the "Plugin loaded from the version under test" gate: `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`; with Grok also `~/.cursor/skills` and every `[skills] paths` entry of the Grok config; with Antigravity also `~/.gemini/config/skills`, `~/.gemini/skills`, `~/.gemini/antigravity-cli/skills` and every plugin in `~/.gemini/config/plugins`. Move it away for the run.

## What gets hidden

The agents must not find the answer key or earlier results.

- A version's copy never holds the cases file or anything in a `.local/` folder.
- The work area, `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/eval-work/<run-id>-<hash>/`, holds the test folders, the exported versions and the temporary agent homes. It is outside every checkout and the results folder, and removed when the run ends.
- A cases file inside the workspace: its folder is moved out for the run and put back after. Keep it in a subfolder of its own.
- `--hide` moves more workspace paths out for the run. Tracked files get Git's skip-worktree bit meanwhile, so the workspace's repository shows no deletion.
- A results folder inside the workspace is refused. Keep the workspace out of the checkout of the plugin under test: use a copy.

Hidden paths wait in `<results>/hidden/`, listed in `hidden.json`, until the run ends, and the run says so at its start. The folders are checked before anything is made: a refused command leaves nothing behind.

## Results

```text
<results>/
  manifest.json          what ran, and whether it finished
  report.md              the report, ending with the verdict
  progress.log           the runner's log
  raw/smoke/             one smoke check per agent and version
  raw/runs/              per trial: .jsonl (stream), .times, .stderr, .meta.json, .record.json, .files.json
  derived/trials.jsonl   one row per trial
  derived/pairs.jsonl    one row per compared pair, trial level and case level
  judge/                 only with --judge
```

The default results folder:

- for a plugin whose checkout is in the Atlas config, `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/`, in the main checkout the run measures (the one `--repo` names, else the first configured checkout that lists the plugin), kept out of Git by its own `.gitignore`;
- for a repository that is one plugin, `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>/<plugin>/evals/<machine>/<run-id>/`;
- for any other plugin, `<data folder>/evals/<plugin>/<machine>/<run-id>/`.

`--out` overrides it. `--resume` looks in the same checkout first, then in every folder of runs that analytics reads, and resumes with the checkout the run recorded. The run id is `<YYYY-MM-DD>-<HHMMSS>-<suite>-<four random characters>`, and the folder is private (mode 700). Each trial's stream and error output, and what `claude plugin eval` writes, are kept with credentials replaced by `[redacted]`: the rules of `skills/setup/tools/redact-rules.txt` that `redact.py` applies, and any value under a key named like a credential. The scorers and the judges read the trials as kept, and the judge prompt takes the case's text through the same rules, so write `answer_matches` on words no credential rule takes (an answer line `Key: value` reads `Key: [redacted]`).

`manifest.json` is rewritten as trials finish:

| Key | Meaning |
| --- | --- |
| `run_id`, `machine`, `plugin`, `suite`, `scorer`, `harness` | What this run is |
| `public_id` | The id the summary of a private or mixed run is filed under |
| `status` | `running`, `complete`, `interrupted` or `failed` |
| `complete` | `true` only when every planned trial has a result, the end-of-run check was recorded and scoring ran. The `analytics` skill's `eval_trials` and `eval_pairs` hold complete runs whose derived files were read whole; `eval_runs`, `eval_trials_all` and `eval_pairs_all` hold every run |
| `started`, `ended` | UTC |
| `versions` | Name → kind, ref or source path, resolved commit, hash of the copy the agents were handed |
| `agents` | Name → CLI version, the model asked for (`model`) and, when the stream names it, the one that answered (`model_id`) |
| `reps`, `cases`, `case_ids`, `split`, `plan`, `planned`, `counts` | The plan (`plan` lists the exact trials, fixed before the first one starts) and the trials by status |
| `cases_sha256`, `cases_sha256_end`, `versions_changed` | The end-of-run check: the cases file at the start and the end, and the versions whose copy changed. A run that never reached it is not complete |
| `smoke`, `disabled`, `user_skill_copies` | The smoke results, the plugin ids switched off, and the user-scope folders holding a copy of one of the plugin's skills |
| `baseline`, `primary`, `verdicts`, `gates` | The decision, as in the report |
| `checkout` | The main checkout the run measured, where its results and its summary go. A later start that measures another is refused. A run without it writes no summary |
| `derived_rows` | The rows scoring wrote to `trials` and `pairs` |
| `summary` | The path of the run's summary for the repository, or why there is none |

A trial's status: `ok`; `error` (the CLI failed, or the reason is `session`, `isolation`, `changed`, when the version's copy lost its hash during the trial, or `evidence`, when an `ok` trial's record or file listing is gone); `timeout`; `quota` (the provider refused for balance or rate); `skipped` (its smoke check failed). All but `ok` are infra failures: counted, shown, and left out of the pairs.

Each row of `derived/trials.jsonl` has `run_id`, `machine`, `plugin`, `suite`, `agent`, `model` (the one that answered), `version`, `case`, `kind`, `split`, `rep`, `status`, `secs`, `passed`, then the scorer's metrics, cost and tokens as flat columns.

### The summary for the repository

When a run of a configured plugin is complete, scoring also writes `<plugin folder>/.compound/evals/results/<run-id>.json` in the checkout the run measured (`checkout` in the manifest, while the config names it and it lists the plugin; otherwise the report's line says why there is none). When you work on the change in a linked worktree, copy the file there to commit it on that branch. It holds the run id, the start date, the plugin, the suite, the versions (name, kind, and the ref, installed id or plugin version), the agents with CLI version and model, the pass rates and the scorer's scores per case, agent and version, the totals with errors, tokens and cost, the verdicts and the gates. A case keeps its id only when the cases file marks it `"private": false`, otherwise it is named by its place, `#1`, `#2`. The suite keeps its name only when every case is so marked, otherwise it is `private` and the file is named by the run's `public_id` (`<date>-<time>-private-<8 random hex digits>`). It never holds a transcript, an answer, a case's text or prompt, a path, a commit or the machine tag.

Before it is written, the text goes through `feedback.py scrub`, as written and with every string of it decoded. A blocked hit, or a scrub that cannot run (an `ATLAS_COMPOUND_SCRUB` list that cannot be read), writes nothing. The report's line `Summary for the repository:` says what happened, by rule and place, and lists the items to check when the scrub only flags some. Nothing in the harness commits, stages or pushes the file. A version's copy and the `path:` uncommitted-changes check leave `.compound/evals/results/` out, and `claude plugin eval` never takes a summary for a case.

## Resume and recovery

**A results folder holds one experiment.** The manifest stores the exact trials before the first one starts. A later start may add an agent. Anything else that differs is refused with "use a fresh results folder": the cases file, the selected cases, the split, the repeats, the versions, the workspace, the hidden paths, the plugins switched off, an agent's model or CLI version, the machine, the harness version. Scoring reads the planned trials and no other, refuses a folder with a result outside the plan, and stops before anything when the cases file's hash differs from the plan's.

A resume keeps finished trials, runs skipped ones again and, with `--retry-failed`, failed ones. It also runs again an `ok` trial whose record or file listing is missing or corrupt, whose marker does not record that its copy kept its hash (`tree_ok`), or whose marker cannot be read or holds no final status, and every trial of a version whose copy changed in an earlier start. With `--skip-smoke` it keeps no earlier smoke result for the arms it runs. Smoke results and cached judge votes carry over from earlier starts.

On exit, an interrupt, a termination signal or a closed terminal, the run deletes its work area with the sign-in copies and puts the hidden paths back. Each agent and judge runs in a process group of its own, ended with its trial. A run killed outright stays `running`. The next start of any run or scoring, or `--cleanup`, finds every work area whose lock is free, puts back what its run hid, marks the run `interrupted` and deletes the work area, before a new run reads its own cases file. When a hidden file's place was taken, cleanup keeps both copies, prints both paths and exits non-zero, and a new run on that workspace stops until you move the one you do not want and run `--cleanup` again. Keep the results folder until cleanup succeeds: the hidden copies wait in it.

- Pass `--model` for every agent of a run you plan to resume: a CLI that does not name its model records it as `default`.
- Copy or move a results folder only after its run has ended and `--cleanup` has nothing left to do.
- Scoring never makes an interrupted run complete: resume it. An `ok` trial whose evidence is gone shows as an `error` row with the reason `evidence`.
