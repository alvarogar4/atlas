# Plugin eval in Claude Code

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `reference/` folder. That skill's SKILL.md gives the real path.

Claude Code ships `claude plugin eval`. It runs the cases a plugin keeps in its own `evals/` folder, each in a temporary home that holds only that plugin, and by default runs every case a second time with no plugin at all. Use it as it is where it fits. This file says where that is, what the native format looks like, and what the wrapper adds.

## When to use it, and when the harness

| Question | Use |
| --- | --- |
| Does the skill load on this request, and stay out of that one? | `claude plugin eval` |
| Did it call the right tool, in the right order? Did it write the file? | `claude plugin eval` |
| Is the plugin worth having at all, in Claude Code? | `claude plugin eval` (its no-plugin arm) |
| Is version B better than version A? | The harness |
| Does it hold in Codex and Grok? | The harness |
| Does it work on a real folder of the user's? | The harness |
| The cases come from real sessions and cannot sit in the plugin's repository | The harness, with private cases |

`claude plugin eval` is Claude Code only, and one run compares one version of the plugin with no plugin, never two versions with each other.

## The native format

Cases live in the plugin: `<plugin>/evals/<case>/prompt.md` and `<plugin>/evals/<case>/graders/*.md`. `claude plugin eval init --bare <name>` writes a blank one.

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
uv run --no-project --quiet python -I "{SKILL_DIR}/harness/plugin_eval.py" --plugin pier-notes \
  --version new=path:/work/pier-notes --max-cost-usd 2
```

It runs this, for one version of the plugin:

```text
claude plugin eval <plugin folder> --no-publish --output-dir <results>/raw --json <results>/raw/result.json --max-cost-usd <usd>
```

Then it reads `<results>/raw/aggregate-result.json` and writes what a harness run writes: `manifest.json` (with `machine`, `status` and `complete`), `derived/trials.jsonl` (one row per run of each arm), `derived/pairs.jsonl` (one row per case) and a short `report.md` that ends with the same three labels. The arm with the plugin becomes the version you named, and the arm without it becomes the version `none`, which is the baseline. The native HTML report stays in `<results>/raw/report.html`.

| Flag | Meaning |
| --- | --- |
| `--plugin NAME` | The plugin under test. Required |
| `--version NAME=SPEC` | `ref:<git ref>`, `path:<folder>` or `installed`. Default: `current`, the plugin's folder in its configured checkout |
| `--repo FOLDER` | The source checkout for a `ref:` |
| `--out FOLDER` | The results folder. Default: the same place as a harness run, with a run id that ends in `plugin-eval` |
| `--max-cost-usd USD` | The hard ceiling handed to the native command. Default 5 |
| `--trust-plugin` | Passes the native `--trust-plugin` |
| `--import-only` | File a native result that is already in `<out>/raw`, without running anything |
| `-- ...` | Everything after `--` goes to the native command: `--case`, `--tag`, `--runs`, `--model`, `--concurrency`, `--threshold` |

**The report is never published.** Without `--no-publish`, `claude plugin eval` uploads its report to claude.ai when the account supports it. The wrapper always passes `--no-publish` and refuses `--publish-report`, `--output-dir`, `--json` and `--report` after `--`. If you run the native command by hand, add `--no-publish` yourself, every time.

**Trust.** The native command asks before its first run in a plugin folder it does not know, and without a terminal it stops instead. `--trust-plugin` answers yes. A `ref:` version is unpacked in a new folder every time, so it needs the flag on every run. Pass it only for a plugin whose code and eval suite you would run yourself, and ask the user first.

The wrapper exits with the native command's code: 0 when every case reached the threshold, 1 when one did not or the suite could not load, 2 when the run was cut short (the cost ceiling, a credential). A run that was cut short is filed as `failed`, never `complete`.

A `ref:` version is exported with `git archive` into the work area, like in the harness. A `path:` or `installed` version is read where it stands. With `--output-dir` set, the native command writes its results there and not into the plugin's folder.

## The example

`{SKILL_DIR}/examples/tide-desk/` is an invented plugin with one command and a suite of two cases: a tide question that only the plugin's table can answer, and a sum that must leave the command alone. Both use code graders and one run each, on a small model, so a full run costs about a cent.

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/harness/plugin_eval.py" --plugin tide-desk \
  --version example=path:"{SKILL_DIR}/examples/tide-desk" --out /tmp/tide-desk-eval --max-cost-usd 1 --trust-plugin
```

Copy its shape for a suite of your own, in your plugin's `evals/` folder. The example lives under `examples/` so that it is never taken for an eval of this plugin.
