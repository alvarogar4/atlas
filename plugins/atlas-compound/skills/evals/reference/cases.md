# Cases and scorers

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

One JSON file is a suite: what to send, to which scorer, and what a good trial looks like. The harness adds no wording, variable or config of its own.

```json
{
  "suite": "berth-log",
  "scorer": "content",
  "as_of": "2030-03-14",
  "prompt_suffix": " Work only in the current folder.",
  "cases": [
    {"id": "t01", "kind": "trigger", "prompt": "Log that the skiff Heron left berth 4 at 06:10.",
     "files": {"berths.md": "| Berth | Boat |\n| --- | --- |\n| 4 | Heron |\n"},
     "expect": {"skill_loaded": ["berth-log"], "files_exist": ["log/*.md"], "answer_matches": ["berth 4"]}},
    {"id": "n01", "kind": "no-trigger", "prompt": "What is 17 times 3? Reply with the number only.",
     "expect": {"skill_not_loaded": ["berth-log"], "answer_matches": ["\\b51\\b"], "files_absent": ["log/*"]}}
  ]
}
```

| Suite key | Meaning |
| --- | --- |
| `suite` | The name, in the run id and every row. Default: the file's name |
| `scorer` | Required: `retrieval` or `content` |
| `as_of` | The date you last checked the gold answers, `YYYY-MM-DD`. A case can carry its own |
| `note` | Free text for maintainers |
| `prompt_prefix`, `prompt_suffix` | Text before and after every prompt, such as `" My notes are in {workspace}."` |
| `env` | Variables the agents get, such as `{"PIER_NOTES": "{workspace}"}`. A name that starts with `ATLAS_`, or one that points git at a repository, is refused |
| `config` | Keys of the Atlas config the agents get, such as `{"ATLAS_PIER_FOLDER": "{workspace}"}` |
| `config_inherit` | Keys copied from your own config, only from the place that agrees with every `config` value: your exported variables, else your config file. An exported folder never takes the file's other keys with it. The run warns, before the first trial, of each key the agents will not get |
| `dependencies` | Other plugins the cases need, by name, such as `["tide-kit"]`. Every version gets the same copy of each (`reference/harness.md`) |
| `tools` | The plugin's own command-line tools, for the graders that name tool classes (**Tools** below) |
| `cases` | The list of cases |

`{workspace}` becomes the `--workspace` folder, and a suite that uses it needs one. Every version and trial reads the workspace and can write there, so a case that makes the agent write does it in its own working folder (give it `files`) and is graded there.

| Case key | Meaning |
| --- | --- |
| `id` | Required and unique: letters, digits, dots, dashes, underscores. Part of every file name |
| `prompt` | Required. What the user would type |
| `kind` | A label for the report's tables, such as `trigger` or `no-trigger` |
| `split` | `dev` (the default) or `held-out`. `--split` runs one |
| `expect` | What the scorer checks |
| `files` | Path → text, written into the trial's fresh working folder before the agent starts |
| `regression` | `true`: if it passed on the baseline and fails on the new version, the verdict is Worse |
| `as_of` | This case's gold date |
| `facts` | What the blind judges need to tell two answers apart |
| `private` | `true` (the default) or `false`. Only a case marked `false` goes to the blind judges (`workflows/decide.md`) |

Patterns are JavaScript regular expressions, case ignored. Escape a backslash twice in JSON: `"v2\\.1\\.4"`.

## Tools

The graders read every tool call as classes: `read`, `grep` (a text or file-name search), `list`, `skill` (a read of a skill's own files) and `other`, plus the classes a suite declares for its plugin's own programs:

```json
"tools": {
  "programs": {"pier-find": "ATLAS_PIER_FIND_CMD"},
  "search": {"find_query": ["pier-find query"], "find_search": ["pier-find search"]},
  "read": {"find_get": ["pier-find get"]},
  "other": {"find_check": ["pier-find status", "pier-find collection list"]}
}
```

`programs` names each program and the Atlas config key that holds its path (or `null`). The run records where the agents' config points it, when that is an absolute path with no space (`programs` in `manifest.json`), so the program counts whatever that file is named; otherwise it counts by its own name, case aside. Under `search`, `read` and `other`, each class lists the commands that make it: the program, then the words that follow it, options and `key=value` words left out; the longest that fits wins. Class names are lower case. A declared program running a command no class lists is `other`. A program named by a variable the line gives no value (`"$FIND" query`) is the declared program whose command it runs: when several fit, one the run has a path for, then the first declared.

Each program of a shell call counts, in order (`harness/shell.ts` splits the line): after `;`, `&&`, `||`, a pipe or a new line, in `$( )`, behind `xargs`, `find -exec`, `bash -c` and launchers such as `timeout` or `bunx`. Quoted text and here-documents run nothing. A grep that only filters the output of the program before it (`pier-find status | grep Path`) is no search, unless that program lists files (`find . | grep x`); a filter that drops lines (`ls | grep -v tmp`) never is, and neither is a `find` that only leaves files out (`-not -path`). `find -name x -exec grep` is one search. A call's one class (the report's counts and `max_calls`) is its first action in this order: the suite's searches and reads, `grep`, `read`, `list`, the suite's other classes, `skill`, `other`. A call that reads a skill and searches is a search, and counts as a call.

