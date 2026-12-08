# Workflow: Plan the day
**Purpose**: Start the day with an agreed plan built from everything open, so nothing stays as "I'll remember". Deep work gets protected blocks, light work goes into pomodoros, and every open item leaves the session with a time, a new date or an explicit drop.

**Setup**: run **Brain** from SKILL.md.

**File**: the planned day's review file, `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md` (ISO week and layout in `templates/daily.md`). The plan creates it as a draft, or updates it when it exists; the blocks closed during the day and the wrap-up finish it.

## Rules for the whole session

- **The user's rules win.** Read their planning rules before you plan, wherever their setup keeps them (a rules or operating-system note in the brain, agent memory, the adopted recommendations and the Next Week Focus of the last weekly review). Every default below gives way to them.
- **Don't ask what you can check.** Before asking, look for the answer in the sources of step 2 and in the brain (results files, call notes, review files, git log). Ask only what none of them answers.
- **Read before every write.** Before any change to their calendar, time-block or to-do tool (an entry, a move, a tick, a to-do), read the affected day again in the same turn, calendar events included, and build on that read. If it shows something new in the slot you are about to fill, don't write: show the conflict and ask.
- **Their edits are literal.** Apply the user's order and times to the block or item they named, and to nothing else: don't re-slot, merge or improve what they placed. If an edit leaves a block without a slot, ask; never move it on your own. "Drop X" removes X from the plan; it cancels the underlying to-do only when the user says so.
- **Planning is not doing.** The session plans the work and never does it: work the user asks for goes to a subagent or another session (SKILL.md → **The driver stays free**). No background job starts unless the user asks.
- **Every task has a goal**, agreed with the user (SKILL.md → **Every task has a goal**).

## Process

### 1. Get the day, the time and the hours
Run `date` for the local time and time zone. The **planned day** is today, or tomorrow when the user plans it the evening before; every step below uses that day (its due items, the day before it, its calendar, its ISO week), and the current time, rounded up to the next quarter hour, only as the earliest start for a block. Every time you show or write is local, with its UTC offset when a tool stores it.

**Ask the user for the day's active hours** (start, end, breaks), unless this request gives them. Plan only inside them: a cutoff is a limit, not the hours.

### 2. Gather what is open
Read on your own, read-only, every source you can reach:

- **Calendar and time blocks**: every calendar of the user's for the planned day, those holding meals or personal routines included, and the blocks already in their time-block system for that day, so nothing new lands on them.
- **To-dos**, where rule 8 of **Brain** keeps them: every open item due on the planned day or earlier, one by one, then the ones due in the next 7 days, and any open item with no date.
- **The day before**: its review file (Open, Tomorrow and "Read on the day") and its blocks in the user's time-block system. List the unfinished ones and check each against the to-dos before carrying it forward: an item already done or dated there is not open again.
- **The planned day's file**, if it exists: a plan made earlier, blocks already closed, notes. A replan keeps them.
"Since the last check" below means since the day before's plan, or the last 24 hours when there is none.

