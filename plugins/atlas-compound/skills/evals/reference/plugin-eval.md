# Plugin eval in Claude Code

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

`claude plugin eval` runs the cases a plugin keeps in its `.compound/evals/` folder, each in a temporary home that holds only that plugin, and by default again with no plugin. The wrapper runs it on a copy, never publishes, and files the result like a harness run. For two versions, other agents, a real folder or private cases, use the harness.

## The native format

A case is `<plugin>/.compound/evals/<case>/prompt.md` with its `<plugin>/.compound/evals/<case>/graders/*.md`. `claude plugin eval init --bare <name>` writes a blank one: move it there. Run the command with no `--eval-dir`: when the plugin has no `evals/` folder at its root, it finds `.compound/evals/` below, and a case's id is its path (`--eval-dir .compound/evals` is refused). If a run finds no case, move the cases to `<plugin>/evals/`.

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

The types are `regex` (the last message), `tool_used` (`min: 0` with `max: 0` means never), `tool_order`, `file_exists`, and `llm` or `baseline` (a small model's reading of the answer: paid). `arm: with-only` marks a grader that can only pass with the plugin, such as `tool_used` on the Skill tool: with a no-plugin arm it becomes an indicator that the plugin fired, outside the score; `arm: both` scores it in both arms. A case passes when its score with the plugin reaches `--threshold` (1.0 by default). The format is Claude Code's and it moves: read `claude plugin eval --help` and its docs for every key and flag.

## The wrapper

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/harness/plugin-eval.ts" --plugin pier-notes \
  --version new=path:/work/pier-notes --max-cost-usd 2
```

`--help` lists its flags; anything after `--` goes to the native command (`--case`, `--tag`, `--runs`, `--model`, `--concurrency`, `--threshold`). It runs `claude plugin eval` on a copy of one version (as in the harness) with `--no-publish` and the cost ceiling (default $5), and refuses `--publish-report`, `--output-dir`, `--json`, `--report` and `--max-cost-usd` after `--`. With no `--version`, it tests the plugin's folder in the checkout `--repo` names, else in its configured checkout, and files the results there. It then writes what the harness writes: `manifest.json`, `derived/trials.jsonl`, `derived/pairs.jsonl` and a short `report.md` with the same three labels, the arm without the plugin as the baseline `none`.

Run the native command only through the wrapper. On its own, it writes its results, prompts and answers included, to `<plugin>/.compound/evals/results/` in your checkout, and Git does not ignore that folder.

**Trust.** The native command asks before its first run in a plugin folder it does not know, and stops without a terminal. Every version is a fresh copy, so a run without a terminal always needs `--trust-plugin`. Pass it only for a plugin whose code and suite you would run yourself, and ask the user first.

The wrapper exits with the native code: 0 when every case reached the threshold, 1 when one did not or the suite could not load, 2 when the run was cut short (the cost ceiling, a credential). A run is `complete` only with a well-formed result that holds every arm run it declares, on native exit 0, or on exit 1 when no arm run broke and a case fell below the threshold; anything else is `failed`, with the reason in the manifest's `error` and the label No evidence. The native result stays in `<results>/raw/`. After an interrupted run, `--import-only --out <folder>` files a native result already there without running anything; with no exit code to go by, it is never `complete`.

## The example

`examples/tide-desk/`, at the plugin's root (two folders above `{SKILL_DIR}`, absent when the `evals` skill is installed alone), is an invented plugin with one skill and two cases in its `.compound/evals/`: a tide question only its table answers, and a sum that must leave the skill alone. A full run costs about a cent.

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/harness/plugin-eval.ts" --plugin tide-desk \
  --version example=path:"{SKILL_DIR}/../../examples/tide-desk" --max-cost-usd 1 --trust-plugin
```

The same cases in the harness's format, `examples/tide-desk.cases.json`, make a smoke run on any agent (one smoke check and two trials):

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/harness/run.ts" --plugin tide-desk \
  --cases "{SKILL_DIR}/../../examples/tide-desk.cases.json" \
  --versions example=path:"{SKILL_DIR}/../../examples/tide-desk" --agents antigravity --reps 1
```

Copy its shape for a suite in your plugin's `.compound/evals/`. A `claude plugin eval` run on atlas-compound itself also finds these cases, and takes the `evals` skill's folder for a case.
