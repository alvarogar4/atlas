# The harness

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `reference/` folder. That skill's SKILL.md gives the real path.

The harness runs the same cases on several versions of one plugin, in several agents, and puts back everything it changed on the computer. It is Python, standard library only: `run.py` runs, `score.py` scores, `plugin_eval.py` wraps Claude Code's own eval, and `selftest.py` checks all of it with no model call.

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py" --plugin pier-notes \
  --versions base=ref:origin/main new=path:/work/pier-notes \
  --cases /work/private-cases/pier.json --workspace /work/pier-vault \
  --agents claude,codex,grok --reps 2
```

## Versions

`--versions` takes one or more `NAME=SPEC`, separated by spaces or commas. The first one is the baseline unless `--baseline` names another.

| Spec | What it is | How the harness reads it |
| --- | --- | --- |
| `ref:<git ref>` | The plugin at a commit of its source checkout | `git archive` of that commit, unpacked in the work area. Nothing is written to the repository: no worktree, no checkout. A link in it that points outside the plugin's folder stops the run before any agent starts, with the link named |
| `path:<folder>` | A plugin folder, as it stands when the run starts | Copied into the work area without `.git` and `.local/`; a link is copied as the content it points at, except a link into `.local/`, the results folder or a hidden path, which is left out. A link that leads out of the plugin folder stops the run, as in a `ref:`: the agents would get whatever it points at. The commit it stands on and whether it has uncommitted changes are recorded. A folder whose `plugin.json` names another plugin is refused |
| `installed` or `installed:<name>@<marketplace>` | The copy Claude Code has installed | Copied the same way from the install path in Claude Code's list of installed plugins. A record with no absolute install path is refused |
| `none` | No plugin at all | The baseline that shows what the plugin is worth |
| `<git ref>` | Same as `ref:` | The spelling of the first harness |

**Every version is a copy in the work area.** The agents are handed that copy and its hash is taken there. A trial cannot write into your plugin folder, results written outside it never change the version, and a copy that changes during the run fails the "Versions unchanged" gate.

Where the plugin sits inside a commit is read from that commit's own catalog (`.claude-plugin/marketplace.json`), so a plugin that moved between two versions is still found. A repository that is one plugin (a `.claude-plugin/plugin.json` at its root) works too. A plugin's skills are found in its `skills/` folder and in the folders its `plugin.json` names under `skills`.

The source checkout for a `ref:` is the one the Atlas config lists for the plugin (`ATLAS_COMPOUND_REPO`, written by the `setup` skill), or `--repo`. A plugin from another marketplace needs nothing else: name it with `--plugin`, point `--repo` at its checkout (a bare repository works) or use `path:`.

## Flags of `run.py`

| Flag | Meaning |
| --- | --- |
| `--plugin NAME` | The plugin under test. Required |
| `--versions NAME=SPEC ...` | The versions to compare. Required. `--refs` is the old name |
| `--cases FILE` or `--cases SUITE` | A cases file, or a suite name looked up in the `ATLAS_COMPOUND_CASES` folder. Required |
| `--workspace FOLDER` | The folder the agents work on. Optional: without it each trial runs in an empty folder |
| `--repo FOLDER` | The plugin's source checkout, for `ref:` versions. Default: the configured one |
| `--agents claude,codex,grok` | The agents. Each one sends every case's prompt to its provider, so a run with a case not marked `"private": false` names them; with none given it stops before anything is made. A resume with none given runs the agents the run named. Default, only when every case to run is marked `"private": false`: these three. Add `antigravity` (or `agy`, its CLI) to run Antigravity, whose isolation is weaker (see below). `opus` is accepted as an old name for `claude` |
| `--model AGENT=MODEL` | A model for one agent, such as `claude=sonnet` or `antigravity=gemini-4-hydrogen-medium`. Default: `opus` for Claude Code, each CLI's own default for the others |
| `--reps N` | Repeats of each case. Default 2 |
| `--parallel N` | Trials at once. Default 4 |
| `--timeout SECONDS` | Per trial. Default 900 |
| `--out FOLDER` | The results folder. Default: see "Results". Inside a git checkout it has to be a place git ignores, checked for the folder and for each name the run writes there (`report.md`, `manifest.json` and the others: a rule can ignore a folder and bring one of them back), and never in a plugin folder |
| `--resume RUN_ID` | Continue the run with this id in the default results folder |
| `--retry-failed` | On a resume, run again the trials that failed |
| `--only-cases c01,c03` | Run these cases only |
| `--split dev` | Run the cases of one split only |
| `--smoke-skill NAME` | The skill the smoke check loads. Default: the first skill of the first version that has one |
| `--skip-smoke` | No smoke check. The report then shows that gate as failed, in a run of one version too (its gates are printed without a comparison) |
| `--hide PATH ...` | Paths inside the workspace to move out of sight for the run |
| `--also-disable ID,ID` | Other installed plugins to switch off for the run, as `name@marketplace`: ones that would change the result or send data out |
| `--baseline NAME` | The version the others are compared with. Default: the first |
| `--primary AGENT` | The agent the verdict is for. Default: the first |
| `--cleanup` | Undo what an interrupted run left, then stop. With `--out`, that run, if the folder is a run of this harness (its manifest says so, or this machine's run registry lists it); any other folder is refused before anything is written there. Alone, every registered run: it lists what each one holds and exits non-zero when one could not be undone |

`score.py` takes `--out` (required), `--cases`, `--workspace`, `--baseline`, `--primary`, `--reparse` (rebuild the records from the saved streams), `--judge` and `--report FILE`. It takes the results folder's lock before it writes anything: a folder that a run is using is not scored. `--report` names a new file outside the configured plugin checkouts: an existing file, or one inside a checkout or a linked worktree of one, is refused before scoring starts, and so is a file in any other Git checkout that does not ignore that very name, or in a plugin folder (the report quotes answers). `--judge` judges only the cases whose file marks them `"private": false` (a case is private unless it says so), and is refused before anything is read when no case does. For every matched pair of those cases, it sends the case's task, its expected answer and its `facts`, both answers and excerpts of both trials' tool calls (what each call was given and what it returned) to both judge providers: OpenAI through Codex and Anthropic through Claude Code. The report says how many private cases were not sent. That prompt, with a fixed instruction to return the verdict as JSON, is all a judge is given. Claude Code runs in safe mode (`--safe-mode`: no `CLAUDE.md`, skill, plugin, hook, MCP server, custom agent or output style of yours loads; it signs in as usual), with no tool, no MCP server and no saved session. Codex runs from an empty folder with a home that holds only a copy of your sign-in, with `--ignore-user-config` and `--ignore-rules`, read-only and with no saved session. Both get only these variables of your environment: `HOME`, `USER`, `LOGNAME`, `PATH`, `SHELL`, `TERM`, the locale and time zone ones, `TMPDIR`, the `XDG_*` folders, `CLAUDE_CONFIG_DIR`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, the proxy ones and the certificate ones, so `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL` or a cloud provider switch never sends the evidence to another recipient. A gateway set in your own Claude Code settings file is still read: safe mode keeps settings, and `--bare`, which skips them too, signs in only with an API key (Claude Code 2.1.337's help).

## What a trial is

One agent, one version, one case, one repeat. The runner sends `prompt_prefix + prompt + prompt_suffix` and saves the stream, the arrival time of every line, stderr, the parsed record (answer, tool calls, usage, cost) and a listing of the files the trial left behind. Each trial gets a fresh working folder of its own, with the case's `files` in it, erased when the trial ends: trials never see each other's output.

A trial is `ok` only when its stream shows that the session reached its end. Exit code 0 with a stream that never ends the session is an `error` with the reason `session`. The model that answered and the machine are kept with every trial.

For each agent, case and repeat, the versions run back to back, so a pair shares the same moment of machine load and provider speed.

## How each agent is isolated

Only the plugin under test is controlled. Each version gets one test folder in the work area (a Git repository of its own) and each trial a subfolder of it.

| Agent | The version under test | The installed copy | Also |
| --- | --- | --- | --- |
| Claude Code | `--plugin-dir <version's folder>`: skills, commands, agents, hooks and MCP servers all load | Every installed id of that plugin name is switched off with `--settings '{"enabledPlugins": {...}}'` for the run. Your settings file is not edited | No session is saved, auto memory is off for the run, and `--add-dir` gives access to the workspace. OpenTelemetry export is off: no `OTEL_*` variable and no telemetry switch of yours (`CLAUDE_CODE_ENABLE_TELEMETRY`, the enhanced and beta tracing switches) reaches the trial, the suite's `env` included, and the run's `--settings` set them off with the exporters at `none` and the `OTEL_LOG_*` content switches at `0`, over your own settings file. Smoke checks and the Claude judge get the same; `claude plugin eval` gets the same environment, but takes no run settings |
| Codex | The version's skills, linked into the test folder's `.agents/skills/` | A Codex home of its own for each trial and each smoke check, copied from the version's: a copy of your config with `[plugins."<id>"] enabled = false` for every id of that plugin name, a copy of your credentials and a copy of your `AGENTS.md`. The config copy drops your `[otel]` table and its subtables (an `otel` inline table or dotted key stays only when every exporter it names is `"none"`, else the run stops before it starts), and the trial gets no `OTEL_*` variable, so no OpenTelemetry exporter or collector of yours is configured | Your own Codex home is never written, not even by the `codex --version` the run records, and no trial sees another's sessions. Each copy is deleted when its trial ends, and first on every cleanup |
| Grok | The version's skills, linked into the test folder's `.grok/skills/` | A Grok home of its own for each trial and each smoke check (`GROK_HOME`), copied from the version's: a copy of your config with the plugin's own name, and every installed id of it, added to `[plugins] disabled` (Grok also loads plugins that Claude Code has installed) and its `[telemetry]` table replaced by one that turns the external OpenTelemetry stream and trace upload off, a trust file that trusts the test folder and nothing else, a copy of your sign-in file and a copy of your `AGENTS.md` | Your own Grok home is never written: its trust file, sessions and memory stay as they were, and no trial sees another's sessions or settings. Each copy is deleted when its trial ends, and first on every cleanup. Grok gets no `OTEL_*` variable, no `GROK_LOG_FILE`, no `GROK_TELEMETRY_TRACE_UPLOAD` of yours (the suite's `env` included), and `GROK_EXTERNAL_OTEL=0`. `--no-memory` keeps memory from crossing trials |
| Antigravity | The version's skills, copied into each trial's working folder as `.agents/skills/`, and the version itself as `.agents/plugins/<plugin>`. The working folder is the workspace `agy` reads them from. They are copies, not links: `agy` skips a skill that is a link to a folder outside its workspace | Not switched off: no `agy` switch for one run is known (not verified). An installed copy in `~/.gemini/config/plugins/` is only checked for copies of the plugin's skills (below) | `agy -p <prompt> --output-format stream-json`, in its default mode (request-review; `--mode` takes no such value) with stdin closed, on your own home: with another home `agy` is not signed in, and no setting that points it at a home of its own is known (not verified). The trial gets no `OTEL_*` variable and no telemetry switch of the list above, and nothing else is turned off. The copies sit in the working folder, inside the work area: they go with it when the trial ends, and `--cleanup` removes them with the work area after a kill. The trial's file listing leaves them out |

