# Workflow: Strategic review

The quarterly and the annual review: what the period achieved against the strategy, and what changes next. Both cadences run the same six steps; the templates are in `templates/strategic-review.md`.

- **Quarterly** ("quarterly review", "Q1 review" for any quarter, "strategic review"): course corrections.
- **Annual** ("annual review", "year in review", "yearly review"): a full-year retrospective and long-term direction.

Run **Brain**, and **Project** only when the request names a project or the working folder resolves to one. Otherwise the review is personal: do not ask which project.

### 1. Get the period

- **Quarter.** A quarter the user names wins ("Q1 review", "last quarter", "Q3 2025"). Named without a year, it is the most recent quarter with that number that has begun: "Q1 review" in December is this year's Q1, "Q4 review" in January is last year's. Named none, it is the current one: `month=$(date '+%m'); year=$(date '+%Y'); quarter=$(( (10#$month - 1) / 3 + 1 )); echo "${year}-Q${quarter}"`. Q1 runs January 1 to March 31, Q2 April 1 to June 30, Q3 July 1 to September 30, Q4 October 1 to December 31.
- **Year.** A year the user names wins ("2025 review", "last year"). Otherwise the current year (`date '+%Y'`), except in January, when "year in review" means the year that just ended: ask if unsure. January 1 to December 31.

Every step, the file name and the template's `period` use this period, never today's date.

### 2. Pick the scope

If the task resolves to a project, ask in these words: "Is this a review of {PROJECT} specifically, or a personal review?" If it resolves to none, it is personal: do not ask.

### 3. Load the project context (project review only)

Read `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md` (results against its goals and, for a year, its vision) and every file in `{PROJECT_PATH}/competitors/` (how the landscape changed). In a quarterly review, if they don't exist, mention it in the review.

### 4. Gather the period

**Output path first**: a path the user gave for this review (rule 6 of **Brain**), otherwise the **Storage** path for this scope with step 6's file name. Leave that file and any earlier run of this review out of what the finds below print. An earlier run is a file whose opening frontmatter (print only that: `awk 'NR == 1 && $0 != "---" { exit } NR > 1 && $0 == "---" { exit } NR > 1' "<file>"`) has `type: review`, this `period` and this `scope` (`personal` or the project name), quotes ignored. With `type: review` and this `period` but no `scope`, ask the user whether it is an earlier run before leaving it out.

**Then list the period's files**, paths only, between `"{day before the first day} 23:59:59"` and `"{last day} 23:59:59"`:

- Project review: `find "{PROJECT_PATH}/strategy" -type f -name '*.md' -newermt "{lower bound}" ! -newermt "{upper bound}"` (analyses, decisions, past reviews in `strategy/reviews/`). Do not read `{BRAIN_PATH}/areas/decisions/` or any area's `decisions/`: those are personal. Leave out this review's file under its default name in `{PROJECT_PATH}/strategy/reviews/`, `{PROJECT_PATH}/strategy/strategy.md` (step 3 read it), the previous review (the digest gets it on its own line) and, in an annual review, every quarterly review.
- Personal review: `find "{BRAIN_PATH}/areas" -type f -name '*.md' -not -path "{BRAIN_PATH}/areas/reviews/*" -newermt "{lower bound}" ! -newermt "{upper bound}"`, grouped by area (the reviews reach the digest as its units). Do not read `resources/strategy/` or any project's `strategy/`. For projects, names and one line of status only.

GNU find and bfs compare fractions of a second, so a file saved in the last second before midnight lands in the next period: when that matters, check the adjacent period's candidates with `stat`.

**Annual only:** `ls` the year's four quarterly reviews for this scope by name, without reading them: `{PROJECT_PATH}/strategy/reviews/{YYYY}-Q{n}-quarterly.md` (project) or `{BRAIN_PATH}/areas/reviews/{YYYY}-Q{n}-quarterly.md` (personal), n from 1 to 4. Going by name also finds a Q4 review saved the next January. Add the ones that exist to the list, once each.

