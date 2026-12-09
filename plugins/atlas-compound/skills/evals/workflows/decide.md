# Workflow: Decide

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

### 1. Check that the run counts

Go on only if `complete` is `true` in the results folder's `manifest.json`. A run that is `running`, `interrupted` or `failed` is finished first (`workflows/run.md`) or reported as unfinished. Then read the last two sections of `report.md`.

### 2. Read the gates

What has to hold, for the primary agent, before any number is believed. A failed gate makes the label No evidence.

| Gate | Fails when | Do |
| --- | --- | --- |
| Smoke checks | An agent did not load the version under test, or the checks were skipped | Fix the isolation and run again. Nothing below means anything |
| Plugin loaded from the version under test | A trial loaded another copy, or a user-scope folder holds a copy of a skill (the gate names it) | Move the copy away for the run |
| Infra failures | A trial timed out, hit a quota or errored | Resume with `--retry-failed`, or report how many are missing |
| Cases file unchanged | Its hash moved, or the run never reached its end-of-run check | Score with the file the run used, resume, or run again |
| Versions unchanged | A version's copy changed, or the end-of-run check is missing | Run again: you do not know what was tested |
| One model and one machine | The trials ran on more than one | Run again in one place, one model per agent |
| Every planned trial has a result | A trial never ran | Resume |

### 3. Read the verdict

The report ends with one line per version against the baseline, for the primary agent.

| Label | Rule |
| --- | --- |
| **Better** | It wins more cases than it loses, the exact sign test over the untied cases is below 0.05, no case that passed on the baseline fails on it, and every gate passed |
| **Worse** | A case marked `regression` passed on the baseline and fails on it, or it loses more cases than it wins with the sign test below 0.05; and every gate passed |
| **No evidence** | Everything else |

No evidence is the common outcome and it is a result: this suite, at this size, cannot show a difference. With fewer than six untied cases Better is out of reach.

The case is the unit: per case, the higher pass share over the repeats both versions finished wins, and a case passes when more than half its repeats pass. Read the Wilson intervals: two of two is 100%, between 34% and 100%. The trial-level table (speed, finer measures) shows direction and never decides.

Score again with `--primary codex` (or another agent) for that agent's verdict, and report a difference between agents as a finding of its own.

### 4. Read the transcripts

Before you repeat a label, read the cases the new version won and lost and the trials under "Flags" (`raw/runs/<agent>-<version>-<case>-r<rep>.record.json`: the answer and the tool calls). Did it pass for the reason the case exists, fail on a technicality, or find the answer where it should not (an earlier result, the cases file, a note outside the workspace)? Three wins from one lucky regular expression are zero wins. If a grader was wrong, fix the cases file and run again.

### 5. Measure the noise when it matters

When a result is close or the decision is expensive, run the baseline against itself (`--versions a=ref:origin/main b=ref:origin/main`, same cases and agents). Whatever it shows is noise: if an A/A run wins two cases out of ten, a real run that wins three has shown nothing. Report the noise band next to the result.

### 6. Report

In this order:

1. The label and its reason, as the report words it.
2. What ran: the plugin, the versions with their commits, the agents with model and CLI version, the cases and repeats, the suite's `as_of`.
3. The cases won, lost and tied, and the pass rates with their intervals.
4. What you read, and anything a grader got wrong.
5. What is missing: failed gates, skipped agents, trials cut for budget.
6. The recommendation and what would change it. On No evidence, the next step: more cases of the kind that separated the versions, or a decision on other grounds.

Leave the machine tag and absolute paths out of anything for an issue or a pull request.

The line `Summary for the repository:` of `report.md` names the run's summary file (`reference/harness.md`). Tell the user it is theirs to commit with the pull request that changes the plugin, with the items the line asks to check. **Never commit, stage or push it yourself.** On `NOT WRITTEN`, report what the scrub blocked, and do not write the file by hand.

**Stop and wait** after reporting. Merging, releasing or changing the plugin on the strength of an eval is the user's call.

## Blind judges

`score.ts --judge` asks OpenAI (through Codex) and Anthropic (through Claude Code) to compare each pair of trials blind. Their votes are advisory, paid, and never change a label. Use them when the code graders cannot see what matters, and say that you did.

Each pair's task, expected answer, `facts`, both answers and both trials' tool calls (so whatever the agents read in the workspace) go to both providers. So only cases marked `"private": false` are sent; the rest are counted in the report, and `--judge` is refused when no case is marked. Mark a case only with the user's yes, for a case whose text and workspace may go to both providers, and before the run: a run is scored only with the cases file it ran on. **Stop and wait.** The judges get nothing else and keep no session, each with only its own provider's sign-in: the Claude judge has no tool, MCP server or plugin, and the Codex judge may only read.
