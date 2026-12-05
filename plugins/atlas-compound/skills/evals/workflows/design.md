# Workflow: Design an eval

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `workflows/` folder. That skill's SKILL.md gives the real path.

**Purpose**: turn real failures into a small set of cases that can tell one version of a plugin from another, before any money is spent.

## Steps

### 1. Name the decision

Write one sentence: which decision this eval feeds, and what would change it. "Merge the new lookup skill if it finds the current note more often than the one on main, and never loses a case that works today." An eval with no decision behind it produces a table nobody acts on.

Then name the two things you compare: the baseline (what runs today, or no plugin) and the candidate.

### 2. Collect real failures

Cases come from what happened, not from what you imagine might. Look, in this order:

1. **Feedback entries** for the plugin: the `status` skill lists them, and each one names a behavior someone saw and wanted changed.
2. **The session log**, if it is on: the `analytics` skill shows which skills load and which tool calls fail. A session where the skill should have loaded and did not, or loaded and went wrong, is case material.
3. **Issues and review comments** on the plugin's repository.
4. **Behavior that must keep working**: what the plugin does well today and a change could break.

For each failure, write down the request as the user typed it, what happened, and what should have happened. If you cannot say what should have happened in a way a program can check, it is not a case yet.

If there are no real failures to start from, say so to the user and propose a handful of plain cases for the main behaviors, marked as a first draft.

### 3. Choose the path

| The question | Path |
| --- | --- |
| One version, Claude Code only: does the skill load, use the right tool, write the file | `claude plugin eval`, in the plugin's own `.compound/evals/` folder. Read `reference/plugin-eval.md` |
| Version against version, other agents, a real folder, or private cases | The harness. Read `reference/cases.md` |

The two do not exclude each other: a plugin can keep a few native cases as a quick check and a harness suite for real comparisons.

A plugin with no skill (commands, hooks or agents only) is measured in Claude Code alone, on either path: Codex, Grok and Antigravity load a plugin's skills and nothing else of it.

### 4. Write the cases

One behavior per case. Write the prompt as the user would, without the words of the expected answer and without naming the skill you hope loads.

| Kind of case | What it shows | Typical `expect` |
| --- | --- | --- |
| Trigger | A request the skill is for loads it and gets the job done | `skill_loaded`, plus the outcome: `files_exist`, `answer_matches` |
| No-trigger | A request it is not for leaves it alone | `skill_not_loaded`, and the right answer anyway |
| Outcome | The answer or the files are right, however the agent got there | `answer_matches`, `answer_excludes`, `files_exist`, or the `retrieval` keys |
| Regression | Something that works today keeps working | Any of the above, with `"regression": true` |

Rules that keep cases honest:

- **Check the outcome, not the route.** Prefer "the file exists and the answer names berth 4" to "it called this tool, then that one". Use `max_calls` and `tools_not_used` only for a route that is itself the failure.
- **Every trigger case has a no-trigger neighbor.** A description that loads the skill on everything passes every trigger case.
- **Against `none`, grade the outcome only.** With no plugin there is no skill to load, so `skill_loaded` can only fail on that side: six such cases reach Better by construction and show nothing. Keep `skill_loaded` for one version against another, where both sides can load the skill.
- **Gold needs a date.** Set `as_of` to the day you checked the expected answers. A case about a fact that moves needs checking again before each use.
- **A case the baseline already passes every time tells you nothing about an improvement.** Keep a few as regression cases and spend the rest on what fails today.
- **Give a case its files.** A content case that needs a file gets it through `files`. Each trial starts in a fresh folder with only those.

### 5. Split the cases

Mark about a third `"split": "held-out"` and do not look at them while you change the plugin. Tune on `--split dev`. When you think you are done, run the held-out cases once, as a run of its own (a results folder holds one experiment, so the split cannot change on a resume): that result is the one to report. A suite you tuned against will always look good.

### 6. Size it for the effect you expect

The verdict counts cases, not trials: repeats of one case are not independent. Count how many cases can change sides.

| Untied cases | Won | Lost | Exact p | Reads as |
| --- | --- | --- | --- | --- |
| 5 | 5 | 0 | 0.063 | No evidence, even with a clean sweep |
| 6 | 6 | 0 | 0.031 | The smallest result that can say Better |
| 8 | 7 | 1 | 0.070 | No evidence |
| 9 | 8 | 1 | 0.039 | Better, if the lost case did not pass before |
| 12 | 10 | 2 | 0.039 | The same |
| 20 | 15 | 5 | 0.041 | The same |
| 20 | 13 | 7 | 0.263 | No evidence |

A small suite only shows a big effect. Ten cases where the candidate wins six and ties four is a result. Ten cases where it wins three, loses two and ties five is noise, whatever the pass rates look like. If you expect a small improvement, either write many more cases or accept "No evidence" and decide on other grounds.

Repeats (`--reps`) do not add cases. They make each case's result steadier: two or three are enough for behavior that varies from run to run.

### 7. Decide where the cases live

- **Invented cases** may ship: fictional names, fictional notes, nothing from a real session. The fixtures in `{SKILL_DIR}/harness/fixtures/` are the model.
- **Real cases stay private.** Put them in the folder named by `ATLAS_COMPOUND_CASES` in the Atlas config (the `setup` skill writes the key) and run them by suite name. Never commit them to a public repository, and never paste a real prompt into an issue or a pull request.
- Native cases for `claude plugin eval` live in the plugin's `.compound/evals/` folder and ship with it, so they are invented by definition.

### 8. Pilot before the full run

A pilot calls models like any run: tell the user its trials, cost and the model of each agent, as step 1 of `workflows/run.md` says, and get their yes first. **Stop and wait.** Then run one trigger case and one no-trigger case, one repeat, on one agent, baseline and candidate. Read both transcripts. You are checking the cases, not the plugin:

- Did the baseline fail for the reason you wrote the case for?
- Did a grader pass or fail on a technicality (a regular expression that matches the question echoed back, a path that any answer would contain)?
- Did the prompt leak the answer?

Fix the cases, then go to `workflows/run.md`. **Stop and wait** for the user's yes on the cases file before a full run: they know which failures matter.
