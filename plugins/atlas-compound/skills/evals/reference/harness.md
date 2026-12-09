# The harness

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

`run.ts` runs the same cases on several versions of one plugin in several agents and puts back everything it changed.

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/harness/run.ts" --plugin pier-notes \
  --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases /work/private-cases/pier.json --workspace /work/pier-vault \
  --agents claude,codex,grok --reps 2
```

Evals require `atlas-agents`. Claude Code installs it with `atlas-compound`. In other agents, install it yourself. Trials run as `atlas-agents` jobs. The harness removes each trial's raw job files after copying its redacted evidence to the results folder. It removes each judge's raw job files after reading the vote. After a killed run, the next start or `--cleanup` stops the jobs it left and erases their files with the rest of its work area.

## Versions

`--versions` takes one or more `NAME=SPEC`, separated by spaces or commas. The first is the baseline unless `--baseline` names another.

| Spec | What it is |
| --- | --- |
| `ref:<git ref>`, or a bare `<git ref>` | That commit of the source checkout, by `git archive`: no worktree, no checkout |
| `path:<folder>` | The folder as the run starts, copied without `.git` and `.local/`, a link as its content (one into `.local/`, the results folder or a hidden path is left out). Its commit and uncommitted changes are recorded. A `plugin.json` that names another plugin is refused |
| `installed` or `installed:<name>@<marketplace>` | Claude Code's installed copy, copied the same way |
| `none` | No plugin: the baseline that shows what the plugin is worth |

The agents get the copy and its hash is taken there: a trial cannot write into your folder, and a copy that changes fails "Versions unchanged". The plugin's place in a commit comes from that commit's `.claude-plugin/marketplace.json`, or a root `.claude-plugin/plugin.json` for a repository that is one plugin. Its skills are in `skills/` and the folders `plugin.json` lists under `skills`. A `ref:` is read from the configured checkout (`ATLAS_COMPOUND_REPO`) or `--repo`, which may be a bare repository or a plugin from another marketplace.

## Flags of `run.ts`

| Flag | Meaning |
| --- | --- |
| `--plugin NAME` | The plugin under test. Required |
| `--versions NAME=SPEC ...` | Required. `--refs` is the old name |
| `--cases FILE` or `--cases SUITE` | A cases file, or a suite in the `ATLAS_COMPOUND_CASES` folder. Required |
| `--workspace FOLDER` | The folder the agents work on. Default: an empty folder per trial |
| `--repo FOLDER` | The source checkout for `ref:` versions. Default: the configured one |
| `--agents claude,codex,grok` | Every prompt goes to each agent's provider, so a run with a case not marked `"private": false` must name them (a resume runs the agents the run named). These three are the default only when every case is so marked. `antigravity` (or `agy`) runs only when named. `opus` is an old name for `claude` |
| `--model AGENT=MODEL` | Such as `claude=sonnet` or `antigravity=gemini-4-hydrogen-medium`. Default: `opus` for Claude Code, each CLI's own default for the others |
| `--reps N` | Repeats of each case. Default 2 |
| `--parallel N` | Trials at once. Default 4 |
| `--timeout SECONDS` | Per trial. Default 900 |
| `--out FOLDER` | The results folder. Keep it where Git ignores it: transcripts hold what the agents read |
| `--resume RUN_ID` | Continue that run in the default results folder |
| `--retry-failed` | On a resume, run the failed trials again |
| `--only-cases c01,c03` | These cases only |
| `--split dev` | One split only |
| `--smoke-skill NAME` | The skill the smoke check loads. Default: the first skill of the first version that has one |
| `--skip-smoke` | No smoke check. Its gate shows as failed |
| `--hide PATH ...` | Workspace paths to move out of sight for the run |
| `--also-disable ID,ID` | Other installed plugins to switch off for the run, as `name@marketplace` |
| `--baseline NAME` | The version the others are compared with. Default: the first |
| `--primary AGENT` | The agent the verdict is for. Default: the first |
| `--cleanup` | Undo what killed runs left, and what a stopped run could not put back, then stop. With `--out`, that run too. Exits non-zero when a hidden path could not be put back |

`score.ts` takes `--out` (required), `--cases`, `--workspace`, `--baseline`, `--primary`, `--reparse` (rebuild the records from the saved streams), `--judge` (`workflows/decide.md`) and `--report FILE` (a new file). It does not score a folder a run is using.

## Trials and isolation

A trial is one agent, version, case and repeat, in a fresh folder of its own with the case's `files`, erased when it ends. The runner sends `prompt_prefix + prompt + prompt_suffix` and keeps the stream with each line's arrival time, stderr, the parsed record (answer, tool calls, usage, cost), the files left, the model that answered and the machine. A trial is `ok` only when its stream reaches the session's end, otherwise it is an `error` with the reason `session`. For each agent, case and repeat the versions run back to back, so a pair shares machine load and provider speed.

Only the plugin under test is controlled: your other plugins, user-level skills, MCP servers, connectors and instruction files (`CLAUDE.md`, `AGENTS.md`) load in every arm alike. Switch a plugin off with `--also-disable`. Each version gets a test folder in the work area (a Git repository of its own), and each trial a subfolder of it.

| Agent | The version under test | The installed copy, and the rest |
| --- | --- | --- |
| Claude Code | `--plugin-dir <version's folder>`: skills, commands, agents, hooks and MCP servers all load | Every installed id of the plugin is switched off by the run's `--settings`; your settings file is not edited. No session is saved, auto memory is off, `--add-dir` gives the workspace |
| Codex | Skills linked into the test folder's `.agents/skills/` | Switched off in a Codex home of its own per trial and smoke check (a copy of your config, credentials and `AGENTS.md`), deleted when it ends and first on every cleanup. Your own Codex home is never written |
| Grok | Skills linked into the test folder's `.grok/skills/` | Switched off by name and id (Grok also loads Claude Code's plugins) in a `GROK_HOME` of its own per trial and smoke check (copies of your config, sign-in and `AGENTS.md`, and a trust file for the test folder only), deleted the same way. `--no-memory` |
| Antigravity | Skills copied into the trial folder's `.agents/skills/`, the plugin into `.agents/plugins/<plugin>` | Left on, on your own home with your own skills, rules and installed plugins: only checked for copies of the plugin's skills. Its trials are saved in `~/.gemini/antigravity-cli/`. `agy -p <prompt> --output-format stream-json`, in its default mode |

