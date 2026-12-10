# Workflow: Design an eval

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

### 1. Name the decision

One sentence: the decision this eval feeds, and what would change it ("merge the new lookup skill if it finds the current note more often than main does, and loses no case that works today"). Then name the baseline (what runs today, or `none`) and the candidate.

### 2. Collect real failures

Look, in this order: feedback entries for the plugin (the `status` skill), the session log (the `analytics` skill: a skill that should have loaded and did not, or loaded and went wrong), issues and review comments, and behavior that must keep working. For each, write the request as the user typed it, what happened, and what should have happened in a way a program can check: without that, it is not a case yet. With no real failures, say so and propose a few plain cases for the main behaviors, marked as a first draft.

### 3. Choose the path

By the table in SKILL.md: `claude plugin eval` (`reference/plugin-eval.md`) or the harness (`reference/cases.md`), or both. A plugin with no skill is measured in Claude Code alone.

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
- **Against `none`, grade the outcome only**: `skill_loaded` can only fail where there is no plugin.
- **Gold has a date** (`as_of`). Check a fact that moves again before each use.
- **A case the baseline always passes shows no improvement.** Keep a few as regressions and spend the rest on what fails today.

### 5. Split the cases

Mark about a third `"split": "held-out"` and do not look at them while you change the plugin; tune on `--split dev`. When you are done, run the held-out cases once, on their own: that is the result to report.

### 6. Size it for the effect you expect

The verdict counts cases, not trials. Six wins and no loss is the smallest result that can say Better (five of five is still No evidence), so a small suite only shows a big effect. For a small expected improvement, write many more cases, or accept No evidence and decide on other grounds. `--reps` (two or three for behavior that varies) steadies each case and adds no cases.

### 7. Decide where the cases live

Invented cases may ship (`{SKILL_DIR}/harness/fixtures/` is the model), and native cases for `claude plugin eval` ship in the plugin's `.compound/evals/`, so they are invented. Real cases go in the folder `ATLAS_COMPOUND_CASES` names (the `setup` skill writes the key) and run by suite name. Never commit them to a public repository, and never paste a real prompt into an issue or a pull request.

### 8. Pilot before the full run

A pilot calls models: budget it as in step 1 of `workflows/run.md` and get the user's yes. **Stop and wait.** Run one trigger and one no-trigger case, one repeat, on one agent, baseline and candidate, and read both transcripts. You are checking the cases: did the baseline fail for the reason you wrote the case for, did a grader pass or fail on a technicality (a pattern that matches the echoed question, a path any answer contains), did the prompt leak the answer?

Fix the cases. Before a full run, the user approves the cases file: they know which failures matter. **Stop and wait.**
