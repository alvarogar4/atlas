# Cases and scorers

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

One JSON file is a suite: what to send, to which scorer, and what a good trial looks like. It is all the harness knows about the plugin: the runner and the scorers add no wording, variable or config of their own.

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
| `suite` | The name. It ends the run id and labels every row. Default: the file's name |
| `scorer` | Required: `retrieval` or `content` |
| `as_of` | The date you last checked the gold answers, `YYYY-MM-DD`. A case can carry its own |
| `note` | Free text for maintainers |
| `prompt_prefix`, `prompt_suffix` | Text put before and after every prompt, with nothing else added: say here where the notes are (`" My notes are in {workspace}."`) or how the plugin is addressed |
| `env` | Variables the agents get, such as `{"PIER_NOTES": "{workspace}"}`. A name that starts with `ATLAS_`, or one that points git at a repository, is refused |
| `config` | Keys of the Atlas config the agents get, such as `{"ATLAS_BRAIN_PATH": "{workspace}"}` |
| `config_inherit` | Keys copied from your own config, only when it agrees with every `config` value: a search index belongs to one folder |
| `dependencies` | Other plugins the cases need, by name, such as `["tide-kit"]`. Every version gets the same copy of each (`reference/harness.md`) |
| `cases` | The list of cases |

`{workspace}` becomes the `--workspace` folder, and a suite that uses it needs one. The workspace is reference data that every version and trial reads: a case that makes the agent write does so in its own working folder (give it `files`) and is graded there.

| Case key | Meaning |
| --- | --- |
| `id` | Required and unique: letters, digits, dots, dashes, underscores. Part of every file name |
| `prompt` | Required. What the user would type |
| `kind` | A label for the report's tables: `trigger`, `no-trigger`, `recency`, whatever splits your cases |
| `split` | `dev` (the default) or `held-out`. `--split` runs one |
| `expect` | What the scorer checks |
| `files` | Path → text, written into the trial's fresh working folder before the agent starts. Paths stay inside it |
| `regression` | `true`: if the case passed on the baseline and fails on the new version, the verdict is Worse |
| `as_of` | This case's gold date |
| `facts` | What the blind judges need to tell two answers apart |
| `private` | `true` (the default) or `false`. Only a case marked `false` goes to the blind judges (`workflows/decide.md`) and keeps its id in the repository summary. A run with any case not marked `false` must name its agents with `--agents` |

Patterns are JavaScript regular expressions, case ignored. Escape a backslash twice in JSON: `"v2\\.1\\.4"`.

## The `content` scorer

For what a skill, a command or other plugin content makes the agent do. A trial passes when every grader its case names passes. A grader takes one value or a list, and one with nothing to check is an error in the suite.

| `expect` key | Passes when |
| --- | --- |
| `answer_matches` | Every pattern matches the final answer |
| `answer_excludes` | None matches |
| `skill_loaded` | Each named skill was loaded: a Skill tool call with that name (alone or after `plugin:`), or a successful read of `<skill>/SKILL.md` (a read tool, or a command that prints it such as `cat` or `sed`). Listing, testing for or searching the file is no load |
| `skill_not_loaded` | None of the named skills was loaded |
| `tools_used` | Each named tool was used: a class (`read`, `grep`, `list`, `skill`, `qmd_query`, `qmd_search`, `qmd_get`, `obsidian`, `other`) or a raw name such as `Write`. In Codex the raw name is the item type: `command_execution`, `file_change`, `mcp_tool_call`, `web_search` |
| `tools_not_used` | None of them was used |
| `files_exist` | Each shell-style pattern (`log/*.md`) matches a file the trial left in its working folder |
| `files_absent` | No pattern matches |
| `max_calls` | At most this many tool calls, skill loads not counted |

The smallest useful suite for a skill is two cases: one that should load it, and one that should not.

```json
{"id": "n01", "kind": "no-trigger", "prompt": "What is 17 times 3? Reply with the number only.",
 "expect": {"skill_not_loaded": ["berth-log"], "answer_matches": ["\\b51\\b"], "files_absent": ["log/*"]}}
```

## The `retrieval` scorer

For a plugin that looks things up in a folder of notes. It needs `--workspace`, grades paths and facts, and knows nothing about the plugin: the wording that sends the agent to the notes is the suite's (`prompt_suffix`), and so is any variable the plugin reads (`env`).

| `expect` key | Meaning |
| --- | --- |
| `must_find` | Required, not empty. The notes that hold the answer, each an equal share of the citation score |
| `may_find` | Notes that are fair to open, not counted as waste |
| `current_fact` | A pattern for the answer that is right today. Without it, the case has no latest score |
| `stale_facts` | Patterns for answers that used to be right |
| `superseded` | Older notes. Opening one without opening a required note raises the superseded-only flag |

Write paths relative to the workspace, with or without `.md`, and end a folder with `/` to accept any note below it; any other path matches that note whole. The scorer looks for each path in the answer and in the tool calls, where a read also counts for the note its path resolves to from the folder it ran in, so prefer distinctive paths. A trial passes when every `must_find` note is cited in the final answer and the answer states the `current_fact`, when the case has one.

| Metric | Meaning |
| --- | --- |
| Found | The share of `must_find` notes cited in the final answer |
| Surfaced | The share that appeared in any tool input or result |
| Latest | Whether the answer states the current fact |
| Stale only | A stale fact in the answer and no current one |
| Superseded only | Old notes opened, required ones never |
| Calls and seconds to relevant | Steps and time to the first required note, by a search hit or by opening it |
| Waste | Notes opened that are in neither list |
| First search tool | QMD, grep or Obsidian |

Trial pairs rank on found, then latest, then seconds to the first relevant note. A citation earns credit even when the answer misreads the note: read the flags and some answers.

## Fixtures and private cases

`{SKILL_DIR}/harness/fixtures/` holds an invented vault of notes with its retrieval suite (`retrieval-cases.json`, with `prompt_suffix` and `env` at work: a safe first run for a new setup), and a content suite (`content-cases.json`).

Real cases stay in the folder `ATLAS_COMPOUND_CASES` names (the `setup` skill writes the key). `--cases <name>` looks there for `<name>.json`, then `<name>/cases.json`. `--cases` also takes a path.

## Add a scorer

1. Write `{SKILL_DIR}/harness/scorers/<name>.ts` with `score(record, meta, case, context)`, returning an object with `passed` (a boolean) and any metrics. `record` is the parsed trial (answer, calls, usage, cost), `meta` has the agent, version, case, repeat and seconds, and `context` the `workspace` and the `files` left in the trial's folder.
2. Add the module to `SCORERS` in `{SKILL_DIR}/harness/scorers/index.ts`.
3. Add tests, each rule passing and failing (`bun test`).

A scorer may also define `validate(case)` and `needs(context)`, which throw on a case it cannot grade or a run that lacks what it needs, before any trial, `rank(metrics)` for trial pairs, `COLUMNS` for the report's tables and `flags(metrics)` for its flags table. Metrics that are maps become one column per key in `derived/trials.jsonl`.
