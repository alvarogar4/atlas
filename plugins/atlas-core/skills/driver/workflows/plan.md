# Workflow: Plan the day

**Purpose**: Start the day with a plan the user agreed, built from everything that is open, so nothing stays as "I'll remember". The plan fits the hours the user has today. Deep work gets protected blocks, light work goes into pomodoros, and every open item leaves the session with a time, a new date or an explicit drop.

**Setup**: run **Brain** from SKILL.md.

**File**: the day's review file, `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md` (ISO week, worked out as in `workflows/review.md` → Daily). The plan creates it as a draft; the blocks closed during the day and the wrap-up finish it.

## Rules for the whole session

- **The user's rules win.** Read their planning rules before you plan: a planning or operating-system note in the brain, and the adopted recommendations and Next Week Focus of the last weekly review. Every default below gives way to them.
- **Don't ask what you can check.** Before you put a question to the user, look for the answer in the sources of step 2 and in the brain (results files, call notes, review files, git log). Ask only what none of them answers.
- **Read before every write.** The user moves things around during the day. Before any change to their calendar or task tools (a new block, a moved block, a tick, a new to-do), read the affected day again in the same turn, calendar events included, and build the change on that read, never on an earlier one.
- **Their edits are literal.** When the user changes the plan, apply their order and their times as given. Don't re-slot, merge or improve what they placed. If an edit leaves a block without a slot, ask; never move it on your own.
- **Planning is not doing.** The session plans the work. Start no block's work unless the user asks.

## Process

### 1. Get the day, the time and the hours

Run `date` for the local time and time zone. The day is today, or tomorrow when the user plans it the evening before. Never place a block before the current time. Every time you show or write is local, with its UTC offset when a tool stores it.

Find the user's **active hours** for the day: when they start, when they stop, and anything fixed in between. The plan fits those hours, not a full waking day. If the request does not give them, they are the first question of step 3, and no schedule is proposed before they are answered.

### 2. Gather what is open

Read on your own, read-only, every source you can reach:

