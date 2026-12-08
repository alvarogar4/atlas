# Workflow: Plan the day
**Purpose**: Start the day with an agreed plan built from everything open. Deep work gets protected blocks, light work goes into pomodoros, and every open item leaves with a time, a new date or an explicit drop.

**Setup**: run **Brain** from SKILL.md.

**File**: the planned day's review file, `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md` (ISO week and layout in `templates/daily.md`). The plan creates it as a draft or updates it; the blocks closed during the day and the wrap-up finish it.

## Rules for the whole session

- **The user's rules win.** Read their planning rules first (a rules note in the brain, agent memory, the adopted recommendations and Next Week Focus of the last weekly review). Every default below gives way to them.
- **Don't ask what you can check**: look in the sources of step 2 and the brain (results files, call notes, review files, git log) first.
- **Read before every write.** Before any change to their calendar, time-block or to-do tool, read the affected day again in the same turn, calendar events included, and build each change on that read, never an earlier one. If it shows something new in a slot you are about to fill (a meeting, a block the user placed), don't write that change: show the conflict and ask.
- **Their edits are literal.** Apply the user's order and times to the block or item they named, and nothing else: don't re-slot, merge or improve what they placed. If an edit leaves a block without a slot, ask. "Drop X" removes X from the plan; it cancels the to-do only when the user says so.
- **Planning is not doing.** Work the user asks for goes to a subagent or another session (SKILL.md → **The driver stays free**). Start no background job unless the user asks.
- **Every task has a goal**, agreed with the user (SKILL.md).

## Process

### 1. Get the day and the hours
Run `date` for the local time and time zone. The **planned day** is today, or tomorrow when planned the evening before; every step uses that day (its due items, the day before, its calendar, its ISO week). The current time, rounded up to the next quarter hour, is only the earliest block start. Show and write local times, with the UTC offset when a tool stores it.

**Ask the user for the day's active hours** (start, end, breaks), unless the request gives them. Plan only inside them: a cutoff is a limit, not the hours.

### 2. Gather what is open
Read, read-only, every source you can reach. "Since the last check" means since the day before's plan, or the last 24 hours with none.

- **Calendar and time blocks**: every calendar of the user's for the planned day (meals and routines included) and the blocks already in their time-block system, so nothing lands on them.
- **To-dos** (rule 8 of **Brain**): every open item due on the planned day or earlier, one by one; then those due in the next 7 days, and undated ones.
- **The day before**: its review file (Open, Tomorrow, "Read on the day") and its blocks. Check each unfinished one against the to-dos before carrying it: one already done or dated there is not open again.
- **The planned day's file**, if it exists: an earlier plan, closed blocks, notes. A replan keeps them.
- **Mail and chat**: messages since the last check that ask the user something, threads waiting on them, deadlines or meetings mentioned. Read only, leaving messages unread: never send, reply, archive or mark read. If no tool reaches them, or reading would mark them read, say so at the top of the brief and ask the user to paste what came in, or say "nothing".
- **Alerts and monitoring** (alert feed, job failure alerts, uptime monitor): alerts still firing, whenever they started, and entries since the last check. Merge entries about the same incident into one, group by source or tag, skip test entries, flag the urgent ones (still firing, or something work depends on is down). Read only: never acknowledge, resolve, mute or mark seen unless the user asks.
- **Open work**: what open items depend on (a pull request waiting for review or failing, an assigned issue, overnight results of background jobs or agent runs).
- **Accounts.** If `atlas-customers:customer-success` is available and the user owns client accounts, run its Account review → Daily, read only: its to-dos are proposals, created in step 5 once agreed. Client promises (call notes, account docs, threads) are open items with their date. A client call on the planned day gets a prep slot before it (`atlas-customers:calls`, Prep) and a notes and follow-up slot after.

Note the sources checked and those you could not reach: the brief names both.

### 3. Brief the user and ask
Merge everything into one deduplicated list. For each item: what it is, its goal (existing or proposed), source, deadline, who waits on it, an estimate, and **deep work** (focus and judgment: design, writing, hard code, analysis) or **light work** (replies, small fixes, admin, reviews). Flag overdue items, client promises due that day, items moved twice or more, and items whose outside dependency (data, an OK, access) is not in hand.

Send one message, questions numbered together:

- **The brief**: fixed points (meetings, meals, placed blocks), each item due that day or earlier with your proposal (block, new date or drop), what came in by mail and chat, alerts by source with urgent unresolved ones first, the flags, and the sources checked or not reached.
- **Questions**, only what the sources can't answer: first the active hours if not given (no schedule before the answer), then commitments not in the calendar, the top priority if unclear, estimates for unclear items, and what came in through sources you could not reach.
- **A proposed shape of the day**, once the active hours are known: which items get the deep blocks and roughly when.

**Stop and wait.** Write nothing yet.

### 4. Build the schedule
Defaults, unless the user's rules say otherwise:

