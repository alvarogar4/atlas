# Plan the day

Builds an agreed plan for one day from everything open: deep work in protected blocks, light work in pomodoros, and every open item leaves with a time, a new date or an explicit drop.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md` for the planned day (layout in `templates/daily.md`). The plan creates it as a draft or updates it; the blocks closed during the day and the wrap-up finish it.

## Rules for the whole session

- **The user's rules win** over every default here: read their planning rules first (a rules note in the brain, agent memory, the adopted recommendations and Next Week Focus of the last weekly review).
- **Don't ask what you can check**: look in the sources of step 2 and the brain (results files, call notes, review files, git log) first.
- **Read before every write.** Before any change to their calendar, time-block or to-do tool, read the affected day again in the same turn, calendar events included, and build the change on that read. Something new in a slot you are about to fill (a meeting, a block the user placed): don't write that change; show the conflict and ask.
- **Their edits are literal.** Apply the user's order and times to the block or item they named and nothing else; don't re-slot, merge or improve what they placed. An edit leaves a block without a slot: ask. "Drop X" removes X from the plan; it cancels the to-do only when the user says so.
- **Planning is not doing**: work goes to a subagent or another session (SKILL.md → **The driver stays free**). Start no background job unless the user asks.

## Process

### 1. Get the day and the hours

Run `date`. The **planned day** is today, or tomorrow when planned the evening before; every step uses that day (its due items, the day before, its calendar, its ISO week). The current time, rounded up to the quarter hour, is only the earliest block start. Write local times, with the UTC offset when a tool stores it.

**Ask for the day's active hours** (start, end, breaks) unless the request gives them, and plan only inside them: a cutoff is a limit, not the hours.

### 2. Gather what is open

Read every source you can reach, read-only. "Since the last check" means since the day before's plan, or the last 24 hours.

- **Calendar and time blocks**: every calendar of the user's for the planned day (meals and routines included) and the blocks already in their time-block system.
- **To-dos** (rule 8 of **Brain**): every open item due on the planned day or earlier, one by one; then those due in the next 7 days, and undated ones.
- **The day before**: its review file (Open, Tomorrow, "Read on the day") and blocks. Check each unfinished one against the to-dos before carrying it: one already done or re-dated there is not open again.
- **The planned day's file**, if it exists: an earlier plan, closed blocks, notes. A replan keeps them.
- **Mail and chat** since the last check: what asks the user something, threads waiting on them, deadlines or meetings mentioned. Never send, reply, archive or mark read. No tool, or reading would mark them read: say so at the top of the brief and ask the user to paste what came in, or say "nothing".
- **Alerts and monitoring**: alerts still firing, whenever they started, and entries since the last check. One line per incident, grouped by source or tag, test entries skipped, urgent ones flagged (still firing, or something work depends on is down). Never acknowledge, resolve, mute or mark seen unless the user asks.
- **Open work** the items depend on: a pull request waiting or failing, an assigned issue, overnight results of background jobs or agent runs.
- **Accounts**: the Account review (SKILL.md → Works with, Daily), read only; its to-dos are proposals until step 5. Client promises (call notes, account docs, threads) are open items with their date. A client call that day gets a prep slot before it (`atlas-customers:calls`, Prep) and a notes and follow-up slot after.

### 3. Brief the user and ask

Merge everything into one deduplicated list and send one message, questions numbered:

- **The brief**: fixed points (meetings, meals, placed blocks), then each item with its goal (existing or proposed), source, deadline, who waits on it, an estimate, **deep** (judgment-heavy: design, writing, hard code, analysis) or **light** work (replies, small fixes, admin, reviews), and for those due that day or earlier your proposal (block, new date or drop). Then what came in by mail and chat, alerts by source with urgent unresolved ones first, and the sources checked and not reached. Flag overdue items, client promises due that day, items moved twice or more, and outside dependencies (data, an OK, access) not in hand.
- **Questions** the sources can't answer: the active hours first if not given (no schedule before the answer), then commitments not in the calendar, the top priority if unclear, estimates for unclear items, what came in through sources you could not reach.
- **A proposed shape of the day**, once the hours are known: which items get the deep blocks and roughly when.

**Stop and wait.** Write nothing yet.

### 4. Build the schedule

Defaults:

- **Fill the active hours**, no idle buffer, and mark the block that moves first if something urgent comes in. A gap only when the user asks. Time outside the hours, and a slot the user clears, stays free.
- **Deep work**: one or two blocks of 60 to 120 minutes for the most important items, in the user's best focus hours (morning by default), with no meetings, mail or chat inside. Start helpful background work (agent runs, long jobs) right before.
- **Light work in pomodoros**: 25 minutes of work and 5 of break (a 30-minute unit), a longer break after four, batched by context, or the user's own unit.
- **Fixed points stay fixed**: never plan over meetings, meals, routines, or blocks the user placed or keeps daily. A day too full: trim or move blocks with no deadline first.
- **Estimates** reflect how the work is done today (agents in parallel, where the user works that way). With a fallback ("30, may need 60"), plan the fallback.
- **Dependencies first**: a block that needs someone else is planned only once that is in hand; otherwise a short block to get it.
- Blocks start and end on the quarter hour; a few minutes of overlap is fine.
- **Every block** has a type, a target in pomodoros (one per 30 planned minutes) and a goal, the same as its to-do's.
- **Every item due that day or earlier** ends with a block, a new date or the user's explicit drop.

Show in one message:

- the plan as a table (time, block, type, target, goal), and the block that moves first;
- the to-do changes: new to-dos with dates and goals, new dates or changed goals, drops;
- the calendar or time-block entries to create, move or remove;
- the planning session's own block: its day (the day the session runs), its span (first planning message to now, rounded to the quarter hour) and where it goes.

**Stop and wait.** Explicit edits ("move X to 16:00") can be written right away after a fresh read; the rest waits for the user's OK.

### 5. Write the agreed plan

1. **Calendar or time-block system**, when a tool reaches it: read the planned day again, create one entry per new block (time with UTC offset, type, target, goal) and apply the agreed moves and removals, nothing else. An entry this session already created for a block (same title and time, after a retry) is updated, not added again. A write fails partway: say which changes went through and which did not before you retry.
2. **To-dos**, where rule 8 of **Brain** says: every item moved to another day and every new one is a to-do with its date and goal. An existing to-do gets its new date in place (in `.todos/`, its line moves), never a second copy. A mention in the day's file does not replace it.
3. **The day's file**: create it from `templates/daily.md` with `status: draft`, or read it again and change only the blocks this plan added or moved (closed blocks keep their Actual and notes). Reopen a `status: final` file only when the user asks. Fill the Blocks table (empty Actual) and the Brief. No to-dos in it.
4. **The planning session is a block** (light work, goal: the day planned and agreed) with the day and span from step 4, in the user's tools and that day's Blocks table. On another day than the planned one, read its calendar and file first, and ask before writing if the slot is taken or the file is `status: final`. On a retry, look in both places by day and start, reuse the span of any copy found, and write only the missing copy. A replan gets its own block, from its own first planning message.
5. Commit and push only when a brain is configured (rule 2 of **Brain**) and it is a git repository. No brain (rule 5): no git.

With no calendar or time-block tool, the day's file is the schedule: say so once.

### 6. During the day

Keep the user's tools and the day's file in sync after every change. Before each update to the blocks (new block, move, block done, a clash), read the day's calendar events again in the same turn: their times are the truth, not the day's file or a task-tool query, which can lag behind the user's edits. Copy those times into the file, place new blocks around them, and raise a clash only when that read still shows it.

- **"Starting X"**: reply with the block's goal, the context it needs and when it ends. No agreed goal: propose one first.
- **A new task**: propose its goal and date, save it once agreed. Wanted now: hand it off.
- **A block is done**: its Actual is the time worked, from the messages about that block (not the conversation's span or the planned length); the user's number and the timestamps disagree: ask once. Set the block's time to the time worked, rounded to the quarter hour, without moving later blocks unless asked. Extending a block changes its time, never its target, so overruns show.
- **A delay of up to 10 minutes** changes nothing. Move blocks only for a bigger shift or when the user asks.
- **A block not finished**: close it with the reason (took longer, or blocked and why) and propose where the rest goes (a block or a dated to-do); write it once agreed. A block that never started just moves.
- Add the block's notes to the day's file and ask any question about it right then.
