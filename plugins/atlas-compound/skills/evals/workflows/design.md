# Workflow: Design an eval

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

Turn real failures into a small set of cases that can tell one version from another, before any money is spent.

### 1. Name the decision

One sentence: the decision this eval feeds, and what would change it ("merge the new lookup skill if it finds the current note more often than main does, and loses no case that works today"). Then name the baseline (what runs today, or `none`) and the candidate.

### 2. Collect real failures

Look, in this order: feedback entries for the plugin (the `status` skill), the session log (the `analytics` skill: a skill that should have loaded and did not, or loaded and went wrong), issues and review comments, and behavior that must keep working. For each, write the request as the user typed it, what happened, and what should have happened in a way a program can check. Without that last part it is not a case yet.

With no real failures, say so and propose a few plain cases for the main behaviors, marked as a first draft.

### 3. Choose the path

By the table in SKILL.md: `claude plugin eval` (read `reference/plugin-eval.md`) or the harness (read `reference/cases.md`). A plugin can keep both. A plugin with no skill (commands, hooks or agents only) is measured in Claude Code alone: the other agents load only a plugin's skills.

### 4. Write the cases

One behavior per case. Write the prompt as the user would, without the words of the expected answer and without naming the skill you hope loads.

| Kind | Shows | Typical `expect` |
| --- | --- | --- |
| Trigger | A request the skill is for loads it and gets the job done | `skill_loaded`, plus the outcome: `files_exist`, `answer_matches` |
| No-trigger | A request it is not for leaves it alone | `skill_not_loaded`, and the right answer anyway |
| Outcome | The answer or the files are right, however the agent got there | `answer_matches`, `answer_excludes`, `files_exist`, or the `retrieval` keys |
| Regression | Something that works today keeps working | Any of these, with `"regression": true` |

- **Check the outcome, not the route.** Use `max_calls` and `tools_not_used` only when the route is itself the failure.
- **Every trigger case has a no-trigger neighbor**, or a description that loads the skill on everything passes.
- **Against `none`, grade the outcome only.** `skill_loaded` can only fail where there is no plugin, so such cases show only that the plugin exists. Keep it for one version against another.
- **Gold has a date.** `as_of` is the day you checked the expected answers. Check a fact that moves again before each use.
- **A case the baseline always passes shows no improvement.** Keep a few as regressions and spend the rest on what fails today.
- **Give a case its files** with `files`: each trial starts in a fresh folder with only those.

### 5. Split the cases

Mark about a third `"split": "held-out"` and do not look at them while you change the plugin. Tune on `--split dev`. When you are done, run the held-out cases once, as a run of their own: that is the result to report.

### 6. Size it for the effect you expect

The verdict counts cases, not trials: repeats of one case are not independent. Count the cases that can change sides.

| Untied cases | Won | Lost | Exact p | Reads as |
| --- | --- | --- | --- | --- |
| 5 | 5 | 0 | 0.063 | No evidence, even with a clean sweep |
| 6 | 6 | 0 | 0.031 | The smallest result that can say Better |
| 8 | 7 | 1 | 0.070 | No evidence |
| 9 | 8 | 1 | 0.039 | Better, if the lost case did not pass before |
| 12 | 10 | 2 | 0.039 | The same |
| 20 | 15 | 5 | 0.041 | The same |
| 20 | 13 | 7 | 0.263 | No evidence |

A small suite only shows a big effect: six wins and four ties in ten cases is a result, three wins, two losses and five ties is noise. For a small expected improvement, write many more cases, or accept No evidence and decide on other grounds. `--reps` makes each case's result steadier (two or three for behavior that varies) and adds no cases.

### 7. Decide where the cases live

- **Invented cases** may ship. `{SKILL_DIR}/harness/fixtures/` is the model.
- **Real cases** go in the folder `ATLAS_COMPOUND_CASES` names (the `setup` skill writes the key) and run by suite name. Never commit them to a public repository, and never paste a real prompt into an issue or a pull request.
- **Native cases** for `claude plugin eval` sit in the plugin's `.compound/evals/` and ship with it, so they are invented.

### 8. Pilot before the full run

A pilot calls models: tell the user its trials, cost and each agent's model, as in step 1 of `workflows/run.md`, and get their yes. **Stop and wait.** Run one trigger and one no-trigger case, one repeat, on one agent, baseline and candidate, and read both transcripts. You are checking the cases, not the plugin: did the baseline fail for the reason you wrote the case for, did a grader pass or fail on a technicality (a pattern that matches the echoed question, a path any answer contains), did the prompt leak the answer?

Fix the cases. Before a full run (`workflows/run.md`), the user approves the cases file: they know which failures matter. **Stop and wait.**
