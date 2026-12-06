# Workflow: Decide

`{SKILL_DIR}` is the `evals` skill's folder: its SKILL.md gives the path.

Turn a finished run into a decision someone can defend: Better, Worse or No evidence, with the reason and what was read to check it.

### 1. Check that the run counts

Go on only if `complete` is `true` in the results folder's `manifest.json`. A run that is `running`, `interrupted` or `failed` is finished first (`workflows/run.md`) or reported as unfinished. Then read the last two sections of `report.md`.

### 2. Read the gates

What has to hold before any number is believed, for the primary agent, per version against the baseline:

| Gate | It fails when | Do |
| --- | --- | --- |
| Smoke checks | An agent did not load the plugin from the version under test, or found it with no plugin, or the checks were skipped | Fix the isolation and run again. Nothing below means anything |
| Plugin loaded from the version under test | A trial loaded another copy of the plugin or one that was to be off, or a user-scope skill folder holds a copy of one of its skills (the gate names the folder) | The same: move the copy away for the run |
| Infra failures | A trial timed out, hit a quota or errored | Resume with `--retry-failed` until none is left, or report how many are missing |
| Cases file unchanged | Its hash differs between the start, the end and now, or the run never reached its end-of-run check | Score with the file the run used, resume, or run again |
| Versions unchanged | A version's copy changed during the run, or the run never reached its end-of-run check | Run again: you do not know what was tested |
| One model and one machine | The comparison's trials ran on more than one model or machine | Run again in one place, with one model per agent |
| Every planned trial has a result | A trial never ran | Resume |

A failed gate makes the label No evidence, and the reason says which way the cases pointed.

### 3. Read the verdict

The report ends with one line per version against the baseline, for the primary agent.

| Label | Rule |
| --- | --- |
| **Better** | It wins more cases than it loses, the exact sign test over the untied cases is below 0.05, no case that passed on the baseline fails on it, and every gate passed |
| **Worse** | A case marked `regression` passed on the baseline and fails on it, or it loses more cases than it wins with the sign test below 0.05; and every gate passed |
| **No evidence** | Everything else |

No evidence is the common outcome and it is a result: this suite, at this size, cannot show a difference. With fewer than six untied cases Better is out of reach, and the report says so.

- **The case is the unit.** For each case, the repeats with a result on both versions are averaged per version: a repeat missing on one side is left out on both. The higher pass share wins the case, and equal shares tie.
- **A case passes** on a version when more than half of its scored repeats pass. "Pass to fail" lists the cases that passed on the baseline and do not on the new version.
- **Pass rates come with Wilson intervals.** Two of two reads 100%, with an interval from 34% to 100%. Read the interval.
- **The trial-level table** ranks by the scorer's finer measure, such as seconds to the first relevant note. It shows direction and speed and never decides.

Score again with `--primary codex` (or another agent) for that agent's verdict, and report a difference between agents as a finding of its own.

### 4. Read the transcripts

Before you repeat a label, take the cases the new version won and lost from the "Cases" table and the trials in "Flags", and read `raw/runs/<agent>-<version>-<case>-r<rep>.record.json`: the answer and the tool calls in order (the `.jsonl` beside it is the full stream). Did it pass for the reason the case exists, fail on a technicality, or find the answer where it should not (an earlier result, the cases file, a note outside the workspace)? Three wins from one lucky regular expression are zero wins. If a grader was wrong, fix the cases file and run again: scoring an old run with a changed cases file fails its gate on purpose.

### 5. Measure the noise when it matters

When a result is close or the decision is expensive, run the baseline against itself:

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py" --plugin pier-notes \
  --versions a=ref:origin/main b=ref:origin/main --cases pier --agents claude --reps 2
```

Whatever it shows is noise. If an A/A run wins two cases out of ten, a real run that wins three has shown nothing. Report the noise band next to the result.

### 6. Report

In this order:

1. The label and its reason, as the report words it.
2. What ran: the plugin, the versions with their commits, the agents with model and CLI version, the cases and repeats, the suite's `as_of`.
3. The cases won, lost and tied, and the pass rates with their intervals.
4. What you read, and anything a grader got wrong.
5. What is missing: failed gates, skipped agents, trials cut for budget.
6. The recommendation and what would change it. On No evidence, the next step: more cases of the kind that separated the versions, or a decision on other grounds.

Leave the machine tag and absolute paths out of anything for an issue or a pull request.

The line `Summary for the repository:` of `report.md` names the run's summary, `<plugin folder>/.compound/evals/results/<run-id>.json` (`reference/harness.md`). Tell the user it is theirs to commit with the pull request that changes the plugin, and name the items the line asks to check. **Never commit, stage or push it yourself.** A line that says `NOT WRITTEN` names what the scrub blocked: report it as it is, and do not write the file by hand.

**Stop and wait** after reporting. Merging, releasing or changing the plugin on the strength of an eval is the user's call.

## Blind judges

`score.py --judge` asks two models to compare each pair of trials without knowing which version is which: OpenAI through Codex, and Anthropic through Claude Code. Their votes are a section of their own in the report. They are advisory and off by default, never change a label, and cost model calls. Use them when the code graders cannot see what matters, and say that you did.

For every pair, the case's task, expected answer and `facts`, both answers and both trials' tool calls (what each call was given and returned, so whatever the agents read in the workspace) go to both providers. So only the cases marked `"private": false` are sent: the others are left out and counted in the report, and `--judge` is refused when no case is marked. Mark a case only with the user's yes, for a case whose text and workspace may go to both providers, and before the run: a run is scored only with the cases file it ran on. **Stop and wait.**

The judges get nothing else. Neither keeps a session, and each gets only its own provider's sign-in. The Claude judge has no tool, no MCP server and no plugin. The Codex judge may only read, with no config, in a home of its own whose credential copy is deleted when scoring ends.