A suite's `dependencies` load in every version alike. Each is exported once from the source checkout's `HEAD`, the checkout `ref:` versions come from, and its installed copies are switched off. Claude Code gets it as one more `--plugin-dir` (with atlas-agents 1.1.2 or later), Codex and Grok get its skills linked next to the version's, and Antigravity gets copies. A trial that changes it is an `error` with the reason `changed`, and a Claude Code trial that does not list it once, from that copy, an `error` with the reason `isolation`. A user-scope copy of one of its skills is named like one of the plugin's.

Codex, Grok and Antigravity get the skills only: a suite about a hook or a command speaks for Claude Code alone. Read an Antigravity result as a signal next to the other agents, not as a clean comparison. `--also-disable` works in Claude Code, Codex and Grok. For Antigravity, move such a plugin out of `~/.gemini/config/plugins/` for the run, or at least run `agy plugin disable <name>`. An installed copy of the plugin under test there fails the isolation gate even when disabled.

No trial, smoke check or judge gets your telemetry switches or any `OTEL_*` variable, and Claude Code's exporters are set to `none`. The agents get your environment without the `ATLAS_*` variables and those that point git at a repository, plus the suite's `env` and `ATLAS_CONFIG` pointing at the run's own config file, which holds only the suite's `config` and `config_inherit`. The Codex home's copy of your config adds `ATLAS_CONFIG` to `shell_environment_policy` (to `set`, and to `include_only` when it has one), so the commands Codex runs see it. A policy it cannot edit stops the run. A list of installed plugins that cannot be read stops the run.

### The smoke check

