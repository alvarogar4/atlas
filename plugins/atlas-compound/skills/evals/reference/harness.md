# The harness

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `reference/` folder. That skill's SKILL.md gives the real path.

The harness runs the same cases on several versions of one plugin, in several agents, and puts back everything it changed on the computer. It is Python, standard library only: `run.py` runs, `score.py` scores, `plugin_eval.py` wraps Claude Code's own eval, and `selftest.py` checks all of it with no model call.

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/harness/run.py" --plugin pier-notes \
  --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases /work/private-cases/pier.json --workspace /work/pier-vault \
  --agents claude,codex,grok --reps 2
```

## Versions

`--versions` takes one or more `NAME=SPEC`, separated by spaces or commas. The first one is the baseline unless `--baseline` names another.

| Spec | What it is | How the harness reads it |
| --- | --- | --- |
| `ref:<git ref>` | The plugin at a commit of its source checkout | `git archive` of that commit, unpacked in the work area. Nothing is written to the repository: no worktree, no checkout |
| `path:<folder>` | A plugin folder, used as it stands | Read where it is. The commit it stands on and whether it has uncommitted changes are recorded |
| `installed` or `installed:<name>@<marketplace>` | The copy Claude Code has installed | Read from the install path in Claude Code's list of installed plugins |
| `none` | No plugin at all | The baseline that shows what the plugin is worth |
| `<git ref>` | Same as `ref:` | The spelling of the first harness |

Where the plugin sits inside a commit is read from that commit's own catalog (`.claude-plugin/marketplace.json`), so a plugin that moved between two versions is still found. A repository that is one plugin (a `.claude-plugin/plugin.json` at its root) works too.

The source checkout for a `ref:` is the one the Atlas config lists for the plugin (`ATLAS_COMPOUND_REPO`, written by the `setup` skill), or `--repo`. A plugin from another marketplace needs nothing else: name it with `--plugin`, point `--repo` at its checkout or use `path:`.

## Flags of `run.py`

| Flag | Meaning |
| --- | --- |
| `--plugin NAME` | The plugin under test. Required |
| `--versions NAME=SPEC ...` | The versions to compare. Required. `--refs` is the old name |
| `--cases FILE` or `--cases SUITE` | A cases file, or a suite name looked up in the `ATLAS_COMPOUND_CASES` folder. Required |
| `--workspace FOLDER` | The folder the agents work on. Optional: without it each trial runs in an empty folder |
| `--repo FOLDER` | The plugin's source checkout, for `ref:` versions. Default: the configured one |
| `--agents claude,codex,grok` | The agents. Default: all three. `opus` is accepted as an old name for `claude` |
| `--model AGENT=MODEL` | A model for one agent, such as `claude=sonnet`. Default: `opus` for Claude Code, each CLI's own default for the others |
| `--reps N` | Repeats of each case. Default 2 |
| `--parallel N` | Trials at once. Default 4 |
| `--timeout SECONDS` | Per trial. Default 900 |
| `--out FOLDER` | The results folder. Default: see "Results" |
| `--resume RUN_ID` | Continue the run with this id in the default results folder |
| `--retry-failed` | On a resume, run again the trials that failed |
| `--only-cases c01,c03` | Run these cases only |
| `--split dev` | Run the cases of one split only |
| `--smoke-skill NAME` | The skill the smoke check loads. Default: the first skill folder of the first version that has one |
| `--skip-smoke` | No smoke check. The report then shows that gate as failed |
| `--hide PATH ...` | Paths inside the workspace to move out of sight for the run |
| `--also-disable ID,ID` | Other installed plugins to switch off for the run, as `name@marketplace`: ones that would change the result or send data out |
| `--baseline NAME` | The version the others are compared with. Default: the first |
| `--primary AGENT` | The agent the verdict is for. Default: the first |
| `--cleanup` | Undo what an interrupted run left, then stop. With `--out`, that run. Alone, every registered run |

`score.py` takes `--out` (required), `--cases`, `--workspace`, `--baseline`, `--primary`, `--reparse` (rebuild the records from the saved streams), `--judge` and `--report FILE`.

## What a trial is

One agent, one version, one case, one repeat. The runner sends `prompt_prefix + prompt + prompt_suffix` and saves the stream, the arrival time of every line, stderr, the parsed record (answer, tool calls, usage, cost) and a listing of the files the trial left behind. Each trial gets a fresh working folder of its own, with the case's `files` in it, erased when the trial ends: trials never see each other's output.

For each agent, case and repeat, the versions run back to back, so a pair shares the same moment of machine load and provider speed.

## How each agent is isolated

Only the plugin under test is controlled. Each version gets one test folder in the work area (a Git repository of its own) and each trial a subfolder of it.

| Agent | The version under test | The installed copy | Also |
| --- | --- | --- | --- |
| Claude Code | `--plugin-dir <version's folder>`: skills, commands, agents, hooks and MCP servers all load | Every installed id of that plugin name is switched off with `--settings '{"enabledPlugins": {...}}'` for the run. Your settings file is not edited | No session is saved, auto memory is off for the run, and `--add-dir` gives access to the workspace |
| Codex | The version's skills, linked into the test folder's `.agents/skills/` | A Codex home of its own for the run: a copy of your config with `[plugins."<id>"] enabled = false` for every id of that plugin name, and a copy of your credentials | Your own Codex home is never written. The copy is deleted first on every cleanup |
| Grok | The version's skills, linked into the test folder's `.grok/skills/` | Switched off in the test folder's `.grok/config.toml` (Grok also loads plugins that Claude Code has installed) | The test folder is trusted for the run in Grok's trust file, by an edit that is written down first and undone after. `--no-memory` keeps memory from crossing trials |

