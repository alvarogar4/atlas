# Plugin eval in Claude Code

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

`claude plugin eval` runs the cases a plugin keeps in its `.compound/evals/` folder, each in a temporary home that holds only that plugin, and by default runs every case again with no plugin. One run compares one version with no plugin, in Claude Code only: for two versions, other agents, a real folder or private cases, use the harness.

## The native format

A case is `<plugin>/.compound/evals/<case>/prompt.md` with its `<plugin>/.compound/evals/<case>/graders/*.md`. `claude plugin eval init --bare <name>` writes a blank one: move it there. Run the command with no `--eval-dir`: when the plugin has no `evals/` folder at its root, it finds `.compound/evals/` below, and a case's id is its path, `.compound/evals/<case>` (`--eval-dir .compound/evals` is refused). If a run finds no case, move the cases to `<plugin>/evals/`.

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

The body is the prompt. `runs` is the number of repeats (default 3), and an unknown key is an error. A grader is one file: its frontmatter names the type, its body says in a sentence what it checks.

```markdown
---
type: regex
pattern: "04:12[\\s\\S]*16:37"
weight: 1
---

The answer gives both times of the tide desk table.
```

| Type | Checks | Keys |
| --- | --- | --- |
| `regex` | The last message | `pattern`. The result also shows `target`, `flags` and `match` |
| `tool_used` | A tool was called | `tool`, with `min` and `max` for a count. `min: 0` with `max: 0` means never |
| `tool_order` | Tools in order | The tool's own docs |
| `file_exists` | A file was written | The tool's own docs |
| `llm`, `baseline` | A model's reading of the answer | Paid. The judge is a small model by default (`--judge-model`) |

`arm: with-only` marks a grader that can only pass with the plugin, such as `tool_used` on the Skill tool: in a run with a no-plugin arm it becomes an indicator that the plugin fired, outside the score. `arm: both` scores it in both arms. A case passes when its score with the plugin reaches `--threshold` (1.0 by default). The format is Claude Code's and it moves: read `claude plugin eval --help` and its docs for every key and flag.

## The wrapper

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/plugin_eval.py" --plugin pier-notes \
  --version new=path:/work/pier-notes --max-cost-usd 2
```

It runs this on a copy of one version:

```text
claude plugin eval <copy of the plugin folder> --no-publish --output-dir <results>/raw --json <results>/raw/result.json --max-cost-usd <usd>
```

Then it reads `<results>/raw/aggregate-result.json` and writes what a harness run writes: `manifest.json` (with `machine`, `status` and `complete`), `derived/trials.jsonl` (a row per run of each arm), `derived/pairs.jsonl` (a row per case) and a short `report.md` that ends with the same three labels. The arm with the plugin is the version you named, the arm without it is the baseline `none`. The native HTML report stays in `<results>/raw/report.html`.

| Flag | Meaning |
| --- | --- |
| `--plugin NAME` | The plugin under test. Required |
| `--version NAME=SPEC` | `ref:<git ref>`, `path:<folder>` or `installed`. Default: `current`, the plugin's folder in the checkout `--repo` names, else in its configured checkout. The name `none` is refused |
| `--repo FOLDER` | The source checkout for a `ref:` and for the default version, and where the results go. A bare repository works for a `ref:` |
| `--out FOLDER` | The results folder. Default: where a harness run goes, with a run id `<date>-<time>-plugin-eval-<four random characters>`. A folder that already holds a native result is refused |
| `--max-cost-usd USD` | The hard ceiling handed to the native command, a positive number. Default 5 |
| `--trust-plugin` | Passes the native `--trust-plugin` |
| `--import-only` | Files a native result already in `<out>/raw` without running anything. With no exit code to go by, it is never `complete`. A folder already filed with the native exit code is refused |
| `-- ...` | The rest goes to the native command: `--case`, `--tag`, `--runs`, `--model`, `--concurrency`, `--threshold` |

**Never published.** The wrapper always passes `--no-publish`, and refuses `--publish-report`, `--output-dir`, `--json`, `--report` and `--max-cost-usd` after `--`, before it touches the results folder. If you run the native command by hand, add `--no-publish` every time.

**Trust.** The native command asks before its first run in a plugin folder it does not know, and stops without a terminal. Every version is a fresh copy, so a run without a terminal needs `--trust-plugin` every time. Pass it only for a plugin whose code and suite you would run yourself, and ask the user first.

The wrapper exits with the native code: 0 when every case reached the threshold, 1 when one did not or the suite could not load, 2 when the run was cut short (the cost ceiling, a credential). A native 0 whose result is not accepted as complete exits 1. A run is `complete` only on native exit 0 with a result of the right shape (each arm run passed, failed, or names its error) that holds every arm run it declares (cases × arms × repeats). Anything else is `failed`, with the reason in the manifest's `error`, the rows, report and native result kept, and the label No evidence. A result that names another plugin is refused. What it says about itself is kept in the manifest under `native`.

Versions are copied as in the harness (a `ref:` with `git archive`, a folder without `.git` and `.local/` but with `.compound/`), and the native command runs on the copy. With no `--version` and no `--out`, it tests the configured source and files the results in `<checkout>/.compound/.local/<plugin>/evals/<machine>/<run-id>/`. It writes no summary to `.compound/evals/results/`: only the harness does.

## The example

`examples/tide-desk/`, at the plugin's root (two folders above `{SKILL_DIR}`, absent when the `evals` skill is installed alone), is an invented plugin with one skill and two cases in its `.compound/evals/`: a tide question that only its table answers, and a sum that must leave the skill alone. Code graders, one run each, a small model: a full run costs about a cent. It sits outside `skills/` because Codex and Grok look for skills at any depth below a plugin's `skills/` folder.

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/plugin_eval.py" --plugin tide-desk \
  --version example=path:"{SKILL_DIR}/../../examples/tide-desk" --max-cost-usd 1 --trust-plugin
```

The same cases in the harness's format, `examples/tide-desk.cases.json`, make a smoke run on any agent (one smoke check and two trials):

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py" --plugin tide-desk \
  --cases "{SKILL_DIR}/../../examples/tide-desk.cases.json" \
  --versions example=path:"{SKILL_DIR}/../../examples/tide-desk" --agents antigravity --reps 1
```

Copy its shape for a suite in your plugin's `.compound/evals/`. A `claude plugin eval` run on atlas-compound itself also finds these cases, and takes the `evals` skill's own folder for one.
