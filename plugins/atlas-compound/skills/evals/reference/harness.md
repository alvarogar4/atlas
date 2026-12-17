# The harness

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

`run.ts` runs the same cases on several versions of one plugin in several agents, keeps the agents away from the answer key, and puts back everything it changed. `--help` lists the flags.

## Versions

`--versions` takes one or more `NAME=SPEC`, separated by spaces or commas. The first is the baseline unless `--baseline` names another.

| Spec | What it is |
| --- | --- |
| `ref:<git ref>`, or a bare `<git ref>` | That commit, by `git archive` from the configured checkout (`ATLAS_COMPOUND_REPO`) or `--repo`, a bare repository included: no worktree, no checkout |
| `path:<folder>` | The folder as the run starts, uncommitted changes included and recorded, copied without `.git` and `.local/`. A `plugin.json` that names another plugin is refused |
| `installed` or `installed:<name>@<marketplace>` | Claude Code's installed copy, copied the same way |
| `none` | No plugin: the baseline that shows what the plugin is worth |

The agents get the copy, so a trial cannot write into your folder, and a copy that changes fails "Versions unchanged". The plugin's place in a commit comes from `.claude-plugin/marketplace.json`, or a root `.claude-plugin/plugin.json` for a repository that is one plugin.

## Flags worth knowing

- `--plugin`, `--versions` and `--cases` are required. `--cases` takes a file, or a suite name in the `ATLAS_COMPOUND_CASES` folder (`<name>.json`, then `<name>/cases.json`).
- `--agents`: every prompt goes to each agent's provider, so a run with a case not marked `"private": false` must name them. `claude,codex,grok` is the default only when every case is so marked; `antigravity` (or `agy`) runs only when named.
- `--model AGENT=MODEL`, such as `claude=sonnet`. Pass it for every agent of a run you may resume: a CLI that does not name its model records `default`.
- `--out`: keep it where Git ignores it, since transcripts hold what the agents read. With `--cleanup`, that run is cleaned too.
- `score.ts` takes `--out` (required), `--cases`, `--workspace`, `--baseline`, `--primary`, `--reparse`, `--judge` and `--report FILE` (a new file).

## Trials and isolation

A trial is one agent, version, case and repeat, in a fresh folder with the case's `files`, erased when it ends. The runner sends `prompt_prefix + prompt + prompt_suffix` and keeps the stream, the parsed record (answer, tool calls, usage, cost), the files left and the model that answered.

Only the plugin under test is controlled: your other plugins, user-level skills and instruction files load in every arm alike. Your MCP servers stay out of every trial except Antigravity's, which has no switch for them: Claude Code runs with `--strict-mcp-config` (atlas-agents 1.1.5 or later), unless a plugin of the run brings MCP servers of its own, which that switch would drop too; the Codex and Grok homes switch off each server of your config, and Grok also the ones it reads from Claude Code's and Cursor's files.

| Agent | The version under test | The installed copy, and the rest |
| --- | --- | --- |
| Claude Code | `--plugin-dir`: skills, commands, agents, hooks and MCP servers all load | Every installed id of the plugin is switched off by the run's `--settings`, without editing yours |
| Codex | Skills linked into the test folder's `.agents/skills/` | Switched off in a Codex home of its own per trial (a copy of your config, credentials and `AGENTS.md`), deleted when it ends. Your Codex home is never written |
| Grok | Skills linked into the test folder's `.grok/skills/` | Switched off by name and id, and by the name each manifest of the run's copies gives, in a `GROK_HOME` of its own per trial, deleted the same way. `--no-memory` |
| Antigravity | Skills copied into the trial folder's `.agents/skills/`, the plugin into `.agents/plugins/<plugin>` | Left on, in your own home with your own skills, rules and plugins: only checked for copies of the plugin's skills. Its trials are saved in `~/.gemini/antigravity-cli/` |

A suite's `dependencies` load in every version alike: each is exported once from `HEAD` of the checkout `ref:` versions come from, and its installed copies are switched off. Claude Code gets it as one more `--plugin-dir` (atlas-agents 1.1.2 or later), Codex and Grok get its skills linked next to the version's, Antigravity gets copies. A trial that changes it is an `error` with the reason `changed`; a Claude Code trial that does not list it once, from that copy, an `error` with the reason `isolation`. A user-scope copy of one of its skills counts like one of the plugin's.

