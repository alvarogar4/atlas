# Workflow: Plan the day
**Purpose**: Start the day with a plan the user agreed, built from everything that is open, so nothing stays as "I'll remember". The plan fits the hours the user has that day. Deep work gets protected blocks, light work goes into pomodoros, and every open item leaves the session with a time, a new date or an explicit drop.

**Setup**: run **Brain** from SKILL.md.

**File**: the planned day's review file, `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md` (ISO week and layout in `templates/daily.md`). The plan creates it as a draft, or updates it when it exists; the blocks closed during the day and the wrap-up finish it.

## Rules for the whole session

- **The user's rules win.** Read their planning rules before you plan: wherever their setup keeps them (a rules or operating-system note in the brain, agent memory, the adopted recommendations and the Next Week Focus of the last weekly review). Every default below gives way to them.
- **Don't ask what you can check.** Before you put a question to the user, look for the answer in the sources of step 2 and in the brain (results files, call notes, review files, git log). Ask only what none of them answers.
- **Read before every write.** The user moves things around during the day. Before any change to their calendar, time-block or to-do tool (a new entry, a move, a tick, a new to-do), read the affected day again in the same turn, calendar events included, and build the change on that read, never on an earlier one. If the read shows something new in the slot you are about to fill (a meeting, a block the user placed), do not write that change: show the conflict and ask.
- **Their edits are literal.** When the user changes the plan, apply their order and their times to the block or item they named, and to nothing else. Don't re-slot, merge or improve what they placed. If an edit leaves a block without a slot, ask; never move it on your own. "Drop X" removes X from the plan; it cancels the underlying to-do only when the user says so.
- **Planning is not doing.** The session plans the work and never does it: work the user asks for during the day goes to a subagent or to another session, as **The driver stays free** in SKILL.md says. No background job starts unless the user asks.
- **Every task has a goal**, agreed with the user (SKILL.md → **Every task has a goal**).

## Process

### 1. Get the day, the time and the hours
Run `date` for the local time and time zone. The **planned day** is today, or tomorrow when the user plans it the evening before; every step below uses that day (its due items, the day before it, its calendar, its ISO week), and the current time, rounded up to the next quarter hour, only as the earliest start for a block. Every time you show or write is local, with its UTC offset when a tool stores it.

Find the user's **active hours** for the planned day: when they start, when they stop, and the fixed breaks in between. They are given only when the user states them in this request, or when their rules state a fixed start and end for every day. A cutoff, such as the latest time a block may end, is a limit on the plan, not the active hours. Never work the hours out from a cutoff, the calendar or an earlier day. When they are not given, ask for them in every planning session: they are the first question of step 3, and no schedule is proposed before they are answered. The plan fits those hours, not a full waking day.

### 2. Gather what is open
Read on your own, read-only, every source you can reach:

