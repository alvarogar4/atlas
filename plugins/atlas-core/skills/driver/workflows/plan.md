# Plan the day

`{SKILL_DIR}` is the `driver` skill's folder: its SKILL.md gives the path.

Builds an agreed plan for one day: deep work in protected blocks, light work in pomodoros, and every open item leaves with a time, a new date or an explicit drop.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md` for the planned day (`templates/daily.md`). The plan creates it as a draft or updates it; the wrap-up finishes it.

## Rules for the whole session

- **The user's rules win** over every default here: read their planning rules first (a rules note, agent memory, the last weekly review's adopted recommendations and Next Week Focus).
- **Don't ask what you can check** in the sources of step 2 and the brain.
- **Their edits are literal.** Apply the user's order and times to the block or item they named and nothing else; don't re-slot, merge or improve what they placed. An edit leaves a block without a slot: ask. "Drop X" removes X from the plan; it cancels the to-do only when the user says so.
- **Planning is not doing** (SKILL.md → **The driver stays free**): start no background job until the user agrees to it, apart from the reconcilers of step 2.

## Process

### 1. Get the day and the hours

Run `date`. The **planned day** is today, or tomorrow when planned the evening before; every step uses that day. The current time, rounded up to the quarter hour, is only the earliest block start. Write local times, with the UTC offset when a tool stores it.

**Ask for the day's active hours** (start, end, breaks) unless the request gives them, and plan only inside them: a cutoff is a limit, not the hours.

### 2. Gather what is open

**Start the `gather` agent**, always: it reads every source the user has, read-only, and keeps their output out of this conversation. Don't read those sources yourself. "Since the last check" means since the day before's plan, or the last 24 hours.

```
subagent_type: atlas-core:gather
prompt: "Planned day: {YYYY-MM-DD}. Last check: {YYYY-MM-DD HH:MM, local time}
Brain root: {BRAIN_PATH, or the current folder when no brain is configured}
The day before's review: {absolute path, or 'none'}
The planned day's file: {absolute path, or 'none'}
To-dos: {the user's task tool, as their rules name it, or {BRAIN_PATH}/.todos/ when rule 8 of **Brain** puts them there}
Sources: {the ones the user's rules or setup name, by kind: calendars, the time-block system, mail, chat, alerts and monitoring, code hosts, background job results; or 'none named'}
Accounts: {'run the Account review' when the user owns client accounts (SKILL.md → Works with), or 'none'}

Return the Gathered block defined in your instructions. Do not create or change anything."
```

If the agent type is not available, start a fresh subagent with the body of `agents/gather.md` followed by the filled prompt. Build step 3 on its block:

- The Account review's to-dos are proposals until step 5. A client call that day gets a prep slot before it (`atlas-customers:calls`, Prep) and a follow-up slot after.
- Mail or chat under Not reached: say so in the brief and ask the user to paste what came in.

**Start one `reconciler` agent per brain repository**, in the background and in the same message as the gather. It checks the repository's notes against the systems that own their facts and proposes the fixes as one pull request, never as a push to the default branch (`agents/reconciler.md`).

- **Once per planned day**: with no brain configured, or when the planned day's file already exists (a replan), start none.
- **The repositories**: run `sh "{SKILL_DIR}/tools/reconcile.sh" repos "{BRAIN_PATH}"`. Each line is a repository root, its remote, and `own` or `shared`. Shared means GitHub lets other people read it; a repository the user's rules call shared is shared too. A `skipped` line goes into the brief with its reason. The command fails (no `git`, no `gh`): start none and say so in the brief.

```
subagent_type: atlas-core:reconciler
prompt: "Repository: {absolute root}. {The user's own | A shared repository that other people read}
Tool: sh '{SKILL_DIR}/tools/reconcile.sh'
Repositories inside it, skip them: {absolute paths, or 'none'}
Sources: {the user's own: the same list the gather gets | shared: 'the ones the repository's own files name'}
Never read: {shared: everything under {BRAIN_PATH} outside this repository | the user's own: 'none'}
Today: {YYYY-MM-DD}

Return the Reconcile block defined in your instructions."
```

If the agent type is not available, start a fresh background subagent with the body of `agents/reconciler.md` followed by the filled prompt. Don't wait for the reconcilers: brief the user when the gather returns. When one returns, pass on its Pull request line, its Questions and its Gaps, and its Changes when no pull request was opened, and offer the pull request as a light item to review. While it is open, later runs do nothing in that repository.

### 3. Brief the user and ask

Merge everything into one deduplicated list and send one message, questions numbered:

- **The brief**: fixed points (meetings, meals, placed blocks), then each item with its goal (existing or proposed), source, deadline, who waits on it, an estimate, **deep** (judgment-heavy: design, writing, hard code, analysis) or **light** (replies, small fixes, admin), and for those due that day or earlier your proposal (block, new date or drop). Then mail and chat, alerts with urgent ones first, and the sources not reached. Flag overdue items, client promises due that day, items moved twice or more, and outside dependencies not in hand.
- **Questions** the sources can't answer: the active hours first if not given (no schedule before the answer), then commitments not in the calendar, the top priority if unclear, estimates for unclear items.
- **A proposed shape of the day**, once the hours are known: which items get the deep blocks and roughly when.

**Stop and wait.** Write nothing yet.

### 4. Build the schedule

Defaults:

- **Fill the active hours**, no idle buffer, and mark the block that moves first if something urgent comes in. Time outside the hours, and a slot the user clears, stays free.
- **Deep work**: one or two blocks of 60 to 120 minutes for the most important items, in the user's best focus hours (morning by default), with no meetings, mail or chat inside. Propose helpful background work (agent runs, long jobs) to start right before; it starts only once the user agrees to it.
- **Light work in pomodoros**: 25 minutes of work and 5 of break (a 30-minute unit), a longer break after four, batched by context, or the user's own unit.
- **Fixed points stay fixed**: never plan over meetings, meals, routines, or blocks the user placed or keeps daily. A day too full: trim or move blocks with no deadline first.
- **Estimates**: with a fallback ("30, may need 60"), plan the fallback.
- **Dependencies first**: a block that needs someone else is planned only once that is in hand; otherwise a short block to get it.
- Blocks start and end on the quarter hour. **Every block** has a type, a target in pomodoros (one per 30 planned minutes) and a goal, the same as its to-do's.
- **Every item due that day or earlier** ends with a block, a new date or the user's explicit drop.

Show in one message:

- the plan as a table (time, block, type, target, goal), and the block that moves first;
- the to-do changes: new to-dos with dates and goals, new dates or changed goals, drops;
- the calendar or time-block entries to create, move or remove;
- the planning session's own block: its day (the day the session runs), its span (first planning message to now, rounded to the quarter hour) and where it goes.

**Stop and wait.** Explicit edits ("move X to 16:00") can be written right away after a fresh read; the rest waits for the user's OK.

### 5. Write the agreed plan

1. **Calendar or time-block system**, when a tool reaches it: read the planned day again, create one entry per new block (time with UTC offset, type, target, goal) and apply the agreed moves and removals, nothing else. On a retry, update an entry this session created instead of adding it again; after a partial failure, say which changes went through.
2. **To-dos**, where rule 8 of **Brain** says: every item moved to another day and every new one is a to-do with its date and goal, an existing one changed in place, never a second copy. A mention in the day's file does not replace it.
3. **The day's file**: create it from `templates/daily.md` with `status: draft`, or read it again and change only the blocks this plan added or moved (closed blocks keep their Actual and notes). Reopen a `status: final` file only when the user asks. Fill the Blocks table (empty Actual) and the Brief. No to-dos in it.
4. **The planning session is a block** (light work, goal: the day planned and agreed) with the day and span from step 4, in the user's tools and that day's Blocks table, once each. On another day than the planned one, read its calendar and file first, and ask before writing if the slot is taken or the file is `status: final`. A replan gets its own block.

With no calendar or time-block tool, the day's file is the schedule: say so once.

### 6. During the day

Keep the user's tools and the day's file in sync after every change, each built on that turn's read of the calendar: copy its times into the file, place new blocks around them, and raise a clash only when that read shows it.

- **"Starting X"**: reply with the block's goal, the context it needs and when it ends. No agreed goal: propose one first.
- **A new task**: propose its goal and date, save it once agreed. Wanted now: hand it off.
- **A block is done**: its Actual is the time worked, from the messages about that block, not the planned length; if the user's number and the timestamps disagree, ask once. Set the block's time to the time worked, rounded to the quarter hour, without moving later blocks unless asked. Extending a block changes its time, never its target, so overruns show.
- **A delay of up to 10 minutes** changes nothing. Move blocks only for a bigger shift or when the user asks.
- **A block not finished**: close it with the reason and propose where the rest goes (a block or a dated to-do); write it once agreed. A block that never started just moves.
- Add the block's notes to the day's file and ask any question about it right then.