- **Calendar**: every calendar of the user's for the day, including the ones that hold meals or personal routines, so no block lands on them.
- **To-dos**, where rule 8 of **Brain** keeps them (the user's own tool, or `.todos/`): every open item due today or earlier, one by one, then the ones due in the next 7 days, and any open item with no date.
- **Yesterday**: the previous day's review file (its Open, Tomorrow and "Read on the day" sections) and yesterday's blocks in the user's time-block system. List the unfinished ones.
- **Mail and chat** (Slack, Teams, email, whatever the user has connected): messages since the last check that ask the user something, threads waiting on their answer, deadlines or meetings mentioned. Read only: never send, reply or mark anything as read. If no tool reaches them, say so at the top of the brief and ask the user to paste anything that came in, or to say "nothing".
- **Open work**: what an open item depends on (a pull request waiting for the user's review or with failing checks, an issue assigned to them, results of background jobs or agent runs that came in overnight).
- **Accounts.** If the `atlas-customers:customer-success` skill is available and the user owns client accounts, load it and run its Account review → Daily. Promises made to a client (in call notes, account docs or threads) count as open items with their date. A client call today gets a prep slot before it (the `atlas-customers:calls` skill, Prep) and a slot for notes and follow-up after it.

Keep a short list of the sources you checked and the ones you could not reach. The brief names both.

### 3. Brief the user and ask

Merge everything into one list of open items, without duplicates across sources. For each: what it is, where it came from, its deadline, who waits on it, an estimate, and whether it is **deep work** (needs focus and judgement: design, writing, hard code, analysis) or **light work** (replies, small fixes, admin, reviews). Flag what is overdue, a promise to a client due today, an item that has already moved twice or more, and an item whose outside dependency (data, an OK, access) is not in hand yet.

Then send one message:

- **The brief**: fixed points of the day (meetings, meals), each item due today or earlier with your proposal for it (a block, a new date, or drop), what came in by mail and chat, the flags, and the sources you checked or could not reach.
- **Questions**, short and numbered, only what the sources can't answer: the active hours if you don't have them, commitments that are not in the calendar, the top priority if it is not obvious, estimates for unclear items, and what came in through any source you could not reach.
- **A proposed shape of the day**, only once the active hours are known: which items get the deep work blocks and roughly when.

**STOP AND WAIT** for the answer. Write nothing yet.

### 4. Build the schedule

Without rules from the user, these defaults:

- **Fill the active hours.** Plan the whole span instead of leaving idle buffer, and mark the one block that moves first if something urgent comes in: if it comes, that block moves; if it doesn't, the day runs as planned. Leave a gap open only when the user asks for one.
- **Deep work**: one or two blocks of 60 to 120 minutes for the most important, judgement-heavy items, in the user's best focus hours (the morning, unless they say otherwise). No meetings, mail or chat inside a block. Start any background work (agent runs, long jobs) right before the block, so it runs while the user thinks.
- **Light work in pomodoros**: 25 minutes of work and a 5-minute break count as one pomodoro, a 30-minute unit, with a longer break after four. Batch light work by context: one round for replies, one for small fixes, one for admin. Use the user's own unit if they have one.
- **Fixed points stay fixed.** Meetings, meals and personal routines are calendar events, not tasks, and nothing is planned over them. Blocks the user placed, or keeps as fixed every day, stay where they are: when the day is too full, trim or move the blocks with no deadline first.
- **Estimates.** Size each block by how the work is done today (with agents running in parallel, where the user works that way), not by old manual estimates. When the user names a fallback ("30, but it may need 60"), plan the fallback.
- **Dependencies first.** A block that depends on someone else (data, a sign-off, access) is planned only once that is in hand; otherwise plan a short block to get it first.
- **Every block** has a type (deep or light), a target in pomodoros (one per 30 planned minutes), and an outcome: what gets sent, decided or merged when it ends.
- **Every item due today or earlier** ends with a block, a new date, or the user's explicit drop. Nothing stays undated.

Show the plan as a table (time, block, type, target, outcome), the block that moves first, and below it the items that moved to another day. **STOP AND WAIT**: the user agrees or edits it. Edits the user gives as explicit changes ("move X to 16:00", "drop Y") can be written right away, after a fresh read; the rest of the plan waits for their OK.

### 5. Write the agreed plan

1. **Their calendar or time-block system**, when a tool can reach it: read the day again, then write one entry per block with its time (with the UTC offset), type, target and outcome. Change only what this plan created or moved.
2. **The to-dos**: the new ones and the new dates, where rule 8 of **Brain** says (the user's tool, or `.todos/`).
3. **The day's file**, from the Daily Review template in `templates/review.md`, with `status: draft`: the Blocks table with the planned targets and an empty Actual, and the Brief section (what the sources showed and what could not be reached). The day's file holds no to-dos: they live where rule 8 says.
4. Commit and push only when a brain is configured (rule 2 of **Brain** found its folder) and that folder is a git repository. With no brain configured the file sits in the current folder (rule 5): run no git command there.

After writing, the user's tools and the day's file show the same day. With no calendar or time-block tool, the day's file is the schedule: say so once and keep going.

### 6. During the day

Keep the user's tools and the day's file in sync after every change, reading the tools again before each write.

- **"Starting X"**: reply with that block's outcome, the context it needs, and when it ends.
- **A block is done**: set its Actual from the time the work took, taken from the messages about that block (not from the whole conversation's span, and not from the planned length). If the user's number and the timestamps disagree, ask one short question. Make the block's time match the time worked. The target stays the original plan, so overruns show; extending a block changes its time, never its target.
- **A block that wasn't finished**: close it with the reason (took longer, or couldn't be done and why) and put the remaining work in new blocks or to-dos. A block that never started just moves to its new time.
- Add the block's notes to the day's file and ask any question about it right then, while it is fresh.

The wrap-up (`workflows/review.md` → Daily) then reviews this draft instead of building the day from scratch.