**Codex and Grok get the plugin's skills only.** Its commands, agents, hooks and MCP servers are not loaded there. A suite that tests a hook or a command says something about Claude Code alone.

`--also-disable` ids are switched off in all three: in Claude Code's settings for the run, in the Codex config copy, and by plugin name in Grok's project config.

The agents' environment is yours without any `ATLAS_*` variable, plus `ATLAS_CONFIG` pointing at the run's own config file. That file holds only what the suite asks for (`config`, `config_inherit`): your folders and your session log setting never reach an agent under test.

### The smoke check

Before any trial, each agent on each version is asked to load one named skill and reply with the path of its `SKILL.md`. The path has to resolve inside the version under test, and only one path may come back. For `none` the check is the opposite: the skill cannot be loaded from anywhere. A failed check skips that agent on that version, and its planned trials are recorded as `skipped`.

Claude Code also names every plugin it loaded, with its folder, at the start of its stream. The harness reads that on every trial: a trial that loaded another copy of the plugin, or a plugin that was to be off, is recorded as an error with the reason `isolation`.

### Where isolation stops

- **The CLIs keep filesystem access.** They run with their permission prompts off, as you. The read-only request is in the suite's prompt, not enforced. Use a workspace you can restore, and versions you would run yourself: a plugin under test runs its hooks and MCP servers in Claude Code.
- **Only the plugin under test is isolated.** Your other plugins, your user-level skills, your MCP servers and connectors, and your own instruction files (`CLAUDE.md`, `AGENTS.md`) still load in every arm, the same in each. An agent that finds no skill for a task goes looking with what it has: your instructions can send it to your notes or to a connected service, and what it reads there ends up in the transcript. Switch a plugin off with `--also-disable`, and for a run that must not see your setup at all, run it under a user account or a machine that has none.
- **A `none` arm is no plugin, not no knowledge.** A user-level skill with the same name as a skill of the plugin makes the smoke check fail for `none`. That is the check doing its job.
- **Session residue.** Codex sessions go with its temporary home. Claude Code saves no session. Grok keeps a session folder per trial in its home folder, and has no switch for that.
- **Codex sign-in.** The run works on a copy of your Codex credentials. If Codex renews its sign-in during a run, the renewed token is deleted with the copy, and Codex may ask you to sign in again.
- **Codex may not pass the environment on.** When its config sets `shell_environment_policy`, its shell gets only part of the environment, and a tool that reads `ATLAS_CONFIG` may then read your usual config. The prompt names the workspace either way.
- **Search indexes.** A search tool with one index per machine indexes one folder. The suite's `config_inherit` passes such a tool on only when the run uses that folder. On any other workspace the agents search with grep and file reads.

## What gets hidden

The agents must not find the answer key or earlier results.