Before any trial, each agent on each version loads one named skill and repeats its marker: the harness writes `Eval marker: <random hex>` after the front matter of that skill's `SKILL.md` in the version's copy, new for each version on each start, and puts the file back before any trial. The check passes when the answer holds that version's marker, and for `none` when there is an answer and no skill was loaded. A plugin with no skill is checked by Claude Code's own plugin list. A failed check skips that agent on that version: its trials are `skipped`, the run still ends `complete`, the "Smoke checks" and "Infra failures" gates fail, and the verdict is No evidence.

Every Claude Code trial also reads which plugins loaded: another copy of the plugin, or one that was to be off, makes it an `error` with the reason `isolation`. A copy of one of the plugin's skills in a user-scope folder loads in every arm, is named at the start of the run, and fails the "Plugin loaded from the version under test" gate. Move it away for the run. The folders: `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`; with Grok also `~/.cursor/skills` and every `[skills] paths` entry of the Grok config; with Antigravity also `~/.gemini/config/skills`, `~/.gemini/skills`, `~/.gemini/antigravity-cli/skills` and every plugin in `~/.gemini/config/plugins`.

## What gets hidden

The agents must not find the answer key or earlier results.

- A version's copy never holds the cases file or anything in a `.local/` folder.
- The work area, `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/eval-work/<run-id>-<hash>/`, holds the test folders, the exported versions and the temporary agent homes. It is outside every checkout and the results folder, and removed when the run ends.
- A cases file inside the workspace has its folder moved out for the run. Keep it in a subfolder of its own.
- `--hide` moves more workspace paths out. Tracked files get Git's skip-worktree bit meanwhile, so the workspace shows no deletion.
- A results folder inside the workspace is refused. Keep the workspace out of the plugin's checkout: use a copy.

Hidden paths wait in `<results>/hidden/`, listed in `hidden.json`, until the run ends. The folders are checked before anything is made: a refused command leaves nothing behind.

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

- for a plugin whose checkout is in the Atlas config, `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/` in the checkout the run measures (the one `--repo` names, else the first configured one that lists the plugin), kept out of Git by its own `.gitignore`;
- for a repository that is one plugin, `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>/<plugin>/evals/<machine>/<run-id>/`;
- for any other plugin, `<data folder>/evals/<plugin>/<machine>/<run-id>/`.

`--out` overrides it. `--resume` looks in that checkout's results folder. The run id is `<YYYY-MM-DD>-<HHMMSS>-<suite>-<four random characters>`, and the folder is private (mode 700). Each trial's stream and error output, and what `claude plugin eval` writes, are kept with credentials as `[redacted]`: the rules of `../setup/tools/redact-rules.txt` that `../setup/tools/redact.ts` applies, and any value under a key named like a credential. The scorers and judges read the trials as kept, and the judge prompt takes the case's text through the same rules, so write `answer_matches` on words no credential rule takes (an answer line `Key: value` reads `Key: [redacted]`).

`manifest.json` is rewritten as trials finish:

| Key | Meaning |
| --- | --- |
| `run_id`, `machine`, `plugin`, `suite`, `scorer`, `harness` | What this run is |
| `public_id` | The id the summary of a private or mixed run is filed under |
| `status` | `running`, `complete`, `interrupted` or `failed` |
| `complete` | `true` only when every planned trial has a result, the end-of-run check was recorded and scoring ran |
| `started`, `ended` | UTC |
| `versions` | Name → kind, ref or source path, resolved commit, hash of the copy the agents got |
| `agents` | Name → CLI version, the model asked for (`model`) and, when the stream names it, the one that answered (`model_id`) |
| `reps`, `cases`, `case_ids`, `split`, `plan`, `planned`, `counts` | The plan (`plan` lists the exact trials, fixed before the first starts) and the trials by status |
| `cases_sha256`, `cases_sha256_end`, `versions_changed` | The end-of-run check: the cases file at start and end, and the versions whose copy changed. A run that never reached it is not complete |
| `dependencies` | Name → commit and hash of each dependency's copy |
| `smoke`, `disabled`, `user_skill_copies` | The smoke results, the plugin ids switched off, and the user-scope folders holding a copy of one of the plugin's skills |
| `baseline`, `primary`, `verdicts`, `gates` | The decision, as in the report |
| `checkout` | The checkout the run measured, where its results and summary go. A later start that measures another is refused. A run without it writes no summary |
| `derived_rows` | The rows scoring wrote to `trials` and `pairs` |
| `summary` | The path of the run's summary for the repository, or why there is none |

