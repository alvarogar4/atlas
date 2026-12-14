# Workflow: Decide

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

### 1. Check that the run counts

Go on only if `manifest.json` in the results folder has `complete: true`. A run that is `running`, `interrupted` or `failed` is finished first (`workflows/run.md`) or reported as unfinished. Then read the last two sections of `report.md`.

### 2. Read the gates

The report's gate table says, for the primary agent, what held and why a gate failed. A failed gate makes the label No evidence, and nothing it measured is believed.

| Gate | When it failed |
| --- | --- |
| Smoke checks | Fix the isolation and run again. Nothing below means anything |
| Plugin loaded from the version under test | Move the copy it names away for the run |
| Infra failures | Resume with `--retry-failed`, or report how many trials are missing |
| Cases file unchanged | Score with the file the run used, resume, or run again |
| Versions unchanged | Run again: you do not know what was tested |
| One model and one machine | Run again in one place, one model per agent |
| Every planned trial has a result | Resume |

### 3. Read the verdict

The report ends with one line per version against the baseline, for the primary agent.

| Label | Rule |
| --- | --- |
| **Better** | It wins more cases than it loses, the exact sign test over the untied cases is below 0.05, no case that passed on the baseline fails on it, and every gate passed |
| **Worse** | A case marked `regression` passed on the baseline and fails on it, or it loses more cases than it wins with the sign test below 0.05; and every gate passed |
| **No evidence** | Everything else |

No evidence is the common outcome and a result: this suite, at this size, cannot show a difference.

The case is the unit: a case passes when more than half its repeats pass, and the version with the higher pass share over the repeats both finished wins it. Read the Wilson intervals (two of two is 100%, between 34% and 100%). The trial-level table shows direction and never decides.

`--primary codex` scores again for that agent; report a difference between agents as a finding of its own.

### 4. Read the transcripts

Before you repeat a label, read the cases the new version won and lost and the trials under "Flags" (`raw/runs/<agent>-<version>-<case>-r<rep>.record.json`: the answer and the tool calls). Did it pass for the reason the case exists, fail on a technicality, or find the answer where it should not (an earlier result, the cases file)? A wrong grader: fix the cases file and run again.

### 5. Measure the noise when it matters

When a result is close or the decision expensive, run the baseline against itself (`--versions a=ref:origin/main b=ref:origin/main`, same cases and agents) and report what it wins as the noise band next to the result.

### 6. Report

1. The label and its reason, as the report words it.
2. What ran: the plugin, the versions with their commits, the agents with model and CLI version, the cases and repeats, the suite's `as_of`.
3. The cases won, lost and tied, and the pass rates with their intervals.
4. What you read, and anything a grader got wrong.
5. What is missing: failed gates, skipped agents, trials cut for budget.
6. The recommendation and what would change it. On No evidence, the next step: more cases of the kind that separated the versions, or a decision on other grounds.

Leave the machine tag and absolute paths out of anything for an issue or a pull request.

**Stop and wait** after reporting: merging, releasing or changing the plugin on the strength of an eval is the user's call.

## Blind judges

`score.ts --judge` asks OpenAI (through Codex) and Anthropic (through Claude Code) to compare each pair of trials blind. Their votes are advisory, paid, and never change a label: use them when the code graders cannot see what matters, and say so.

Both providers get each pair's task, expected answer, `facts`, both answers and both trials' tool calls (so whatever the agents read in the workspace), and nothing else. Only cases marked `"private": false` are sent, and `--judge` is refused when none is. Mark a case only with the user's yes, for a case whose text and workspace may go to both providers, and before the run: a run is scored only with the cases file it ran on. **Stop and wait.** Each judge keeps no session and has only its own provider's sign-in: the Claude judge has no tool, MCP server or plugin, and the Codex judge may only read.
