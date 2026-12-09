# The harness

`{SKILL_DIR}` is the `evals` skill's folder. This is the reference for `harness/run.ts` and `harness/score.ts`: `workflows/run.md` is enough for a normal run.

## Versions

`--versions` takes one or more `NAME=SPEC`, separated by spaces or commas. The first is the baseline unless `--baseline` names another.

| Spec | What it is |
| --- | --- |
| `ref:<git ref>`, or a bare `<git ref>` | That commit of the source checkout, by `git archive`: no worktree, no checkout |
| `path:<folder>` | The folder as the run starts, copied without `.git` and `.local/`, a link as its content (one into `.local/`, the results folder or a hidden path is left out). Its commit and uncommitted changes are recorded. A `plugin.json` that names another plugin is refused |
| `installed` or `installed:<name>@<marketplace>` | Claude Code's installed copy, copied the same way |
| `none` | No plugin: the baseline that shows what the plugin is worth |

The agents get the copy and its hash is taken there: a trial cannot write into your folder, and a copy that changes fails "Versions unchanged". A `ref:` is read from the configured checkout (`ATLAS_COMPOUND_REPO`) or `--repo`, which may be a bare repository or a plugin from another marketplace. The plugin's place in a commit comes from that commit's `.claude-plugin/marketplace.json`, or a root `.claude-plugin/plugin.json` for a repository that is one plugin. Its skills are in `skills/` and the folders `plugin.json` lists under `skills`.

## Flags

`run.ts --help` lists them. What to know beyond it:

- `--plugin`, `--versions` and `--cases` are required. `--refs` is the old name of `--versions`, and `opus` of the agent `claude`. `agy` is `antigravity`, which runs only when named.
- Defaults: `--reps` 2, `--parallel` 4, `--timeout` 900 seconds, `--workspace` an empty folder per trial, `--model` `opus` for Claude Code and each CLI's own for the others, `--smoke-skill` the first skill of the first version that has one, `--primary` the first agent.
- A resume runs the agents the run named, and `--resume` looks in the default results folder of that checkout.
- Keep `--out` where Git ignores it: transcripts hold what the agents read.
- With `--skip-smoke`, the "Smoke checks" gate shows as failed.
- `--cleanup` with `--out` covers that run too, and exits non-zero when a hidden path could not be put back.

`score.ts` takes `--out` (required), `--cases`, `--workspace`, `--baseline`, `--primary`, `--reparse`, `--judge` and `--report FILE` (`workflows/run.md`, "Score").

## Trials and isolation

A trial is one agent, version, case and repeat, in a fresh folder of its own with the case's `files`, erased when it ends. Its statuses are in `workflows/run.md`, "Watch". For each agent, case and repeat the versions run back to back, so a pair shares machine load and provider speed. Trials and judge votes run as `atlas-agents` jobs: the harness removes a trial's raw job files after copying its redacted evidence to the results folder, and a judge's after reading the vote.

Only the plugin under test is controlled: your other plugins, user-level skills, MCP servers, connectors and instruction files (`CLAUDE.md`, `AGENTS.md`) load in every arm alike. Each version gets a test folder in the work area (a Git repository of its own), and each trial a subfolder of it.

| Agent | The version under test | The installed copy, and the rest |
| --- | --- | --- |
| Claude Code | `--plugin-dir <version's folder>`: skills, commands, agents, hooks and MCP servers all load | Every installed id of the plugin is switched off by the run's `--settings`; your settings file is not edited. No session is saved, auto memory is off, `--add-dir` gives the workspace |
| Codex | Skills linked into the test folder's `.agents/skills/` | Switched off in a Codex home of its own per trial and smoke check (a copy of your config, credentials and `AGENTS.md`), deleted when it ends and first on every cleanup. Your own Codex home is never written |
| Grok | Skills linked into the test folder's `.grok/skills/` | Switched off by name and id (Grok also loads Claude Code's plugins) in a `GROK_HOME` of its own per trial and smoke check (copies of your config, sign-in and `AGENTS.md`, and a trust file for the test folder only), deleted the same way. `--no-memory` |
| Antigravity | Skills copied into the trial folder's `.agents/skills/`, the plugin into `.agents/plugins/<plugin>` | Left on, on your own home with your own skills, rules and installed plugins: only checked for copies of the plugin's skills. Its trials are saved in `~/.gemini/antigravity-cli/`. `agy -p <prompt> --output-format stream-json`, in its default mode |