The split expands nothing. What it gets wrong:

- A program after `&&` or `||` counts even when it would not run.
- Backticks, arrays, `case` patterns and `$( )` more than eight deep are not read.
- A folder set by `cd` inside `( )` holds for the rest of the line, when a search or a read of a skill's files is told from one of the notes.
- A skill's file named through a variable (`cat "$s/reference/a.md"`) is a `read`, not a `skill`.
- Only the first `-exec` of a `find` counts.
- After `--`, a grep pattern that starts with a dash (`grep -- -r`) is read as an option.

Score a run with the atlas-compound version that made it: a suite written before `tools` existed names classes this version does not know, and the scoring stops.

## The `content` scorer

For what a skill, a command or other plugin content makes the agent do. A trial passes when every grader its case names passes. A grader takes one value or a list; an empty one is an error.

| `expect` key | Passes when |
| --- | --- |
| `answer_matches` | Every pattern matches the final answer |
| `answer_excludes` | None matches |
| `skill_loaded` | Each named skill was loaded: a Skill tool call with that name, or a successful read that prints `<skill>/SKILL.md`. Listing or searching the file is no load |
| `skill_not_loaded` | None of the named skills was loaded |
| `tools_used` | Each named tool was used: a class (**Tools** above) or a raw name such as `Write` (in Codex, the item type such as `command_execution`). Each program of a shell call counts, so a grep chained after a `cat` is used |
| `tools_not_used` | None of them was used, by any command |
| `files_exist` | Each shell-style pattern (`log/*.md`) matches a file the trial left in its working folder |
| `files_absent` | No pattern matches |
| `max_calls` | At most this many tool calls, skill loads not counted. A shell call is one call, however many commands it chains |

## The `retrieval` scorer

For a plugin that looks things up in a folder of notes. It needs `--workspace` and grades paths and facts; the suite gives the wording that sends the agent to the notes (`prompt_suffix`) and any variable the plugin reads (`env`).

| `expect` key | Meaning |
| --- | --- |
| `must_find` | Required, not empty. The notes that hold the answer, each an equal share of the citation score |
| `may_find` | Notes that are fair to open, not counted as waste |
| `current_fact` | A pattern for the answer that is right today. Without it, the case has no latest score |
| `stale_facts` | Patterns for answers that used to be right |
| `superseded` | Older notes. Opening one without opening a required note raises the superseded-only flag |
| `first_search` | The search classes the first search may be: `grep` or a class the suite declares under `tools.search`, counted program by program, a search chained after a skill read included |
| `found_by` | The search classes that must find the answer, such as `vault_links` for links: a call of one shows a `must_find` note before any search of text does. Looking up another note first, or listing file names, is fine |
| `tools_not_used` | Classes no program may be, such as `find_query` or `find_check`: a built-in class or one the suite declares |

Paths are relative to the workspace, with or without `.md`; a folder ending in `/` accepts any note below it. The scorer looks for each path in the answer and the tool calls, so prefer distinctive ones. A trial passes when the final answer cites every `must_find` note and states the `current_fact`, when the case has one, and, when the case names `first_search`, `found_by` or `tools_not_used`, the agent used the right tool ("wrong tool" in the flags otherwise).

The report's metrics: found (share of `must_find` notes cited in the answer), surfaced (share seen in any tool call), latest, stale only, superseded only, calls and seconds to the first relevant note, waste (notes opened in neither list), the first search (each class's share) and right tool. A call reads when any of its programs is `read` or a class under `tools.read`, after a search in the same call too; a declared program may name a note `<program>://<collection>/<path>`, read from the workspace. Trial pairs rank on found, then latest, then right tool, then seconds to the first relevant note. A citation earns credit even when the answer misreads the note: read the flags and some answers.

## Fixtures

`{SKILL_DIR}/harness/fixtures/` holds an invented vault with its retrieval suite (`retrieval-cases.json`, a safe first run for a new setup) and a content suite (`content-cases.json`).

## Add a scorer

Write `{SKILL_DIR}/harness/scorers/<name>.ts` with `score(record, meta, case, context)` returning `passed` and any metrics (the existing scorers show the arguments), add it to `SCORERS` in `scorers/index.ts`, and test each rule passing and failing (`bun test`). Optional: `validate(case, tools)` and `needs(context)` throw before any trial on a case it cannot grade or a run that lacks what it needs; `rank(metrics)` orders trial pairs; `COLUMNS` and `flags(metrics)` shape the report, and a metric that is a map becomes one column per key.
