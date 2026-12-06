# Cases and scorers

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `reference/` folder. That skill's SKILL.md gives the real path.

One JSON file holds a suite: what to send, to which scorer, and what a good trial looks like. A new plugin needs a cases file and, at most, a scorer.

## The file

```json
{
  "suite": "berth-log",
  "scorer": "content",
  "as_of": "2030-03-14",
  "note": "Fictional harbor desk. The skill under test writes one line per boat movement.",
  "prompt_prefix": "",
  "prompt_suffix": " Work only in the current folder.",
  "cases": [
    {
      "id": "t01",
      "kind": "trigger",
      "split": "dev",
      "prompt": "Log that the skiff Heron left berth 4 at 06:10, in the berth log format.",
      "files": {"berths.md": "# Berths\n\n| Berth | Boat |\n| --- | --- |\n| 4 | Heron |\n"},
      "expect": {"skill_loaded": ["berth-log"], "files_exist": ["log/*.md"], "answer_matches": ["berth 4"]}
    }
  ]
}
```

| Suite key | Meaning |
| --- | --- |
| `suite` | The suite's name. It ends the run id and labels every row. Default: the file's name |
| `scorer` | Required: `retrieval` or `content`. A file that names none is refused, with the list of scorers |
| `as_of` | The date you last checked the gold answers, as `YYYY-MM-DD`. A case can carry its own |
| `note` | Free text for whoever maintains the file |
| `prompt_prefix`, `prompt_suffix` | Text put before and after every case's prompt. The runner sends prefix + prompt + suffix and adds nothing of its own, whatever the scorer: say here where the notes are (`" My notes are in {workspace}."`) or how the plugin is addressed |
| `env` | Environment variables the agents get, for a plugin that reads one. Example: `{"PIER_NOTES": "{workspace}"}`. A name that starts with `ATLAS_`, or one that points git at a repository, is refused |
| `config` | Keys for the Atlas config file the agents get, for a suite whose plugin reads one. Example: `{"ATLAS_BRAIN_PATH": "{workspace}"}` |
| `config_inherit` | Keys copied from your own config, and only when your config already agrees with every `config` value. A search index belongs to one folder, so it is passed on only when the run uses that folder |
| `cases` | The list of cases |

`{workspace}` in the prefix, the suffix, an `env` value or a `config` value becomes the folder given with `--workspace`. A suite that uses it cannot run without one.

The file is everything the harness knows about the plugin: the runner and the scorers add no wording, no variable and no config of their own.

**The workspace is reference data.** All versions and all trials read the same `--workspace` folder, so it must be something the cases only read, such as a folder of notes. A case that makes the agent write does so in its own working folder: give it `files`, and grade what it left there.

| Case key | Meaning |
| --- | --- |
| `id` | Required and unique. Letters, digits, dots, dashes and underscores. It is part of every file name |
| `prompt` | Required. What the user would type, in the user's words |
| `kind` | A label for the report's tables: `trigger`, `no-trigger`, `recency`, whatever splits your cases usefully |
| `split` | `dev` (the default) or `held-out`. `--split` runs one of them |
| `expect` | What the scorer checks. The keys depend on the scorer |
| `files` | Path → text. Written into the trial's own fresh working folder before the agent starts. Paths stay inside that folder |
| `regression` | `true` marks a behavior that must keep working. If the case passed on the baseline and fails on the new version, the verdict is Worse |
| `as_of` | A gold check date for this case alone |
| `facts` | Free text for the optional blind judges: what they need to tell two answers apart |
| `private` | `true` (the default) or `false`. Only a case marked `false` is ever sent to the blind judges, with its task, its expected answer, its `facts`, both answers and the tool calls' text. Mark it only when all of that may go to Anthropic and OpenAI, and before the run: a run is scored only with the cases file it ran on. The summary for the repository keeps the id of a case marked `false`, and names any other by its place (`#1`); it keeps the suite's name only when every case is marked `false`. A run of a case not marked `false` names its agents with `--agents` |

Escape a backslash twice in JSON when a regular expression needs one: `"v2\\.1\\.4"`.

## The `content` scorer

For what a skill, a command or other plugin content makes the agent do. Every grader is binary, and a trial passes when every grader its case names passes. A grader takes one value or a list. A grader with nothing to check (an empty list, an empty string) is an error in the suite, found when the file is loaded: it would pass every answer.