- Codex, Grok and Antigravity get the skills only: a suite about a hook or a command speaks for Claude Code alone.
- Read an Antigravity result as a signal next to the other agents, not as a clean comparison. `--also-disable` works in Claude Code, Codex and Grok: for Antigravity, move such a plugin out of `~/.gemini/config/plugins/` for the run, or at least run `agy plugin disable <name>`. An installed copy of the plugin under test there fails the isolation gate even when disabled.
- No trial, smoke check or judge gets your telemetry switches or any `OTEL_*` variable, and Claude Code's exporters are set to `none`.
- The agents get your environment without the `ATLAS_*` variables and those that point git at a repository, plus the suite's `env` and `ATLAS_CONFIG` pointing at the run's own config file, which holds only the suite's `config` and `config_inherit`. When your Codex config sets `shell_environment_policy`, let `ATLAS_CONFIG` through.
- A list of installed plugins that cannot be read stops the run.

### The smoke check

Before any trial, each agent on each version loads one named skill and repeats the marker (`Eval marker: <random hex>`) the harness wrote into that version's copy of its `SKILL.md` for the check alone. The check passes when the answer holds that version's marker, and for `none` when there is an answer and no skill was loaded. A plugin with no skill is checked by Claude Code's own plugin list. What a failed check does is in step 3 of `workflows/run.md`.

Every Claude Code trial also reads which plugins loaded: another copy of the plugin, or one that was to be off, is its `isolation` error. A copy of one of the plugin's skills in a user-scope folder is named at the start of the run and fails the "Plugin loaded from the version under test" gate. The folders: `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`; with Grok also `~/.cursor/skills` and every `[skills] paths` entry of the Grok config; with Antigravity also `~/.gemini/config/skills`, `~/.gemini/skills`, `~/.gemini/antigravity-cli/skills` and every plugin in `~/.gemini/config/plugins`.

## What gets hidden

The agents must not find the answer key or earlier results. Where the workspace, the results and the cases may sit is in step 2 of `workflows/run.md`.

- A version's copy never holds the cases file or anything in a `.local/` folder.
- The work area, `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/eval-work/<run-id>-<hash>/`, holds the test folders, the exported versions and the temporary agent homes. It is outside every checkout and the results folder, and removed when the run ends.
- The folder of a cases file inside the workspace, and each `--hide` path, waits in `<results>/hidden/`, listed in `hidden.json`, until the run ends. Tracked files get Git's skip-worktree bit meanwhile, so the workspace shows no deletion.
- The folders are checked before anything is made: a refused command leaves nothing behind.

## Results

```text
<results>/
  manifest.json          what ran, and whether it finished
  report.md              the report, ending with the verdict
  progress.log           the runner's log
  raw/smoke/             one smoke check per agent and version
  raw/runs/              per trial: .jsonl (the stream), .times (each line's arrival), .stderr, .meta.json (the model that answered, the machine),
                         .record.json (answer, tool calls, usage, cost), .files.json (the files left)
  derived/trials.jsonl   one row per trial
  derived/pairs.jsonl    one row per compared pair, trial level and case level
  judge/                 only with --judge
```

The default results folder, private (mode 700), which `--out` overrides:

- for a plugin whose checkout is in the Atlas config, `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/` in the checkout the run measures (the one `--repo` names, else the first configured one that lists the plugin), kept out of Git by its own `.gitignore`;
- for a repository that is one plugin, `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>/<plugin>/evals/<machine>/<run-id>/`;
- for any other plugin, `<data folder>/evals/<plugin>/<machine>/<run-id>/`.