- **Fill the active hours**, no idle buffer, and mark the block that moves first if something urgent comes in. Leave a gap only when the user asks. Time outside the active hours is free, and a slot the user clears stays free.
- **Deep work**: one or two blocks of 60 to 120 minutes for the most important, judgment-heavy items, in the user's best focus hours (morning by default). No meetings, mail or chat inside. Start helpful background work (agent runs, long jobs) right before the block.
- **Light work in pomodoros**: 25 minutes of work plus 5 of break is one pomodoro (a 30-minute unit), a longer break after four. Batch by context (replies, small fixes, admin). Use the user's own unit if they have one.
- **Fixed points stay fixed.** Meetings, meals and routines are calendar events, never planned over. Blocks the user placed or keeps daily stay put: when the day is too full, trim or move blocks with no deadline first.
- **Estimates** reflect how the work is done today (agents in parallel, where the user works that way), not old manual estimates. With a fallback ("30, may need 60"), plan the fallback.
- **Dependencies first.** Plan a block that needs someone else (data, sign-off, access) only once that is in hand; otherwise plan a short block to get it.
- **Quarter-hour starts**: every block starts and ends on :00, :15, :30 or :45, rounded to the nearest quarter. A few minutes of overlap is fine.
- **Every block** has a type, a target in pomodoros (one per 30 planned minutes) and a goal: the outcome that marks it done. The block's goal and its to-do's goal are the same.
- **Every item due that day or earlier** ends with a block, a new date or the user's explicit drop.

Show in one message:

- the plan as a table (time, block, type, target, goal), and the block that moves first;
- the to-do changes: new to-dos with dates and goals, new dates or changed goals, drops;
- the calendar or time-block entries to create, move or remove;
- the planning session's own block: its day (the day the session runs), its span (first planning message to now, rounded to the quarter hour) and where it goes.

**Stop and wait.** Explicit edits ("move X to 16:00") can be written right away after a fresh read; the rest waits for the user's OK.

### 5. Write the agreed plan
1. **Calendar or time-block system**, when a tool reaches it: read the planned day again, create one entry per new block (time with UTC offset, type, target, goal), and apply the listed moves and removals. Change only what the agreed plan created or moved.
   - If the read already has an entry this session created for the block (same title and time, after a retry or partial failure), update it instead of adding a second.
   - If a write fails partway, say which changes went through and which did not before you retry.
2. **To-dos**, as agreed and where rule 8 of **Brain** says: every item moved to another day, and every new one, is a to-do with its date and agreed goal. An existing to-do gets its new date in place (in `.todos/`, its line moves), never a second copy. Mentioning an item in the day's file does not replace this.
3. **The day's file**: create it from `templates/daily.md` with `status: draft`, or read it again and change only the blocks this plan added or moved (closed blocks, their Actual and notes stay). Reopen a `status: final` file only when the user asks. Fill the Blocks table (time, block, type, goal, target, empty Actual) and the Brief (what the sources showed, what could not be reached). No to-dos in it.
4. **The planning session is a block** like any other (light work, goal: the day planned and agreed), with the day and span from step 4, in the user's tools and that day's Blocks table.
   - When that day is not the planned day, read its calendar and review file first; if the slot holds something else or the file is `status: final`, ask before writing.
   - On a retry, look in both places by day and start, reuse the span of any copy found, and write only the missing copy.
   - A replan later in the day gets its own block, from its own first planning message.
5. Commit and push only when a brain is configured (rule 2 of **Brain**) and it is a git repository. With no brain (rule 5), run no git command.

The user's tools and the day's file now show the same day. With no calendar or time-block tool, the day's file is the schedule: say so once.

### 6. During the day
Keep the user's tools and the day's file in sync after every change. Before each update to the day's blocks (new block, move, block done, a clash to raise), read the day's calendar events again in the same turn: their times are the truth. The day's file is your copy, and a task-tool query can lag behind the user's calendar edits. Copy the calendar's times into the file, place new blocks around them, and raise a clash only when that read still shows it.

- **"Starting X"**: reply with the block's goal, the context it needs and when it ends. No agreed goal: propose one first.
- **A new task comes in**: propose its goal and date, save it once agreed. Wanted now: hand it off (SKILL.md → **The driver stays free**).
- **A block is done**: set its Actual from the time worked, per the messages about that block (not the conversation's span or the planned length); if the user's number and the timestamps disagree, ask once. Set the block's time to the time worked, rounded to the quarter hour, without moving later blocks unless asked. Extending a block, running or done, changes its time, never its target: the target stays the plan, so overruns show.
- **A small delay changes nothing**: up to 10 minutes off, the block and those after it keep their times. Move blocks only for a bigger shift or when the user asks.
- **A block not finished**: close it with the reason (took longer, or blocked and why) and propose where the rest goes (a block or a dated to-do); write it once agreed. A block that never started just moves.
- Add the block's notes to the day's file and ask any question about it right then.

The wrap-up (`workflows/daily.md`) then reviews this draft.