| `expect` key | Passes when |
| --- | --- |
| `answer_matches` | Every regular expression matches the final answer. Case is ignored |
| `answer_excludes` | No regular expression matches the final answer |
| `skill_loaded` | Each named skill was loaded: a Skill tool call with that name (alone or after `plugin:`), or a read of `<skill>/SKILL.md` that succeeded (a read tool, or a command that prints the file such as `cat` or `sed`). Listing the file, testing for it or searching it is not a load. This is the trigger check |
| `skill_not_loaded` | None of the named skills was loaded. This is the no-trigger check |
| `tools_used` | Each named tool was used. A name is a tool class (`read`, `grep`, `list`, `skill`, `qmd_query`, `qmd_search`, `qmd_get`, `obsidian`, `other`) or a raw tool name such as `Write`. In Codex the raw name is the stream's item type: `command_execution`, `file_change`, `mcp_tool_call`, `web_search` |
| `tools_not_used` | None of the named tools was used |
| `files_exist` | Each pattern matches a file the trial left in its working folder. Patterns are shell-style (`log/*.md`), relative to that folder |
| `files_absent` | No pattern matches a file left there |
| `max_calls` | The trial made at most this many tool calls. Loading a skill is not counted |

Steps (calls, seconds, cost, tokens) are in every row and never decide.

Two cases make the smallest useful suite for a skill: one request that should load it, and one that should not.

```json
{"id": "n01", "kind": "no-trigger", "prompt": "What is 17 times 3? Reply with the number only.",
 "expect": {"skill_not_loaded": ["berth-log"], "answer_matches": ["\\b51\\b"], "files_absent": ["log/*"]}}
```

Codex, Grok and Antigravity load a skill by reading its `SKILL.md`, so `skill_loaded` sees a read. Claude Code uses its Skill tool. The grader accepts both.

A `none` version has no skill to load, so a case with `skill_loaded` always fails there. Against `none`, grade what the trial produced (`files_exist`, `answer_matches`), or the comparison only shows that the plugin exists.

## The `retrieval` scorer

For a plugin that looks things up in a folder of notes. It needs `--workspace`. It grades paths and facts and knows nothing about any plugin: the wording that sends the agent to the notes is the suite's (`prompt_suffix`), and so is any variable the plugin reads (`env`).

| `expect` key | Meaning |
| --- | --- |
| `must_find` | Required, not empty. The notes that hold the answer. Each is an equal share of the citation score |
| `may_find` | Notes that are fair to open. They do not count as waste |
| `current_fact` | A regular expression for the answer that is right today. Leave it out and the case has no latest score |
| `stale_facts` | Regular expressions for answers that used to be right |
| `superseded` | Older notes. Opening one without opening a required note raises the superseded-only flag |

Write paths relative to the workspace, with or without `.md`. End a folder path with `/` to accept any note below it. The scorer strips the workspace prefix and the extension, then looks for the path in the answer and in the tool calls. Distinctive paths avoid accidental matches.

A trial passes when every `must_find` note is cited in the final answer and the answer states the `current_fact`, if the case has one.

| Metric | Meaning |
| --- | --- |
| Found | The share of `must_find` notes cited in the final answer |
| Surfaced | The share that appeared in any tool input or result |
| Latest | Whether the answer states the current fact |
| Stale only | A stale fact in the answer and no current one |
| Superseded only | Old notes opened, required ones never opened |
| Calls and seconds to relevant | Steps and time to the first required note, by a search hit or by opening it |
| Waste | Notes opened that are in neither list |
| First search tool | QMD, grep or Obsidian |

Trial pairs are ranked on found, then latest, then seconds to the first relevant note. Matching is by substring and regular expression: a citation earns credit even when the answer misreads the note, so read the flags and some answers.

## The invented fixtures

`{SKILL_DIR}/harness/fixtures/` holds a small invented vault of notes, a retrieval suite for it (`retrieval-cases.json`, which shows `prompt_suffix` and `env` at work) and a content suite (`content-cases.json`). The self-test reads the two suites and never the vault. The vault with its retrieval suite is a safe first run for a new setup.

## Private cases

Real cases come from real sessions and name real things. They never ship. Keep them in one private folder, name it in the Atlas config as `ATLAS_COMPOUND_CASES` (the `setup` skill writes the key), and give `--cases` a bare suite name: the runner looks for `<name>.json`, then `<name>/cases.json`, in that folder. `--cases` also takes a path.

## Add a scorer

1. Write `{SKILL_DIR}/harness/scorers/<name>.py` with one function: `score(record, meta, case, context)` returns a dict with `passed` (a boolean) and any metrics. `record` is the parsed trial (answer, calls, usage, cost). `meta` has the agent, version, case, repeat and seconds. `context` has the `workspace` and the `files` left in the trial's folder.
2. Add the name to `NAMES` in `{SKILL_DIR}/harness/scorers/__init__.py`.
3. Add its checks to `{SKILL_DIR}/harness/selftest.py`: each rule passing and failing.

A scorer may also define `validate(case)`, which raises on a case it cannot grade (the suite is then refused before any trial runs), `rank(metrics)` for trial pairs, `COLUMNS` for the report's tables and `flags(metrics)` for its flags table. Metrics that are maps become one column per key in `derived/trials.jsonl`.
