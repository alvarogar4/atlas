# Workflow: Decide

`{SKILL_DIR}` in this file is the `evals` skill's folder: the parent of this file's `workflows/` folder. That skill's SKILL.md gives the real path.

**Purpose**: turn a finished run into a decision someone can defend: Better, Worse or No evidence, with the reason and what was read to check it.

## Steps

### 1. Check that the run counts

Open `manifest.json` in the results folder. Go on only if `complete` is `true`. A run that is `running`, `interrupted` or `failed` is finished first (`workflows/run.md`, "Resume") or reported as unfinished.

Then read the last two sections of `report.md`.

### 2. Read the gates

The gates are what has to hold before any number is believed. They are listed for the primary agent, per version compared with the baseline.

| Gate | It fails when | What to do |
| --- | --- | --- |
| Smoke checks | An agent did not load the plugin from the version under test, or found it with no plugin, or the checks were skipped. Its trials are then `skipped`: the run is `complete`, and this gate says why it shows nothing | Fix the isolation and run again. Nothing below means anything |
| Plugin loaded from the version under test | A trial loaded another copy of the plugin, or one that was to be off, or a user-scope skill folder holds a copy of one of the plugin's skills (the gate names the folder) | The same. Move the copy away for the run |
| Infra failures | A trial timed out, hit a quota or errored | The failed trials are out of their pairs. Resume with `--retry-failed` until none is left, or report how many are missing |
| Cases file unchanged | The file's hash differs between the start, the end and now, or the run never reached its end-of-run check | Score with the file the run used, resume, or run again |
| Versions unchanged | The copy of a version that the agents were handed changed while the run was on, or the run never reached its end-of-run check | Run again: you do not know what was tested |
| One model and one machine | The trials of the comparison ran on more than one model, or on more than one machine | Run again in one place, with one model per agent |
| Every planned trial has a result | A trial was never run | Resume |

A failed gate rules Better and Worse out alike: the label is No evidence, and the reason says which way the cases pointed. A run that failed a gate proves nothing in either direction.

### 3. Read the verdict

The report ends with one line per version compared with the baseline, for the primary agent.

| Label | Means | Rule |
| --- | --- | --- |
| **Better** | The evidence says the new version improves on the baseline | It wins more cases than it loses, the exact sign test over the untied cases is below 0.05, no case that passed on the baseline fails on it, and every gate passed |
| **Worse** | The evidence says it does harm | A case marked `regression` passed on the baseline and fails on it, or it loses more cases than it wins and the sign test is below 0.05; and every gate passed |
| **No evidence** | The run cannot tell them apart | Everything else |

No evidence is the common outcome, and it is a result: with fewer than six untied cases Better is out of reach whatever happens, and the report says so. It does not mean "no difference". It means this suite, at this size, cannot show one.

How the counting works:

- **The case is the unit.** For each case, the repeats that have a result on both versions are averaged per version. A repeat that failed to run on one side is left out on the other too: it says nothing about the difference, and a case with no such repeat is not compared. The version with the higher pass share wins the case, equal shares tie. The sign test runs over the untied cases only.
- **A case passes on a version** when more than half of its scored repeats pass. "Pass to fail" lists the cases that passed on the baseline and do not on the new version.
- **The pass rates come with Wilson intervals.** Two of two cases passed reads "100%", with an interval from 34% to 100%. Read the interval, not the percentage.
- **The trial-level table** (head-to-head) uses the scorer's finer ranking, such as seconds to the first relevant note. It shows direction and speed. It never decides: repeats of one case are not independent, so counting them as separate evidence overstates what you know.

The verdict is for one agent, the primary one (`--primary`, the first by default). The case-level table shows the other agents. Score again with `--primary codex` to get their verdict, and report a difference between agents as a finding of its own.

### 4. Read the transcripts

A label is a claim about cases, and a grader is a short program. Before you repeat the label to anyone, open the trials behind it.

1. Take the cases the new version won and the ones it lost from the "Cases" table, and the trials in "Flags".
2. For each, read `raw/runs/<agent>-<version>-<case>-r<rep>.record.json`: the answer and the tool calls, in order. The `.jsonl` beside it is the full stream.
3. Ask of each: did it pass for the reason the case exists? Did it fail on a technicality? Did the agent find the answer somewhere it should not have (an earlier result, the cases file, a note outside the workspace)?

Three wins that are one lucky regular expression are zero wins. So are wins against `none` that rest on `skill_loaded` alone: with no plugin that grader cannot pass, whatever the agent did. If a grader was wrong, fix the cases file, and run again: scoring an old run with a changed cases file fails the "Cases file unchanged" gate on purpose.

### 5. Measure the noise when it matters

When a result is close, or the decision is expensive, run the baseline against itself: the same version under two names.

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/harness/run.py" --plugin pier-notes \
  --versions a=ref:origin/main b=ref:origin/main --cases pier --agents claude --reps 2
```

Whatever that run shows is noise: cases that flip with no change at all. If an A/A run wins two cases out of ten, a real run that wins three has shown nothing. Report the noise band next to the result.

### 6. Report

Say, in this order:

1. The label and its reason, as the report words it.
2. What ran: plugin, versions with their commits, agents with model and CLI version, cases and repeats, the suite's `as_of`.
3. The case counts (won, lost, tied) and the pass rates with their intervals.
4. What you read: which transcripts, and anything a grader got wrong.
5. What is missing: failed gates, skipped agents, trials cut for budget.
6. The recommendation, and what would change it. On No evidence, name the next step: more cases of the kind that separated the versions, or a decision on other grounds.

Leave the machine tag and absolute paths out of anything that goes into an issue or a pull request. The report itself carries neither.

The run left a summary for the repository: the line `Summary for the repository:` of `report.md` names the file, `<plugin folder>/.compound/evals/results/<run-id>.json` (`reference/harness.md`, "The summary for the repository"). Tell the user it is there for them to commit with the pull request that changes the plugin, and name the items the line asks to check. **Never commit, stage or push it yourself.** A line that says `NOT WRITTEN` names what the scrub blocked: report it as it is, and do not write the file by hand.

**Stop and wait** after reporting. Merging, releasing or changing the plugin on the strength of an eval is the user's call.

## Blind judges

`score.py --judge` asks two models to compare each pair of trials without knowing which version is which. Their votes are added to the report as a section of their own. They are advisory and off by default: a vote never changes a label, and they cost model calls. Use them when the code graders cannot see what matters, and say that you did.

**What the judges are sent.** For every pair, the case's task, its expected answer, its `facts`, both answers and the tool calls of both trials (what each call was given and what it returned) go to the two model providers: OpenAI through Codex, and Anthropic through Claude Code. That includes whatever the agents read in the workspace and quoted. So only the cases marked `"private": false` in the cases file are sent: a case is private unless it says so, the others are left out and counted in the report, and `--judge` is refused when no case is marked. Mark a case only with the user's yes, for a case whose text and whose workspace may go to both providers, and before the run: the mark changes the cases file, and a run is scored only with the file it ran on. **Stop and wait.**

The judges get nothing else. The Codex judge runs in a home of its own with a copy of your credentials (deleted when scoring ends, like a trial's) and no config, keeps no session and may only read. The Claude judge has no tool, no MCP server and no plugin, and keeps no session. Each judge gets its own provider's sign-in and no other's.