- **Calendar and time blocks**: every calendar of the user's for the planned day, including the ones that hold meals or personal routines, and the blocks already in their time-block system for that day, so nothing new lands on them.
- **To-dos**, where rule 8 of **Brain** keeps them: every open item due on the planned day or earlier, one by one, then the ones due in the next 7 days, and any open item with no date.
- **The day before**: its review file (Open, Tomorrow and "Read on the day") and its blocks in the user's time-block system. List the unfinished ones. Check each against the to-dos before you carry it forward: an item already done or already dated there is not open again.
- **The planned day's file**, if it exists: a plan made earlier, blocks already closed, notes. A replan keeps them.
- **Mail and chat** (whatever the user has connected): messages since the last check (the day before's plan, or the last 24 hours when there is none) that ask the user something, threads waiting on their answer, deadlines or meetings mentioned. Read only, and only with operations that leave a message unread: never send, reply, archive or mark anything as read. If no tool reaches them, or reading would mark messages as read, say so at the top of the brief and ask the user to paste anything that came in, or to say "nothing".
- **Alerts and monitoring**: whatever alert or monitoring sources the user has (a server's alert feed, a scheduled job's failure alerts, an uptime monitor), with the alerts still firing, whenever they started, and the entries since the last check (the day before's plan, or the last 24 hours when there is none). Merge entries about the same incident into one, group them by source or tag, skip test entries, and flag the urgent ones (still firing, or something down that work depends on). Read only: never acknowledge, resolve, mute or mark an alert as seen unless the user asks.
- **Open work**: what an open item depends on (a pull request waiting for the user's review or with failing checks, an issue assigned to them, results of background jobs or agent runs that came in overnight).
- **Accounts.** If the `atlas-customers:customer-success` skill is available and the user owns client accounts, load it and run its Account review → Daily for its read only: the to-dos it would create are proposals for the brief, created in step 5 once agreed. Promises made to a client (in call notes, account docs or threads) count as open items with their date. A client call on the planned day gets a prep slot before it (the `atlas-customers:calls` skill, Prep) and a slot for notes and follow-up after it.

Keep a short list of the sources you checked and the ones you could not reach. The brief names both.

### 3. Brief the user and ask
Merge everything into one list of open items, without duplicates across sources. For each: what it is, its goal (the one it already has, or your proposal), where it came from, its deadline, who waits on it, an estimate, and whether it is **deep work** (needs focus and judgment: design, writing, hard code, analysis) or **light work** (replies, small fixes, admin, reviews). Flag what is overdue, a promise to a client due on the planned day, an item that has already moved twice or more, and an item whose outside dependency (data, an OK, access) is not in hand yet.

Then send one message. Its questions come together, numbered, even where the skill otherwise asks one question at a time:

- **The brief**: fixed points of the day (meetings, meals, blocks already placed), each item due on the planned day or earlier with your proposal for it (a block, a new date, or drop), what came in by mail and chat, the alerts by source with the unresolved urgent ones first, the flags, and the sources you checked or could not reach.
- **Questions**, short and numbered, only what the sources can't answer. When step 1 found the active hours not given, question 1 asks for them: start, end and fixed breaks. Then commitments that are not in the calendar, the top priority if it is not obvious, estimates for unclear items, and what came in through any source you could not reach.
- **A proposed shape of the day**, only when step 1 found the active hours given: which items get the deep work blocks and roughly when.

**Stop and wait** for the answer. Write nothing yet.

### 4. Build the schedule
Without rules from the user, these defaults:

- **Fill the active hours.** Plan the whole span instead of leaving idle buffer, and mark the one block that moves first if something urgent comes in: if it comes, that block moves; if it doesn't, the day runs as planned. Leave a gap open only when the user asks for one. Time outside the active hours is free time: plan nothing there. A slot the user clears when replanning stays free unless they ask to fill it.
- **Deep work**: one or two blocks of 60 to 120 minutes for the most important, judgment-heavy items, in the user's best focus hours (the morning, unless they say otherwise). No meetings, mail or chat inside a block. If background work (agent runs, long jobs) helps, plan its start right before the block, so it runs while the user thinks.
- **Light work in pomodoros**: 25 minutes of work and a 5-minute break count as one pomodoro, a 30-minute unit, with a longer break after four. Batch light work by context: one round for replies, one for small fixes, one for admin. Use the user's own unit if they have one.
- **Fixed points stay fixed.** Meetings, meals and personal routines are calendar events, not tasks, and nothing is planned over them. Blocks the user placed, or keeps as fixed every day, stay where they are: when the day is too full, trim or move the blocks with no deadline first.
- **Estimates.** Size each block by how the work is done today (with agents running in parallel, where the user works that way), not by old manual estimates. When the user names a fallback ("30, but it may need 60"), plan the fallback.
- **Dependencies first.** A block that depends on someone else (data, a sign-off, access) is planned only once that is in hand; otherwise plan a short block to get it first.
- **Quarter-hour starts.** Every block starts and ends on :00, :15, :30 or :45. Round to the nearest quarter rather than fitting blocks to the minute; a few minutes of overlap with the next block is fine.
- **Every block** has a type (deep or light), a target in pomodoros (one per 30 planned minutes), and a goal: the outcome that marks it done (what gets sent, decided or merged). The block's goal and its to-do's goal are the same one.
- **Every item due on the planned day or earlier** ends with a block, a new date, or the user's explicit drop. Nothing stays undated.

Show, in one message:

- the plan as a table (time, block, type, target, goal), and the block that moves first;
- the to-do changes: the new to-dos with their dates and goals, the to-dos that get a new date or a changed goal, and the ones to drop;
- the calendar or time-block entries you will create, move or remove;
- the planning session's own block: its day (the day the session runs, which is today when you plan tomorrow), its span (from the user's first planning message to the time of this message, rounded to the quarter hour) and where it goes (the user's tools and that day's file).

**Stop and wait**: the user agrees or edits it. Edits the user gives as explicit changes ("move X to 16:00") can be written right away, after a fresh read; the rest waits for their OK.

### 5. Write the agreed plan
1. **Their calendar or time-block system**, when a tool can reach it: read the planned day again, then create one entry per new block with its time (with the UTC offset), type, target and goal, and apply the moves and removals you listed. Before creating an entry, check the read for one this session already created for the same block (same title and time, after a retry or a partial failure): update it rather than adding a second. Change only what the agreed plan created or moved. If a write fails partway, say which changes went through and which did not before you try again.
2. **The to-dos**, as agreed and where rule 8 of **Brain** says: every item that moved to another day, and every new one, is a to-do with its date and its agreed goal. An item that already is a to-do gets its new date in place (in `.todos/`, its line moves); it never gets a second copy. Mentioning an item in the day's file does not replace this step.
3. **The day's file**. If it is missing, create it from `templates/daily.md`, with `status: draft`. If it exists, read it again and change only the blocks this plan added or moved: closed blocks, their Actual and the notes stay as they are. A file with `status: final` is reopened only when the user asks. Fill the Blocks table (time, block, type, goal, target, an empty Actual) and the Brief section (what the sources showed and what could not be reached). The day's file holds no to-dos: they live where rule 8 says.
4. **The planning session is a block of its own.** Log it like any other block (light work, goal: the day planned and agreed) with the day and span agreed in step 4, in the user's tools and in that day's Blocks table. When that day is not the planned day, read its calendar and its review file first: if the slot now holds something else, or the file is `status: final`, ask before writing. On a retry, look for the block by its day and start in both places and reuse its span, never a new one. A replan later in the day gets its own block, starting at its own first planning message.
5. Commit and push only when a brain is configured (rule 2 of **Brain** found its folder) and that folder is a git repository. With no brain configured the file sits in the current folder (rule 5): run no git command there.

After writing, the user's tools and the day's file show the same day. With no calendar or time-block tool, the day's file is the schedule: say so once and keep going.

### 6. During the day
Keep the user's tools and the day's file in sync after every change. Before each update to the day's blocks (a new block, a move, a block done, a clash you are about to raise), read the day's calendar events again in the same turn, when a tool can reach them: their start and end times are the truth. The day's file is your own copy, and a query to a task or time-block tool can lag behind edits the user makes in the calendar. Copy the calendar's times into the day's file, place new blocks around them, and raise a clash only when that read still shows it.

- **"Starting X"**: reply with that block's goal, the context it needs, and when it ends. If the block has no agreed goal, propose one first.
- **A new task or to-do comes in**: propose its goal and date with it, and save it once the user agrees. If the user wants it done now, hand it off as **The driver stays free** in SKILL.md says.
- **A block is done**: set its Actual from the time the work took, taken from the messages about that block (not from the whole conversation's span, and not from the planned length). If the user's number and the timestamps disagree, ask one short question. Make the block's time match the time worked, rounded to the quarter hour, without moving the blocks after it unless the user asks. The target stays the original plan, so overruns show; extending a block changes its time, never its target.
- **A small delay changes nothing.** A block that starts or ends up to 10 minutes off its plan keeps its time, and the blocks after it stay where they are. Move blocks only when the shift is bigger, or the user asks.
- **A block that wasn't finished**: close it with the reason (took longer, or couldn't be done and why) and propose where the remaining work goes (a new block or a to-do with a date). Write it once the user agrees. A block that never started just moves to its new time.
- Add the block's notes to the day's file and ask any question about it right then, while it is fresh.

The wrap-up (`workflows/daily.md`) then reviews this draft instead of building the day from scratch.