**Then roll the period up with the `digest` agent** (always; `../driver/agents/digest.md`). It reads the monthly reviews (the weekly ones only for a missing or thin month) and the listed files, keeping them out of this conversation. For a year: `Cadence: annual`, the period `{YYYY}` from `{YYYY}-01-01` to `{YYYY}-12-31`, one unit per month, and last year's annual review as the previous review.

```
subagent_type: atlas-core:digest
prompt: "Cadence: quarterly. Period: {YYYY}-Q{n}, {first day YYYY-MM-DD} to {last day YYYY-MM-DD}
Brain root: {BRAIN_PATH}
Units, one line per month of the quarter: {YYYY-MM}: {BRAIN_PATH}/areas/reviews/{YYYY-MM}-monthly.md, or 'missing'
Previous review: {the previous quarter's review, at the path Storage gives for this scope, or 'none'}
Projects: {project review: '{PROJECT_PATH}; knowledge source: {the external source its AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}'. Personal review: 'none'}
Other sources to query: none
Decisions and analyses: {the absolute paths left from the lists above, or 'none'}
Read scope: {project review: '{PROJECT_PATH} and {BRAIN_PATH}/areas/reviews/. Do not read {BRAIN_PATH}/areas/decisions/ or any area's decisions/: those are personal. Changed files: under {PROJECT_PATH}. The personal reviews are read for this project only: take what concerns {PROJECT} and leave out every personal matter (health, family, money, other clients and projects). Privacy wins over quoting: quote a line only when all of it concerns {PROJECT}; otherwise mark a paraphrase of the {PROJECT} part with its date, or write (personal, left out), and drop totals you cannot attribute to {PROJECT} alone.' Personal review: '{BRAIN_PATH}. Do not read {BRAIN_PATH}/resources/strategy/ or any project's strategy/. Changed files: under {BRAIN_PATH}/projects, {BRAIN_PATH}/areas, {BRAIN_PATH}/resources, {BRAIN_PATH}/inbox and {BRAIN_PATH}/archives. Report projects by name and one line of status only, with no project file names under Files changed.'}

Return the Digest block defined in your instructions. Do not create or change any file."
```

Wait for it and build the next steps on its block, without reading the monthly or quarterly reviews or the listed files yourself. Without the `atlas-core:digest` agent type, start a subagent whose prompt is the body of `../driver/agents/digest.md` followed by the filled prompt.

### 5. Walk through the questions

In a project review, the digest's privacy rule applies to the user's answers too: only what concerns {PROJECT} goes in, never a personal matter (health, family, money, other clients and projects).

Ask the user, using the digest's numbers:

- Quarterly: **Goals Achievement** (goals met, what was achieved, what wasn't and why); **Strategic Progress** (moving toward the vision against strategy.md's goals, pivots needed); **Major Wins** (and what made them possible); **Major Challenges** (and what you would do differently); **Next Quarter** (strategic priorities, changes to approach).
- Annual: **Vision Progress** (where you wanted to be, where you are, the gap); **Biggest Wins** (the top 3-5 that moved the needle, and what made them possible); **Biggest Misses** (and their root causes); **Strategic Pivots** (did the strategy change, were the pivots right); **Competitive Evolution** (how the landscape shifted, better or worse positioned); **What Would You Do Differently**; **Next Year Vision** (where in 12 months, what needs to change).
- Both: **Key Decisions**: for each decision the digest lists with no recorded outcome, how did it turn out?

### 6. Save

Use the Quarterly or the Annual Review template, at step 4's output path: by default `{YYYY}-Q{n}-quarterly.md` with `period: {YYYY}-Q{n}`, or `{YYYY}-annual.md` with `period: {YYYY}`.

Project review: before saving, replace every embed with plain text: any `![[...]]`, whatever it points at (a note, a heading, a block, a base or a file), `![...](...)` pointing at a note, and a `query` or `base` code block. An embed shows its target as it reads at every opening, so a personal line added there later would show inside this review. When the target sits inside `{PROJECT_PATH}`, write out what it shows about {PROJECT}; otherwise do not open it, and write a plain link (the same link without its `!`) or drop it. Then check the final text, the replaced parts included, and take out every personal matter (health, family, money, other clients and projects).