- **Mail and chat** (whatever the user has connected): messages since the last check that ask the user something, threads waiting on their answer, deadlines or meetings mentioned. Read only, leaving messages unread: never send, reply, archive or mark as read. If no tool reaches them, or reading would mark them read, say so at the top of the brief and ask the user to paste what came in, or say "nothing".
- **Alerts and monitoring** (an alert feed, a job's failure alerts, an uptime monitor): alerts still firing, whenever they started, and entries since the last check. One line per incident, grouped by source or tag, test entries skipped, urgent ones flagged (still firing, or something work depends on is down). Read only: never acknowledge, resolve, mute or mark seen unless the user asks.
- **Open work**: what an open item depends on (a pull request waiting for the user's review or with failing checks, an issue assigned to them, results of background jobs or agent runs that came in overnight).
- **Accounts.** If the `atlas-customers:customer-success` skill is available and the user owns client accounts, run its Account review → Daily, read only: its to-dos are proposals for the brief, created in step 5 once agreed. Promises to a client (call notes, account docs, threads) are open items with their date. A client call on the planned day gets a prep slot before it (`atlas-customers:calls`, Prep) and a notes and follow-up slot after it.

Keep a short list of the sources you checked and the ones you could not reach. The brief names both.

### 3. Brief the user and ask
Merge everything into one deduplicated list of open items. For each: what it is, its goal (existing or proposed), source, deadline, who waits on it, an estimate, and **deep work** (focus and judgment: design, writing, hard code, analysis) or **light work** (replies, small fixes, admin, reviews). Flag what is overdue, client promises due on the planned day, items moved twice or more, and items whose outside dependency (data, an OK, access) is not in hand.

Then send one message, its questions together and numbered, even where the skill otherwise asks one at a time:

- **The brief**: fixed points of the day (meetings, meals, blocks already placed), each item due on the planned day or earlier with your proposal for it (a block, a new date, or drop), what came in by mail and chat, the alerts by source with the unresolved urgent ones first, the flags, and the sources you checked or could not reach.
- **Questions**, short and numbered, only what the sources can't answer: first the active hours if the request did not give them (no schedule before the answer), then commitments that are not in the calendar, the top priority if it is not obvious, estimates for unclear items, and what came in through any source you could not reach.
- **A proposed shape of the day**, only once the active hours are known: which items get the deep work blocks and roughly when.

**Stop and wait.** Write nothing yet.

### 4. Build the schedule
Without rules from the user, these defaults:

- **Fill the active hours.** Plan the whole span, no idle buffer, and mark the one block that moves first if something urgent comes in; otherwise the day runs as planned. Leave a gap open only when the user asks for one. Time outside the active hours is free, and a slot the user clears stays free.
- **Deep work**: one or two blocks of 60 to 120 minutes for the most important, judgment-heavy items, in the user's best focus hours (the morning, unless they say otherwise). No meetings, mail or chat inside a block. If background work (agent runs, long jobs) helps, plan its start right before the block, so it runs while the user thinks.
- **Light work in pomodoros**: 25 minutes of work and a 5-minute break count as one pomodoro, a 30-minute unit, with a longer break after four. Batch light work by context: one round for replies, one for small fixes, one for admin. Use the user's own unit if they have one.
- **Fixed points stay fixed.** Meetings, meals and personal routines are calendar events, not tasks, and nothing is planned over them. Blocks the user placed, or keeps as fixed every day, stay where they are: when the day is too full, trim or move the blocks with no deadline first.
- **Estimates.** Size each block by how the work is done today (with agents running in parallel, where the user works that way), not by old manual estimates. When the user names a fallback ("30, but it may need 60"), plan the fallback.
- **Dependencies first.** A block that depends on someone else (data, a sign-off, access) is planned only once that is in hand; otherwise plan a short block to get it first.
- **Quarter-hour starts.** Every block starts and ends on :00, :15, :30 or :45. Round to the nearest quarter, not to the minute; a few minutes of overlap with the next block is fine.
- **Every block** has a type (deep or light), a target in pomodoros (one per 30 planned minutes), and a goal: the outcome that marks it done (what gets sent, decided or merged). The block's goal and its to-do's goal are the same one.
- **Every item due on the planned day or earlier** ends with a block, a new date, or the user's explicit drop. Nothing stays undated.

Show, in one message:

- the plan as a table (time, block, type, target, goal), and the block that moves first;
- the to-do changes: the new to-dos with their dates and goals, the to-dos that get a new date or a changed goal, and the ones to drop;
- the calendar or time-block entries you will create, move or remove;
- the planning session's own block: its day (the day the session runs, which is today when you plan tomorrow), its span (from the user's first planning message to the time of this message, rounded to the quarter hour) and where it goes (the user's tools and that day's file).

**Stop and wait.** The user agrees or edits it. Explicit edits ("move X to 16:00") can be written right away, after a fresh read; the rest waits for their OK.

### 5. Write the agreed plan
1. **Their calendar or time-block system**, when a tool reaches it: read the planned day again, create one entry per new block (time with UTC offset, type, target, goal), and apply the listed moves and removals. Change only what the agreed plan created or moved.
   - If the read already has an entry this session created for the same block (same title and time, after a retry or partial failure), update it instead of adding a second.
   - If a write fails partway, say which changes went through before you retry.
2. **The to-dos**, where rule 8 of **Brain** says: every moved item and every new one is a to-do with its date and agreed goal. An existing to-do gets its new date in place (in `.todos/`, its line moves), never a second copy. Mentioning an item in the day's file does not replace this step.
3. **The day's file**: create it from `templates/daily.md` with `status: draft`, or, if it exists, read it again and change only the blocks this plan added or moved (closed blocks, their Actual and notes stay). Reopen a `status: final` file only when the user asks. Fill the Blocks table (time, block, type, goal, target, empty Actual) and the Brief (what the sources showed, what could not be reached). It holds no to-dos: they live where rule 8 says.
4. **The planning session is a block of its own** (light work, goal: the day planned and agreed), with the day and span agreed in step 4, in the user's tools and that day's Blocks table.
   - When that day is not the planned day, read its calendar and review file first; if the slot holds something else, or the file is `status: final`, ask before writing.
   - On a retry, find the block by its day and start in both places and reuse its span.
   - A replan later in the day gets its own block, starting at its own first planning message.
5. Commit and push only when a brain is configured (rule 2 of **Brain** found its folder) and that folder is a git repository. With no brain configured the file sits in the current folder (rule 5): run no git command there.

After writing, the user's tools and the day's file show the same day. With no calendar or time-block tool, the day's file is the schedule: say so once and keep going.

### 6. During the day
Keep the user's tools and the day's file in sync after every change. Before each update to the day's blocks (new block, move, block done, a clash to raise), read the day's calendar events again in the same turn, when a tool reaches them: their times are the truth. The day's file is your own copy, and a task or time-block query can lag behind the user's calendar edits. Copy the calendar's times into the file, place new blocks around them, and raise a clash only when that read still shows it.

- **"Starting X"**: reply with that block's goal, the context it needs, and when it ends. If the block has no agreed goal, propose one first.
- **A new task or to-do comes in**: propose its goal and date with it, and save it once the user agrees. If the user wants it done now, hand it off as **The driver stays free** in SKILL.md says.
- **A block is done**: set its Actual from the time the work took, per the messages about that block (not the conversation's span or the planned length); if the user's number and the timestamps disagree, ask one short question. Set the block's time to the time worked, rounded to the quarter hour, without moving later blocks unless the user asks. The target stays the original plan, so overruns show.
- **A small delay changes nothing.** A block that starts or ends up to 10 minutes off its plan keeps its time, and the blocks after it stay where they are. Move blocks only when the shift is bigger, or the user asks.
- **A block that wasn't finished**: close it with the reason (took longer, or couldn't be done and why) and propose where the remaining work goes (a new block or a to-do with a date). Write it once the user agrees. A block that never started just moves to its new time.
- Add the block's notes to the day's file and ask any question about it right then, while it is fresh.

The wrap-up (`workflows/daily.md`) then reviews this draft instead of building the day from scratch.
