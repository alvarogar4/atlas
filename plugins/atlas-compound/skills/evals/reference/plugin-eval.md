# Plugin eval in Claude Code

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `reference/` folder. That skill's SKILL.md gives the real path.

Claude Code ships `claude plugin eval`. It runs the cases a plugin keeps in its `.compound/evals/` folder, each in a temporary home that holds only that plugin, and by default runs every case a second time with no plugin at all. Use it as it is where it fits. This file says where that is, what the native format looks like, and what the wrapper adds.

## When to use it, and when the harness

| Question | Use |
| --- | --- |
| Does the skill load on this request, and stay out of that one? | `claude plugin eval` |
| Did it call the right tool, in the right order? Did it write the file? | `claude plugin eval` |
| Is the plugin worth having at all, in Claude Code? | `claude plugin eval` (its no-plugin arm) |
| Is version B better than version A? | The harness |
| Does it hold in Codex, Grok and Antigravity? | The harness |
| Does it work on a real folder of the user's? | The harness |
| The cases come from real sessions and cannot sit in the plugin's repository | The harness, with private cases |

`claude plugin eval` is Claude Code only, and one run compares one version of the plugin with no plugin, never two versions with each other.

## The native format

Cases live in the plugin's committed `.compound/` folder: `<plugin>/.compound/evals/<case>/prompt.md` and `<plugin>/.compound/evals/<case>/graders/*.md`. `claude plugin eval init --bare <name>` writes a blank one; move it there.

Run the command with no `--eval-dir`. Checked with Claude Code 2.1.337: when the plugin has no `evals/` folder at its root, the command looks for an `evals/` folder anywhere below the plugin, so it finds `.compound/evals/`, and a case's id is then its path, `.compound/evals/<case>`. `--eval-dir .compound/evals` is refused (it takes a plain folder name only), and the manifest key `experimental.evals` pointing at another folder was not honored. A later version of Claude Code may look in the root `evals/` folder only: if a run finds no case, move the cases back to `<plugin>/evals/`. The wrapper reads the ids as the result gives them, slashes included.

```markdown
---
description: A tide question about Pelican Quay. Only the plugin's table holds the answer.
runs: 1
max_turns: 6
timeout_seconds: 180
model: haiku
allowed_tools: [Skill]
tags: [trigger]
---

When is slack water at Pelican Quay?
```