The run id is `<YYYY-MM-DD>-<HHMMSS>-<suite>-<four random characters>`.

Each trial's stream and error output, and what `claude plugin eval` writes, are kept with credentials as `[redacted]`: the rules of `../setup/tools/redact-rules.txt` that `../setup/tools/redact.ts` applies, and any value under a key named like a credential. The scorers and judges read the trials as kept, and the judge prompt takes the case's text through the same rules, so write `answer_matches` on words no credential rule takes (an answer line `Key: value` reads `Key: [redacted]`).

`manifest.json` is rewritten as trials finish:

Most keys say what they hold (the run with its times in UTC, its plan, the versions with the hash of the copy the agents got, the trials by status, the smoke results, the verdicts and gates). The ones to know:

| Key | Meaning |
| --- | --- |
| `status` | `running`, `complete`, `interrupted` or `failed` |
| `complete` | `true` only when every planned trial has a result, the end-of-run check was recorded and scoring ran |
| `agents` | Per agent, the CLI version, the model asked for (`model`) and, when the stream names it, the one that answered (`model_id`) |
| `plan` | The exact trials, fixed before the first starts |
| `cases_sha256`, `cases_sha256_end`, `versions_changed` | The end-of-run check: the cases file at start and end, and the versions whose copy changed. A run that never reached it is not complete |
| `checkout` | The checkout the run measured, where its results and summary go. A later start that measures another is refused. A run without it writes no summary |
| `public_id`, `summary` | The id the summary of a private or mixed run is filed under, and the summary's path or why there is none |

Each row of `derived/trials.jsonl` has `run_id`, `machine`, `plugin`, `suite`, `agent`, `model` (the one that answered), `version`, `case`, `kind`, `split`, `rep`, `status`, `secs`, `passed`, then the scorer's metrics, cost and tokens as flat columns.

### The summary for the repository

When a run of a configured plugin is complete, scoring also writes `<plugin folder>/.compound/evals/results/<run-id>.json` in the checkout the run measured (`checkout` in the manifest, while the config names it and it lists the plugin; otherwise the report says why there is none). Working in a linked worktree, copy the file there to commit it on that branch.

- It holds the run id, the start date, the plugin, the suite, the versions (name, kind, and the ref, installed id or plugin version), the agents with CLI version and model, the pass rates and scorer's scores per case, agent and version, the totals with errors, tokens and cost, the verdicts and the gates.
- It never holds a transcript, an answer, a case's text or prompt, a path, a commit or the machine tag.
- A case keeps its id only when the cases file marks it `"private": false`, otherwise it is named by its place, `#1`, `#2`. The suite keeps its name only when every case is so marked, otherwise it is `private` and the file is named by the run's `public_id` (`<date>-<time>-private-<8 random hex digits>`).
- Before it is written, the text goes through `feedback.ts scrub`, as written and with every string decoded. A blocked hit, or a scrub that cannot run (an unreadable `ATLAS_COMPOUND_SCRUB` list), writes nothing. The report's `Summary for the repository:` line says what happened, by rule and place, and lists the items to check when the scrub only flags some.
- A version's copy and the `path:` uncommitted-changes check leave `.compound/evals/results/` out, and `claude plugin eval` never takes a summary for a case.

## Resume fine print

`workflows/run.md` says how to resume and clean up.

- What counts as a change: the manifest fixes the exact trials before the first starts. A later start that differs in anything but an added agent is refused: the cases file, the selected cases, the split, the repeats, the versions, the workspace, the hidden paths, the plugins switched off, an agent's model or CLI version, the machine, the harness version.
- What else a resume reruns: an `ok` trial whose evidence is missing or cannot be read, or whose copy did not keep its hash, and every trial of a version whose copy changed in an earlier start. Smoke results and cached judge votes carry over, except that `--skip-smoke` keeps no earlier smoke result for the arms it runs.
- Scoring reads only the planned trials, refuses a folder with a result outside the plan, and stops when the cases file's hash differs from the plan's. An `ok` trial whose evidence is gone shows as an `error` row with the reason `evidence`.
