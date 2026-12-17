# atlas-core

The base plugin of Atlas: a second brain for your notes, periodic reviews (daily, weekly, monthly) and business strategy. It works on a notes folder in PARA layout, or in the current folder when you have none.

## Skills

| Skill | What it does | Example request |
| --- | --- | --- |
| `second-brain` | Captures, finds and files notes, sets the brain up, and manages projects, their context and their competitor profiles | "What do I know about pricing?" |
| `driver` | Plans the day (calendar, to-dos, mail, chat, open work, then deep work blocks and pomodoros), checks the notes against the systems that own their facts, and runs the daily wrap-up, the weekly review and the monthly review | "Plan my day", "Wrap up the day" |
| `strategy` | Applies a strategy framework to a question, researches a market, defines a project's strategy, documents a decision with an independent critique, and runs the quarterly and annual reviews | "Should we build or buy billing?" |

## Agents

The skills call five agents by name. Four return text and write no file: the main session saves what they return. The `reconciler` is the exception: it edits only in a temporary git worktree and proposes its changes as a pull request.

| Agent | What it does | Called from |
| --- | --- | --- |
| `researcher` | Web and source research with dated citations | Strategy analysis, competitor profiles, content research |
| `critic` | An independent critique of a decision, a plan or a strategy document | The decision workflow, or a request to challenge a plan |
| `digest` | Rolls up a week, a month, a quarter or a year from the reviews one level down and returns the numbers, what each review recorded (wins, learnings, conclusions) and, for quarters and years, the decisions and metrics. In a project review it keeps personal material out | The weekly, monthly, quarterly and annual reviews |
| `gather` | Reads what is open for one day (calendar, to-dos, the day before, mail, chat, alerts, open work, accounts) and returns one block of items, each with its source. It sends, marks and changes nothing | The day plan |
| `reconciler` | Checks one brain repository against the systems that own its facts and proposes the fixes as one pull request per repository: stale values, copies of a fact another system owns, broken links and index entries. It never pushes to the default branch, never merges and never writes to a source, and does nothing while an earlier proposal is open. A repository other people read gets a draft, and never your own notes, mail or messages as a source. Its git and GitHub steps are `skills/driver/tools/reconcile.sh`, which needs `git` and `gh` | The day plan, once per brain repository |

The plugin also carries an optional hook that refreshes a QMD search index after an agent writes a note, in Claude Code and in Codex (once you trust the hook there).

## Install

Run this in a terminal. It also adds the Atlas marketplace the first time:

```bash
claude plugin install atlas-core --marketplace alvarogar4/atlas
```

This adds the Atlas marketplace first when you have not added it yet. Inside a session, once it is added: `/plugin install atlas-core@atlas-marketplace`.

Then set up a knowledge base with `/atlas-core:second-brain setup`, or skip that and work in the current folder.

## Works best with

`atlas-marketing` for brand, calendar and content files. `atlas-customers` for account lines in the daily and weekly reviews. Without them, those parts are skipped. `atlas-compound` for the agent mistakes in the weekly review, read from the session log and saved as feedback; without it, the review asks you.

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md

Configuration: https://github.com/alvarogar4/atlas#configuration