A trial's status: `ok`; `error` (the CLI failed, or the reason is `session`, `isolation`, `changed` when the version's copy lost its hash during the trial, or `evidence` when an `ok` trial's record or file listing is gone); `timeout`; `quota` (the provider refused for balance or rate); `skipped` (its smoke check failed). All but `ok` are infra failures: counted, shown, and left out of the pairs.

Each row of `derived/trials.jsonl` has `run_id`, `machine`, `plugin`, `suite`, `agent`, `model` (the one that answered), `version`, `case`, `kind`, `split`, `rep`, `status`, `secs`, `passed`, then the scorer's metrics, cost and tokens as flat columns.

### The summary for the repository

When a run of a configured plugin is complete, scoring also writes `<plugin folder>/.compound/evals/results/<run-id>.json` in the checkout the run measured (`checkout` in the manifest, while the config names it and it lists the plugin; otherwise the report says why there is none). Working in a linked worktree, copy the file there to commit it on that branch. It holds the run id, the start date, the plugin, the suite, the versions (name, kind, and the ref, installed id or plugin version), the agents with CLI version and model, the pass rates and scorer's scores per case, agent and version, the totals with errors, tokens and cost, the verdicts and the gates. A case keeps its id only when the cases file marks it `"private": false`, otherwise it is named by its place, `#1`, `#2`. The suite keeps its name only when every case is so marked, otherwise it is `private` and the file is named by the run's `public_id` (`<date>-<time>-private-<8 random hex digits>`). It never holds a transcript, an answer, a case's text or prompt, a path, a commit or the machine tag.

Before it is written, the text goes through `feedback.ts scrub`, as written and with every string decoded. A blocked hit, or a scrub that cannot run (an unreadable `ATLAS_COMPOUND_SCRUB` list), writes nothing. The report's `Summary for the repository:` line says what happened, by rule and place, and lists the items to check when the scrub only flags some. A version's copy and the `path:` uncommitted-changes check leave `.compound/evals/results/` out, and `claude plugin eval` never takes a summary for a case.

## Resume and recovery

**A results folder holds one experiment.** The manifest fixes the exact trials before the first starts. A later start may add an agent. Any other difference is refused with "use a fresh results folder": the cases file, the selected cases, the split, the repeats, the versions, the workspace, the hidden paths, the plugins switched off, a dependency's commit, an agent's model or CLI version, the machine, the harness version. Scoring reads only the planned trials, refuses a folder with a result outside the plan, and stops when the cases file's hash differs from the plan's.

A resume keeps finished trials, runs skipped ones again and, with `--retry-failed`, failed ones. It also reruns an `ok` trial whose record or file listing is missing or corrupt, whose marker does not record `tree_ok` (its copy kept its hash), or whose marker cannot be read or holds no final status, and every trial of a version whose copy changed in an earlier start. With `--skip-smoke` it keeps no earlier smoke result for the arms it runs. Smoke results and cached judge votes carry over.

A run killed outright stays `running` until the next start of any run or scoring, or `--cleanup`, cleans up after it (`workflows/run.md`, step 6). A stopped run whose hidden path found its place taken leaves the same work, and its last line says so. Keep the results folder until cleanup succeeds: the hidden copies wait in it.

- Pass `--model` for every agent of a run you plan to resume: a CLI that does not name its model records `default`.
- Copy or move a results folder only after its run has ended and `--cleanup` has nothing left to do.
- Scoring never makes an interrupted run complete: resume it. An `ok` trial whose evidence is gone shows as an `error` row with the reason `evidence`.