**Codex, Grok and Antigravity get the plugin's skills only.** Its commands, agents, hooks and MCP servers are not loaded there; Antigravity may load the plugin it finds in `.agents/plugins/`, but its stream does not say, so nothing is measured on it. A suite that tests a hook or a command says something about Claude Code alone, and a plugin that has no skill cannot be measured in Codex, Grok or Antigravity at all: the run stops and tells you to use `--agents claude`.

Claude Code's list of installed plugins is read to find the ids to switch off. A list that cannot be read stops the run: it is never taken for "nothing installed". A Codex config that defines the plugin as an inline table or a dotted key also stops the run before it starts, with the form to write instead, and so does a Grok config whose `plugins` is not a table of plain values, or whose `telemetry` is not a `[telemetry]` table of plain values. A run with Grok also stops when `/etc/grok/requirements.toml` pins `otel_enabled` or `trace_upload` on (a pin holds against the config and the environment), or cannot be read. In the same way, a run with Claude Code, scoring with `--judge` and `plugin_eval.py` stop when Claude Code's managed settings files (`managed-settings.json` and `managed-settings.d/` in `/Library/Application Support/ClaudeCode/` on macOS, `/etc/claude-code/` on Linux) turn a telemetry switch on in their `env` (a policy set through device management is not read: see Limits), and a run with Codex and `--judge` stop when `/etc/codex/config.toml`, `managed_config.toml` or `requirements.toml` sets an `[otel]` exporter other than `none`. `plugin_eval.py` also reads your own Claude Code settings file, since the native command takes no run settings.