Codex, Grok and Antigravity get the skills only: a suite about a hook or a command speaks for Claude Code alone, and an Antigravity result is a signal, not a clean comparison. `--also-disable` works in Claude Code, Codex and Grok; for Antigravity, move such a plugin out of `~/.gemini/config/plugins/` for the run, or at least `agy plugin disable <name>`, since an installed copy of the plugin under test there fails the isolation gate even when disabled.

No trial, smoke check or judge gets your telemetry switches or any `OTEL_*` variable, and Claude Code's exporters are set to `none`. The agents get your environment without the `ATLAS_*` variables and those that point git at a repository, plus the suite's `env` and `ATLAS_CONFIG`, pointing at the run's own config with only the suite's `config` and `config_inherit`. The Codex home's copy of your config adds `ATLAS_CONFIG` and the suite's `env` to `shell_environment_policy` (to `set`, and to `include_only` when it has one), so the commands Codex runs see them. A policy it cannot edit stops the run, and so does a list of installed plugins that cannot be read.

### The smoke check

Before any trial, each agent on each version loads one skill (`--smoke-skill`, else the first) and repeats a random marker written into that skill's copy. It passes when the answer holds that version's marker, and for `none` when no skill loaded. A failed check skips that agent on that version and fails its gates.

Every Claude Code trial also checks which plugins loaded: another copy of the plugin, or one that was to be off, makes it an `error` with the reason `isolation`. A copy of one of the plugin's skills in a user-scope folder loads in every arm and fails the "Plugin loaded from the version under test" gate: move it away for the run. The folders are `~/.claude/skills`, `~/.agents/skills` and `~/.codex/skills`; with Grok also `~/.cursor/skills` and every `[skills] paths` entry of the Grok config; with Antigravity also `~/.gemini/config/skills`, `~/.gemini/skills`, `~/.gemini/antigravity-cli/skills` and every plugin in `~/.gemini/config/plugins`.

## What gets hidden

The agents must not find the answer key or earlier results.

- A version's copy never holds the cases file or anything in a `.local/` folder.
- The work area, `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/eval-work/<run-id>-<hash>/`, holds the test folders, the exported versions and the temporary agent homes, outside every checkout and the results folder, and is removed when the run ends.
- A cases file inside the workspace has its folder moved out for the run: keep it in a subfolder of its own.
- `--hide` moves more workspace paths out. Hidden paths wait in `<results>/hidden/` until the run ends.
- A results folder inside the workspace is refused. Keep the workspace out of the plugin's checkout: use a copy.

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

The default results folder (`--out` overrides it, `--resume` looks there) is `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/` in the measured checkout (`--repo`, else the first configured one that lists the plugin), Git-ignored; for a repository that is one plugin, the same below `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>/`; for any other plugin, `<data folder>/evals/<plugin>/<machine>/<run-id>/`.

What is kept has credentials as `[redacted]` (the rules of `../setup/tools/redact-rules.txt`, and any value under a key named like a credential), and the scorers and judges read it as kept: write `answer_matches` on words no credential rule takes (an answer line `Key: value` reads `Key: [redacted]`).

`manifest.json` is rewritten as trials finish. `status` is `running`, `complete`, `interrupted` or `failed`; `complete` is `true` only when every planned trial has a result, the end-of-run check (cases file and versions unchanged) was recorded and scoring ran. `checkout` is the checkout the run measured, where its results go: a later start that measures another is refused. `dependencies` holds each dependency's commit and copy hash, and `programs` where the agents' config points each program of the suite's `tools`; a later start with other paths is refused.

Every trial status but `ok` is an infra failure: counted, shown and left out of the pairs (`workflows/run.md` says what to do about each).

## Resume and recovery

**A results folder holds one experiment.** A later start may add an agent; any other difference (cases, split, repeats, versions, workspace, hidden paths, plugins switched off, a dependency's commit, an agent's model or CLI version, the machine, the harness version) is refused. Scoring reads only the planned trials and stops when the cases file's hash differs from the plan's.

A resume keeps finished trials and runs again the skipped ones, the failed ones with `--retry-failed`, any whose evidence is missing or corrupt, and every trial of a version whose copy changed in an earlier start: count those in its budget. A run killed outright stays `running` until the next start, scoring or `--cleanup` cleans up after it. Keep the results folder in place until cleanup succeeds, since the hidden copies wait in it.