The body is the prompt. `runs` is the number of repeats (the tool's default is 3), and an unknown key is an error.

A grader is one file. Its frontmatter names the type, and its body says in a sentence what it checks.

```markdown
---
type: regex
pattern: "04:12[\\s\\S]*16:37"
weight: 1
---

The answer gives both times of the tide desk table.
```

| Type | Checks | Keys seen working |
| --- | --- | --- |
| `regex` | The last message | `pattern`. The result also shows `target`, `flags` and `match` |
| `tool_used` | A tool was called | `tool`, and `min` and `max` for a count. `min: 0` with `max: 0` means never |
| `tool_order` | Tools in order | See the tool's own docs |
| `file_exists` | A file was written | See the tool's own docs |
| `llm`, `baseline` | A model's reading of the answer | Paid. The judge defaults to a small model (`--judge-model`) |

`arm: with-only` marks a grader that can only pass with the plugin, such as a `tool_used` on the Skill tool. In a run with a no-plugin arm it becomes an indicator that the plugin fired and stays out of the score. `arm: both` scores the grader in both arms.

A case passes when its score with the plugin reaches `--threshold` (1.0 by default).

The table above is what a run of the shipped example showed on Claude Code 2.1.337. For every key and flag, read `claude plugin eval --help` and the Claude Code docs: the format is theirs and it moves.

## The wrapper

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/plugin_eval.py" --plugin pier-notes \
  --version new=path:/work/pier-notes --max-cost-usd 2
```

It runs this, for a copy of one version of the plugin:

```text
claude plugin eval <copy of the plugin folder> --no-publish --output-dir <results>/raw --json <results>/raw/result.json --max-cost-usd <usd>
```

Then it reads `<results>/raw/aggregate-result.json` and writes what a harness run writes: `manifest.json` (with `machine`, `status` and `complete`), `derived/trials.jsonl` (one row per run of each arm), `derived/pairs.jsonl` (one row per case) and a short `report.md` that ends with the same three labels. The arm with the plugin becomes the version you named, and the arm without it becomes the version `none`, which is the baseline. The native HTML report stays in `<results>/raw/report.html`.

| Flag | Meaning |
| --- | --- |
| `--plugin NAME` | The plugin under test. Required |
| `--version NAME=SPEC` | `ref:<git ref>`, `path:<folder>` or `installed`. Default: `current`, the plugin's folder in the checkout `--repo` names, else in its configured checkout. The name `none` is the native arm without the plugin, so it is refused |
| `--repo FOLDER` | The source checkout for a `ref:` and for the default version, and where the results go. A bare repository works for a `ref:` |
| `--out FOLDER` | The results folder. Default: the same place as a harness run, with a run id of its own (`<date>-<time>-plugin-eval-<four random characters>`). A folder that already holds a native result is refused, and so is one inside a git checkout that git does not ignore: every run gets a folder of its own |
| `--max-cost-usd USD` | The hard ceiling handed to the native command: a positive number. Default 5. It is the wrapper's flag: a second one after `--` is refused |
| `--trust-plugin` | Passes the native `--trust-plugin` |
| `--import-only` | File a native result that is already in `<out>/raw`, without running anything. With no exit code to go by, the run it files is never `complete`. A folder whose run was already filed with the native exit code is refused |
| `-- ...` | Everything after `--` goes to the native command: `--case`, `--tag`, `--runs`, `--model`, `--concurrency`, `--threshold` |

**The report is never published.** Without `--no-publish`, `claude plugin eval` uploads its report to claude.ai when the account supports it. The wrapper always passes `--no-publish` and refuses `--publish-report`, `--output-dir`, `--json`, `--report` and `--max-cost-usd` after `--`. It checks the flags before it touches the results folder. If you run the native command by hand, add `--no-publish` yourself, every time.

**Trust.** The native command asks before its first run in a plugin folder it does not know, and without a terminal it stops instead. `--trust-plugin` answers yes. Every version is copied into a new folder for the run, so the flag is needed on every run that has no terminal. Pass it only for a plugin whose code and eval suite you would run yourself, and ask the user first.

The wrapper exits with the native command's code: 0 when every case reached the threshold, 1 when one did not or the suite could not load, 2 when the run was cut short (the cost ceiling, a credential). When the native command exits 0 but the wrapper does not accept its result as complete, the wrapper exits 1.

A run is filed as `complete` only when the native command ended with exit code 0, its result has the shape of a result (each arm run says whether it passed, or names the error that stopped it), and the result holds every arm run it declares (cases × arms × repeats). Anything else is filed as `failed`, with the reason in the manifest's `error`: the rows, the report and the native result are kept, and the label is No evidence. The result also has to be for the plugin you named: one that names another plugin is refused. What the result says about itself (its plugins, its root folder, the number of runs it declares) is kept in the manifest under `native`.

Every version is a copy in the work area, like in the harness: a `ref:` is exported with `git archive`, a `path:` or `installed` folder is copied without `.git` and `.local/`, with its `.compound/` folder and the cases in it. The native command is pointed at the copy, so it cannot write into your plugin folder. The default command, with no `--version` and no `--out`, tests the configured source and files the results in its private folder, `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/`, which Git ignores (the harness's `reference/harness.md` has the case of a repository that is one plugin). A run of this wrapper writes no summary to `.compound/evals/results/`: only the harness does.

## The example

`examples/tide-desk/` at the plugin's root (two folders above `{SKILL_DIR}`) is an invented plugin with one skill and a suite of two cases in its `.compound/evals/`: a tide question that only the plugin's table can answer, and a sum that must leave the skill alone. Both use code graders and one run each, on a small model, so a full run costs about a cent. It sits outside `skills/` on purpose: Codex and Grok look for skills at any depth below a plugin's `skills/` folder, and would load the example's as a skill of atlas-compound. With the `evals` skill installed alone, without the plugin, there is no example.

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/plugin_eval.py" --plugin tide-desk \
  --version example=path:"{SKILL_DIR}/../../examples/tide-desk" --max-cost-usd 1 --trust-plugin
```

The same cases in the harness's format are in `examples/tide-desk.cases.json`, beside the example, for a smoke run on any agent, Antigravity included (one version: one smoke check and two trials):

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py" --plugin tide-desk \
  --cases "{SKILL_DIR}/../../examples/tide-desk.cases.json" \
  --versions example=path:"{SKILL_DIR}/../../examples/tide-desk" --agents antigravity --reps 1
```

Copy its shape for a suite of your own, in your plugin's `.compound/evals/` folder. Note that `claude plugin eval` reads cases from every `evals/` folder below a plugin (checked with Claude Code 2.1.337), so a run on atlas-compound itself also finds this example's cases, and takes the `evals` skill's own folder for one.