`--also-disable` ids are switched off in all three: in Claude Code's settings for the run, in the Codex config copy, and by plugin name in the Grok config copy. Antigravity gets no switch: move such a plugin out of `~/.gemini/config/plugins/` for the run, or at least disable it there (`agy plugin disable <name>`).

The agents' environment is yours without any `ATLAS_*` variable and without the variables that point git at a repository (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and their kin), plus the variables the suite states in `env` and `ATLAS_CONFIG` pointing at the run's own config file. That file holds only what the suite asks for (`config`, `config_inherit`): your folders and your session log setting never reach an agent under test. Other credentials in your environment stay: the agents need them to sign in.

### The smoke check

Before any trial, each agent on each version is asked to load one named skill and reply with the path of its `SKILL.md`. The check passes when:

- one path comes back, and it resolves inside the version under test;
- on Codex, Grok and Antigravity, which list no plugins, a tool call also read that file. A path in the answer alone is not evidence. In Grok and Antigravity the evidence is their read tool with that file as its path; a shell command does not count there. Codex reads files only through its shell, so there it is a command that prints the file (`cat`, `head`, `tail`, `less`, `more`, `bat`, `nl`, `sed`) with the file as one of its own operands, the line split as the shell splits it: a comment, an output redirection's target, `sed`'s script, an option's value or the text of another program (`echo`, `perl -e`) is no read. A read tool or command that failed does not count;
- for `none`, the opposite holds: there is an answer, no skill was loaded, and no path that exists came back (a path under `~` counts).