- The work area (test folders, exported versions, the temporary Codex homes) is `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/eval-work/<run-id>-<hash>/`: outside every checkout and outside the results folder. It is removed when the run ends.
- A cases file inside the workspace: its folder is moved out for the run and put back after. Keep it in a subfolder of its own.
- `--hide` moves further paths inside the workspace out for the run. Tracked files get Git's skip-worktree bit meanwhile, so the workspace's repository shows no deletion.
- A results folder inside the workspace is refused: pass `--out` somewhere else.
- A `.local/` folder inside the workspace (earlier results, feedback) is reported with a warning, not moved: other tools write there while a run is on. Use another workspace, or name it with `--hide` when nothing else is writing to it.

Hiding lowers the chance that an agent stumbles on the key. It is not a sandbox: a search index can still return snippets of a hidden note until it is rebuilt, and an agent that goes looking outside its folders can find the results folder.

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

The default results folder is `<plugin source>/.local/evals/<machine>/<run-id>/` in the plugin's main checkout (a worktree resolves to it), for a plugin whose checkout is in the Atlas config. `.local/` is ignored by Git. For any other plugin it is `<data folder>/evals/<plugin>/<machine>/<run-id>/`. `--out` overrides both. The run id is `<YYYY-MM-DD>-<HHMM>-<suite>`. The folder is private (mode 700): transcripts hold whatever the agents read.

`manifest.json` is rewritten whole as trials finish. Its main keys:

| Key | Meaning |
| --- | --- |
| `run_id`, `machine`, `plugin`, `suite`, `scorer`, `harness` | What this run is |
| `status` | `running`, `complete`, `interrupted` or `failed` |
| `complete` | `true` only when every planned trial has a result and scoring ran. The `analytics` skill reads complete runs only |
| `started`, `ended` | UTC |
| `versions` | Name → kind, ref, resolved commit, a hash of the plugin folder |
| `agents` | Name → CLI version, the model asked for (`model`) and, when the CLI's stream names it, the model id that answered (`model_id`) |
| `reps`, `cases`, `case_ids`, `planned`, `counts` | The plan, and trials by status: `ok`, `error`, `timeout`, `quota`, `skipped` |
| `cases_sha256`, `cases_sha256_end` | The cases file at the start and at the end |
| `smoke`, `disabled` | The smoke results and the plugin ids switched off |
| `baseline`, `primary`, `verdicts`, `gates` | The decision, as in the report |

A trial's statuses: `ok`, `error` (the CLI failed, or the reason is `isolation`), `timeout`, `quota` (the provider refused for lack of balance or rate), `skipped` (its smoke check failed). Everything but `ok` is an infra failure: counted, shown, and left out of the pairs.

Each row of `derived/trials.jsonl` has `run_id`, `machine`, `plugin`, `suite`, `agent`, `version`, `case`, `kind`, `split`, `rep`, `status`, `secs`, `passed`, then the scorer's metrics, cost and tokens as flat columns.

## Resume and recovery

Run the same command again with the same `--out` (or `--resume <run-id>`) to continue: finished trials are kept, skipped ones run again, and `--retry-failed` repeats the failed ones. A resume refuses to mix inputs: another cases file, workspace, model or version means a fresh results folder.

Every change outside the results folder is written to a journal before it is made: the work area, the Grok trust entry, each hidden path, each created folder. The journal is replayed backward on exit, on an interrupt or a termination signal, and at the next start. Copied Codex credentials are deleted first, whatever else fails.

A run that was killed outright cannot clean up. It stays `running` in its manifest. The next start of any run, or this command, undoes what it left and marks it `interrupted`:

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/harness/run.py" --cleanup
```

Runs are registered in `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/eval-runs/` while they are on, which is how a later run finds them.

If a hidden file's place was taken while it was hidden, cleanup keeps both copies and prints both paths. Move the newer one somewhere safe and run `--cleanup --out <results>` again. Keep the results folder until cleanup succeeds: the hidden copies wait in it.

## The self-test

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/harness/selftest.py"
```

No model call and no network. It runs in a throwaway folder with a throwaway home, and covers the stream parsers of the three CLIs, both scorers, the pair and case comparisons, the verdict, version specs, the export of a commit without a write to its repository, the settings that switch installed copies off, the trust-file edit, the journal, a killed run cleaned up by the next one, the manifest, the default results paths and the importer for `claude plugin eval`.