A plugin with no skill (commands, hooks or agents only) is checked in Claude Code by the CLI's own plugin list: the check passes when the list names the plugin from the version's folder, and for `none` when it does not name it.

A failed check skips that agent on that version. Its planned trials are recorded as `skipped`, so the run still ends with `complete: true`: every planned trial has a result. The "Smoke checks" and "Infra failures" gates fail, and the verdict is No evidence.

Claude Code also names every plugin it loaded, with its folder, at the start of its stream. The harness reads that on every trial: a trial that loaded another copy of the plugin, or a plugin that was to be off, is recorded as an error with the reason `isolation`.

A copy of one of the plugin's skills in a user-scope skill folder (`~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`: where a skills installer puts them, in a run with Grok also `~/.cursor/skills` and every `[skills] paths` entry of the Grok config, and in a run with Antigravity also `~/.gemini/config/skills`, `~/.gemini/skills`, `~/.gemini/antigravity-cli/skills` and every plugin in `~/.gemini/config/plugins`, at any depth) loads in every arm, whatever the run switches off. The run warns at its start, and the "Plugin loaded from the version under test" gate fails with the folder named. Move the copy away for the run.

### Where isolation stops

- **The CLIs keep filesystem access.** They run with their permission prompts off, as you. The read-only request is in the suite's prompt, not enforced. Use a workspace you can restore, and versions you would run yourself: a plugin under test runs its hooks and MCP servers in Claude Code.
- **Only the plugin under test is isolated.** Your other plugins, your user-level skills, your MCP servers and connectors, and your own instruction files (`CLAUDE.md`, `AGENTS.md`) still load in every arm, the same in each. In Grok, what lives only in its own home (plugins and skills installed in Grok itself) does not load: the run's Grok home holds your config, your instructions and your sign-in, nothing else. An agent that finds no skill for a task goes looking with what it has: your instructions can send it to your notes or to a connected service, and what it reads there ends up in the transcript. Switch a plugin off with `--also-disable`, and for a run that must not see your setup at all, run it under a user account or a machine that has none.
- **A `none` arm is no plugin, not no knowledge.** A user-level skill with the same name as a skill of the plugin fails the isolation gate, and can fail the smoke check for `none`. That is the check doing its job.
- **Antigravity is isolated less than Codex and Grok.** It runs on your real home, because with another home `agy` is not signed in. So nothing of yours is hidden from it, only checked: its user-level skill folders and installed plugins are searched for copies of the plugin's skills, and a copy fails the isolation gate, but every other skill, plugin, rule (`~/.gemini/GEMINI.md`, `~/.gemini/config/rules/`) and MCP server of yours loads in every arm, and an installed copy of the plugin under test stays on, hooks included. Each trial's conversation is saved in your `~/.gemini/antigravity-cli/` folder, and no switch is known (not verified) that keeps what it learns (its knowledge items) from reaching the next trial. What `agy` sends to its own services beyond the model calls is not known. Its default mode, `request-review`, with stdin closed is not the full approval the other agents run with: simple commands ran without a review in a probe, and what a step that waits for one does is not known (the trial's time limit ends one that hangs). Read an Antigravity result as a smoke signal next to the other agents, not as a clean comparison.
- **Session residue.** Codex and Grok sessions, and Grok's session search index, go with their temporary homes. Claude Code saves no session.
- **Codex and Grok sign-in.** The run works on a copy of each CLI's sign-in file. If a CLI renews its sign-in during a run, the renewed token is deleted with the copy, and that CLI may ask you to sign in again.
- **Codex may not pass the environment on.** When its config sets `shell_environment_policy`, its shell gets only part of the environment, and a tool that reads `ATLAS_CONFIG` may then read your usual config. The prompt names the workspace either way.
- **Search indexes.** A search tool with one index per machine indexes one folder. The suite's `config_inherit` passes such a tool on only when the run uses that folder. On any other workspace the agents search with grep and file reads.

## What gets hidden

The agents must not find the answer key or earlier results.

- The copy of a version never holds the cases file, nor anything inside a `.local/` folder at any depth, whatever link leads there.
- The work area (test folders, exported versions, the temporary Codex and Grok homes with their copies of your sign-in) is `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/eval-work/<run-id>-<hash>/`: outside every checkout and outside the results folder. It is removed when the run ends. A relative `XDG_CACHE_HOME` is ignored. The run stops before anything is made when the work area, links followed, would be inside a plugin folder, a configured checkout, the plugin's source, a version's folder, or any other Git checkout, one that ignores it included: Git could commit the sign-in copies there, and an install could copy them.
- A cases file inside the workspace: its folder is moved out for the run and put back after. Keep it in a subfolder of its own.
- `--hide` moves further paths inside the workspace out for the run. Tracked files get Git's skip-worktree bit meanwhile, so the workspace's repository shows no deletion.
- A results folder inside the workspace is refused: pass `--out` somewhere else.
- A workspace, or a path to hide, inside the checkout of the plugin under test or inside its installed copy (an `installed` version) is refused: hiding moves files and marks them in that checkout's index. Use a copy of the folder as the workspace.
- The state folder, the data folder or a configured checkout's `.compound/.local/` inside the workspace (earlier results, feedback) is reported with a warning, not moved: other tools write there while a run is on. Use another workspace, or name it with `--hide` when nothing else is writing to it.

Hidden paths wait in `<results>/hidden/` until the run ends. The run says so at its start, and `--cleanup` lists what an interrupted run still holds there. The folders are checked before anything is made: a command that is refused leaves nothing behind.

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

The default results folder is the plugin's private folder, `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/`, for a plugin whose checkout is in the Atlas config: `<checkout>` is the main checkout the run measures (the one `--repo` names, else the first configured checkout that lists the plugin), so a worktree shares it and a fork that lists the same plugin keeps its own runs, and its own `.gitignore` (one line, `*`) keeps the folder out of Git (the run refuses a `.compound/.local/` Git could commit). `--resume` looks for the run in the same checkout first, then in every other folder that holds runs, the same list analytics reads: a run of a `--repo` the config did not name then is still found once it does. A run found in another checkout's folder resumes with that `--repo` (the run keeps its checkout, see `checkout` below). For a repository that is one plugin it is `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>/<plugin>/evals/<machine>/<run-id>/`, since an install copies the plugin folder whole. For any other plugin it is `<data folder>/evals/<plugin>/<machine>/<run-id>/`. `--out` overrides both; inside a git checkout it is used only where git ignores it. The run id is `<YYYY-MM-DD>-<HHMMSS>-<suite>-<four random characters>`: every new run gets a folder of its own, also when two start in the same second. The folder is private (mode 700): transcripts hold whatever the agents read.

`manifest.json` is rewritten whole as trials finish. Its main keys:

| Key | Meaning |
| --- | --- |
| `run_id`, `machine`, `plugin`, `suite`, `scorer`, `harness` | What this run is |
| `status` | `running`, `complete`, `interrupted` or `failed` |
| `complete` | `true` only when every planned trial has a result, the run recorded its end-of-run check and scoring ran. The `analytics` skill's `eval_trials` and `eval_pairs` hold complete runs whose derived files were read whole; `eval_runs`, `eval_trials_all` and `eval_pairs_all` hold every run |
| `started`, `ended` | UTC |
| `versions` | Name → kind, ref or source path, resolved commit, a hash of the copy the agents were handed |
| `agents` | Name → CLI version, the model asked for (`model`) and, when the CLI's stream names it, the model id that answered (`model_id`) |
| `reps`, `cases`, `case_ids`, `split`, `plan`, `planned`, `counts` | The plan (`plan` lists the exact trials, fixed before the first one starts), and trials by status: `ok`, `error`, `timeout`, `quota`, `skipped` |
| `cases_sha256`, `cases_sha256_end`, `versions_changed` | The end-of-run check: the cases file at the start and at the end, and the versions whose copy changed during the run. A run that never reached this check is not complete |
| `smoke`, `disabled`, `user_skill_copies` | The smoke results, the plugin ids switched off, and the user-scope skill folders that hold a copy of one of the plugin's skills |
| `baseline`, `primary`, `verdicts`, `gates` | The decision, as in the report |
| `checkout` | The main checkout the run measured, where its results folder and its summary go. A run keeps it: a later start that measures another checkout (another `--repo`, or the run's folder given to another with `--out`) is refused before anything runs. A run made before the field existed has none, and writes no summary |
| `derived_rows` | The rows scoring wrote to each derived file: `trials` and `pairs`. A complete run has a row of `trials.jsonl` for every trial of `plan` |
| `summary` | The path of the run's summary for the repository (below), or why it was not written |

A trial's statuses: `ok`, `error` (the CLI failed, or the reason is `session`, `isolation`, `changed` (the copy of the version the trial was handed, Antigravity's own copies in its working folder included, no longer had its hash when the trial ended) or `evidence`: an `ok` marker whose record or file listing is gone), `timeout`, `quota` (the provider refused for lack of balance or rate), `skipped` (its smoke check failed). Everything but `ok` is an infra failure: counted, shown, and left out of the pairs.

### The summary for the repository

When a run of a plugin whose checkout is in the Atlas config is complete, scoring also writes `<plugin folder>/.compound/evals/results/<run-id>.json` in the checkout the run measured (`checkout` in the manifest, when the config still names it and it lists the plugin, else the report's line says why there is none: a main checkout whose catalog does not list the plugin, such as a plugin that is only on a linked worktree's branch, or a run that records no checkout; its main checkout, like the results folder: when you work on the change in a linked worktree, copy the file into the worktree's plugin folder to commit it on that branch). It holds the run id, the start date, the plugin, the suite, the versions (name, kind, and the ref, installed id or plugin version), the agents with their CLI version and model, the pass rates and the scorer's scores per case, agent and version, the totals with errors, tokens and cost, the verdicts and the gates. A case keeps its id there only when the cases file marks it `"private": false`; any other case is named by its place in the file, `#1`, `#2` (a place, not a hash: a hash of a short id is easy to guess). The suite keeps its name only when every case of the file is marked so; any other suite is `private`, and so is the suite's part of a run id the harness made, in the file and in its name. It never holds a transcript, an answer, a case's text or prompt, a path, a commit (the feedback tool's scrub reads a commit hash as an id) or the machine tag (its default comes from the host name).

Before it is written, the text goes through the same scrub the feedback tool runs on an issue (`feedback.py scrub`): the exact text the file gets, with every letter as itself and not as a JSON escape, and every string of it once more as it decodes. A blocked hit, or a scrub that cannot run (an `ATLAS_COMPOUND_SCRUB` list that cannot be read), writes nothing. The report says either way, on the line `Summary for the repository:`, by rule and place and never by the text that was blocked, with the items to check when the scrub only flags some. An incomplete run writes no summary.

The file is yours to commit, with the pull request that changes the plugin. Nothing in the harness commits it, stages it or pushes it. A copy of a version leaves `.compound/evals/results/` out, and so does the `path:` version's uncommitted-changes check: a summary is output, and writing one changes no version. `claude plugin eval` reads a case from a folder that holds `case.yaml` or `prompt.md` (its help text, Claude Code 2.1.337), so the summaries are never taken for cases.

Each row of `derived/trials.jsonl` has `run_id`, `machine`, `plugin`, `suite`, `agent`, `model` (the model that answered that trial), `version`, `case`, `kind`, `split`, `rep`, `status`, `secs`, `passed`, then the scorer's metrics, cost and tokens as flat columns.

## Resume and recovery

Run the same command again with the same `--out` (or `--resume <run-id>`) to continue: finished trials are kept, skipped ones run again, and `--retry-failed` repeats the failed ones. An `ok` trial whose record or file listing is missing or corrupt runs again too, and so does one whose marker does not record that its copy of the version still had its hash when it ended (`tree_ok`), and so does a trial whose marker cannot be read or records a status that is not a final one (`ok`, `error`, `timeout`, `quota`, `skipped`): scoring reads such a marker as a pending trial too, never as a result. When the end-of-run check of an earlier start found a version's copy changed, every trial of that version runs again, those of agents this start does not resume included: a fresh copy's clean check never passes trials it did not cover. A resume with `--skip-smoke` keeps no earlier smoke result for the arms it runs, so the "Smoke checks" gate says the check was not run.

**A results folder holds one experiment.** The manifest stores the exact trials before the first one starts. A later start may add an agent. Anything else that differs is refused with "use a fresh results folder": the cases file, the selected cases, the split, the repeats, the versions, the workspace, the hidden paths, the plugins switched off, an agent's model or CLI version, the machine, the harness version. Scoring reads the planned trials and no other, and refuses a folder that holds a result outside the plan. The cases file is read once per run: the bytes that are hashed are the bytes the prompts come from, and scoring compares the hash of the file it grades with before it believes a number.

Every change outside the results folder is written to a journal before it is made: the work area (with the Codex and Grok homes in it), each hidden path, each agent process and each judge. The journal is replayed backward on exit, on an interrupt, on a termination signal, when the terminal closes (a hang-up signal), and at the next start. Copied sign-in files are deleted first, whatever else fails. The work area is always the results folder's own: a path named in the folder's manifest or journal, which may have been copied from another results folder, is never erased. In the same way, a hidden path is put back only by an entry whose kept copy is in this results folder's `hidden/`, under the same relative path: a journal copied from another results folder is reported, never replayed. The report and the run log are never written through a link. A journal entry this version does not write (an earlier version edited Grok's own trust file) is kept and reported, never dropped.

Each agent and judge starts in a process group of its own with a watcher beside it, which ends the whole group when the trial ends (a process the agent started in that group that outlives it too, but not one that left the group with `setsid` or a new process group: see Limits) and when the harness dies, a `kill -9` included. A run that was killed outright cannot clean up the rest. It stays `running` in its manifest. The next start of any run, or this command, undoes what it left and marks it `interrupted`:

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py" --cleanup
```

Runs are registered in `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/eval-runs/` while they are on, which is how a later run finds them. Recovery comes first, before the new run looks up its own cases file, which may be among the files the killed run holds. With nothing registered, `--cleanup` creates nothing.

**An agent of the killed run may still be running**, when its watcher was stopped too. The journal has its process id and start time. While that process is alive, cleanup deletes the copied credentials, restores nothing else, names the process and exits non-zero. The same happens when cleanup cannot tell: no start time was recorded and the id is in use, or `ps` failed. The message says how to resolve it. Stop it yourself (`kill <pid>`), then run `--cleanup` again. The harness never signals a process from a record: the id could belong to something else by then. A new run stops while an interrupted run still holds files of its workspace.

If a hidden file's place was taken while it was hidden, cleanup keeps both copies and prints both paths. Move the one you do not want somewhere safe and run `--cleanup --out <results>` again. When the two copies are identical (the same files, folders and links at the same paths, with the same modes and bytes), the kept one is simply removed. Keep the results folder until cleanup succeeds: the hidden copies wait in it.

Scoring never turns an interrupted run into a complete one. A run that was cut before its end-of-run check stays `interrupted` when you score it: resume it. Scoring stops before it reads a trial, writes a row or asks a judge when the cases file's hash differs from the one the run was planned with. An `ok` trial whose evidence is gone is shown as an `error` row with the reason `evidence`, and never counts toward completion: the counts come from the results that stand. `--judge` needs a results folder that is yours and private (mode 700), since the Codex judge works on a copy of your credentials.

## Limits

Known and accepted, each a rare case:

- A program that already has a file open when the run hides it, across two devices, can write to the original after it was copied; that write is lost.
- An agent or judge is recorded in the journal right after it starts. An interrupt, a termination or a hang-up in between waits for the entry, and a journal write that fails ends the agent and waits for it before the error goes on. Only a `kill -9` of the harness in that instant leaves it unrecorded: its watcher still ends it, and when the watcher was killed too, cleanup can restore files under it.
- A CLI that never names its model in its stream records the model as `default`, so a change of that CLI's default between two starts goes unnoticed: pass `--model` for every agent of a run you plan to resume.
- A results folder on a volume that is unplugged after a crash cannot be recovered until it is back, and a new run on the same workspace is not warned meanwhile.
- The trials of a run killed before its end-of-run check are covered by the check of the start that resumes them, on a fresh copy with the same hash: a write into the killed run's copy is not seen.
- A results folder copied while its run holds hidden files, then cleaned up, replays the journal of the run it was copied from: copy a results folder only after its run has ended.
- A scorer started again while the judge of a killed scorer still runs can erase that judge's work area: stop the old judge first.
- Recovery checks the agent process it recorded, not the tool processes that agent started: a tool that outlives its agent after a kill can find its files restored under it.
- A file put back where a hidden one was, with the same bytes and mode but other extended attributes, counts as the same file, and the kept copy is deleted.
- A plugin installer that switches the active install of the plugin under test between the run's checks and its copy is not seen.
- A results folder renamed after a kill strands its work area, with the copied sign-ins: run `--cleanup` before you move it.
- Smoke results and cached judge votes are not tied to one attempt of a trial: a resume keeps both from an earlier start.
- The Grok home copy keeps only the main sign-in file: MCP servers that keep a sign-in of their own, and requirements kept in your Grok home, are not carried over.
- A run stops only for the managed settings files and system configs named above. Telemetry pins in macOS device management (for Claude Code, Codex and Grok) and Claude Code's settings managed from a server are not read: on a managed machine, check them before a run.
- An ignore rule that re-includes a results file by a name the check does not try leaves it stageable: the check tries random names, each fixed name a run writes (`report.md`, `manifest.json` and the others) and one name of each kind under `raw/` and `derived/`, not every trial's own file name.
- A process an agent starts that leaves its process group (`setsid`, or a new group of its own) is not ended with the trial or the run: the watcher ends the group it was given. Which agent CLIs start tools that way is not checked.
- An interrupt that arrives in the same instant as a failed journal write can skip ending the agent there: its watcher ends it when the harness exits.
- A `kill -9` of the harness leaves the copied sign-ins (Codex's and Grok's `auth.json`, mode 600) in the work area until the next start of any run, or `--cleanup`, removes them.
- Each watcher is started with its agent's whole command line, so the trial's prompt, or a judge's evidence, is in the process list twice while the agent runs: the agent's own command line carries it already.
- Trials keep your MCP servers. A server whose own settings point it at your real agent home (for example an `env` entry that sets `CODEX_HOME`) runs there, outside the trial's home: check those settings before a run.

## The self-test

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/selftest.py"
```

No model call and no network. It runs in a throwaway folder with a throwaway home, state and cache, with git pointed at a decoy repository through the environment (the decoy must come out untouched), and covers the stream parsers of the four CLIs, the links Antigravity's trials get, both scorers, the pair and case comparisons, the verdict, version specs, the export of a commit without a write to its repository, the settings that switch installed copies off, the disposable Codex and Grok homes (a fresh one per trial), telemetry off for every agent and judge and the managed settings that stop a run, the journal, a killed run cleaned up by the next one (and refused while its agent is alive), the fixed plan and the resume rules, the judges' command lines, the manifest, the default results paths and the importer for `claude plugin eval`.
