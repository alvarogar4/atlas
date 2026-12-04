# Workflow: Strategic review
Two cadences: quarterly and annual. Templates are in `templates/strategic-review.md`. Pick the cadence from the request:

- "quarterly review", "Q1 review" (any quarter), "strategic review" → Quarterly
- "annual review", "year in review", "yearly review" → Annual

---

## Quarterly

**Purpose**: Strategic review, major course corrections.

**Setup**: run **Brain** from SKILL.md, and **Project** only when the request names a project or the working folder resolves to one. Otherwise the review is personal: do not ask which project.

### Process

1. **Get the quarter.** A quarter the user names wins ("Q1 review", "last quarter", "Q3 2025"). Named without a year, it is the most recent quarter with that number that has begun: "Q1 review" in December is this year's Q1, "Q4 review" in January is last year's. Only when they name none is it the current one: `month=$(date '+%m'); year=$(date '+%Y'); quarter=$(( (10#$month - 1) / 3 + 1 )); echo "${year}-Q${quarter}"`. Its calendar bounds: Q1 runs from January 1 to March 31, Q2 from April 1 to June 30, Q3 from July 1 to September 30, Q4 from October 1 to December 31. Every step below, the file name and the template's `period` use that quarter and its year, never today's.

2. **Determine review scope**:

If the task resolves to a project, ask: "Is this a review of {PROJECT} specifically, or a personal review?" If it resolves to none, it is personal: do not ask.

3. **Load project context** (project review only):

Read these files:

1. `{PROJECT_PATH}/context.md`
2. `{PROJECT_PATH}/strategy/strategy.md`: compare quarterly results against strategic goals
3. all files in `{PROJECT_PATH}/competitors/`: note competitive landscape changes

If they don't exist, mention it in the review.

4. **Gather the quarter** of step 1, by its calendar bounds (macOS `/usr/bin/find` compares whole seconds, so these bounds keep a file saved at midnight in the quarter that starts then; GNU find and bfs, which Claude Code's shell runs as `find`, compare fractions of a second, so a file saved after 23:59:59 and before midnight lands in the quarter that starts at that midnight: when that matters, check the candidates from the adjacent quarter with `stat`). First work out this review's output path, the file step 6 saves: a path the user gave for this review wins (rule 6 of **Brain** in SKILL.md), otherwise the path **Storage** in SKILL.md gives for this scope, with the file name of step 6. On a rerun that file is already there: leave it out of what either find prints. Leave out as well an earlier run saved under another name. Print the opening frontmatter of each printed file, and nothing below it: `awk 'NR == 1 && $0 != "---" { exit } NR > 1 && $0 == "---" { exit } NR > 1' "<file>"`. Leave a file out when its frontmatter has `type: review`, this review's `period` and this review's `scope` (`personal` or the project name), quotes ignored. A file with `type: review` and this `period` but no `scope` was saved before reviews carried one: ask the user whether it is an earlier run of this review before you leave it out. Then list the files, paths only:

- Project review: `find "{PROJECT_PATH}/strategy" -type f -name '*.md' -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"` (analyses, decisions, and past reviews in `strategy/reviews/`). Do not read `{BRAIN_PATH}/areas/decisions/` or any area's `decisions/`, those are personal. From what it prints, leave out also this review's file under its default name (`{PROJECT_PATH}/strategy/reviews/{YYYY}-Q{n}-quarterly.md`, there on a rerun), `{PROJECT_PATH}/strategy/strategy.md` (step 3 read it) and the previous review (the digest gets it on its own line).
- Personal review: `find "{BRAIN_PATH}/areas" -type f -name '*.md' -not -path "{BRAIN_PATH}/areas/reviews/*" -not -path "{BRAIN_PATH}/areas/learning/daily-feedback/*" -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"`, grouped by area (the reviews reach the digest as its units, and the daily feedback through the weekly reviews' recommendations). Do not read `resources/strategy/` (reference material) or any project's `strategy/`. For projects, list names and one line of status only.

Then roll the quarter up with the `digest` agent (named step, always; its file is `../driver/agents/digest.md`). It reads the quarter's monthly reviews, opening the weekly reviews only for a missing or thin month, and the files listed above, and keeps them out of this conversation:

```
subagent_type: atlas-core:digest
prompt: "Cadence: quarterly. Period: {YYYY}-Q{n}, {first day YYYY-MM-DD} to {last day YYYY-MM-DD}
Brain root: {BRAIN_PATH}
Units, one line per month of the quarter: {YYYY-MM}: {BRAIN_PATH}/areas/reviews/{YYYY-MM}-monthly.md, or 'missing'
Previous review: {the previous quarter's review, at the path Storage gives for this scope, or 'none'}
Projects: {project review: '{PROJECT_PATH}; knowledge source: {the external source its AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}'. Personal review: 'none'}
Other sources to query: none
Decisions and analyses: {the absolute paths left from the find above, or 'none'}
Read scope: {project review: '{PROJECT_PATH} and {BRAIN_PATH}/areas/reviews/. Do not read {BRAIN_PATH}/areas/decisions/ or any area's decisions/: those are personal. Changed files: under {PROJECT_PATH}. The personal reviews are read for this project only: take what concerns {PROJECT} and leave out every personal matter (health, family, money, other clients and projects). Privacy wins over quoting: quote a line only when all of it concerns {PROJECT}; otherwise mark a paraphrase of the {PROJECT} part with its date, or write (personal, left out), and drop totals you cannot attribute to {PROJECT} alone.' Personal review: '{BRAIN_PATH}. Do not read {BRAIN_PATH}/resources/strategy/ or any project's strategy/. Changed files: under {BRAIN_PATH}/projects, {BRAIN_PATH}/areas, {BRAIN_PATH}/resources, {BRAIN_PATH}/inbox and {BRAIN_PATH}/archives. Report projects by name and one line of status only, with no project file names under Files changed.'}

Return the Digest block defined in your instructions. Do NOT create or change any file."
```

Wait for it: the next steps are built on its block, so do not read the monthly reviews or the listed files yourself. If the `atlas-core:digest` agent type is not available, start a fresh subagent whose prompt is the body of `../driver/agents/digest.md` followed by the filled prompt.

5. Walk through quarterly questions. In a project review, apply the digest's privacy rule to the user's answers too: only what concerns {PROJECT} goes into the review, never a personal matter (health, family, money, other clients and projects).

- **Goals Achievement**: Quarter goals met? What was achieved? What wasn't, and why?
- **Strategic Progress**: Moving toward vision? Pivots needed? Compare against strategy.md goals.
- **Major Wins**: Biggest accomplishments? What made them possible?
- **Major Challenges**: Biggest obstacles? What would you do differently?
- **Key Decisions**: for each decision the digest lists with no recorded outcome, how did it turn out?
- **Next Quarter**: Strategic priorities? Changes to approach?

6. Save using the Quarterly Review template from `templates/strategic-review.md`, at the output path of step 4. Its default file name is `{YYYY}-Q{n}-quarterly.md`, and its `period` is `{YYYY}-Q{n}`, both for the quarter of step 1. Project review: before saving, replace every embed in the text with plain text: any `![[...]]`, whatever it points at (a note, a heading, a block, a base or a file), `![...](...)` pointing at a note, and a `query` or `base` code block. An embed shows its target as the target reads whenever the review is opened, so a personal line added to the target later would show inside this review. In its place, write out what it shows about {PROJECT} when its target sits inside `{PROJECT_PATH}`; otherwise do not open the target, and write a plain link to it (the same link without its `!`) or drop it. Then check the final text, the replaced parts included, and take out every personal matter (health, family, money, other clients and projects).

---

## Annual

**Purpose**: Full-year retrospective, strategic reset, long-term direction.

**Setup**: run **Brain** from SKILL.md, and **Project** only when the request names a project or the working folder resolves to one. Otherwise the review is personal: do not ask which project.

### Process

1. **Get the year.** A year the user names wins ("2025 review", "last year"). Otherwise it is the current year (`date '+%Y'`), except in January, when "year in review" means the year that just ended: ask if unsure. Its bounds are January 1 to December 31. Every step below, the file name and the template's `period` use that year, never today's.

2. **Determine review scope**:

If the task resolves to a project, ask: "Is this a review of {PROJECT} specifically, or a personal review?" If it resolves to none, it is personal: do not ask.

3. **Load project context** (project review only):
   1. Read `{PROJECT_PATH}/context.md`
   2. Read `{PROJECT_PATH}/strategy/strategy.md`: compare annual results against vision and strategic goals
   3. Read all files in `{PROJECT_PATH}/competitors/`: assess how competitive landscape evolved over the year

4. **Gather the year** of step 1, by its calendar bounds. First work out this review's output path as step 4 of Quarterly says, with the file name of step 6 here, and leave it out of what either find prints, together with an earlier run of it, found by its frontmatter as step 4 of Quarterly says, with this year's `period`.

- Project review: `find "{PROJECT_PATH}/strategy" -type f -name '*.md' -newermt "{year - 1}-12-31 23:59:59" ! -newermt "{year}-12-31 23:59:59"` (analyses, decisions, and past reviews in `strategy/reviews/`). Do not read `{BRAIN_PATH}/areas/decisions/` or any area's `decisions/`, those are personal. From what it prints, leave out also this review's file under its default name (`{PROJECT_PATH}/strategy/reviews/{YYYY}-annual.md`, there on a rerun), `{PROJECT_PATH}/strategy/strategy.md` (step 3 read it), the previous review and every quarterly review (the next paragraph adds this year's).
- Personal review: `find "{BRAIN_PATH}/areas" -type f -name '*.md' -not -path "{BRAIN_PATH}/areas/reviews/*" -not -path "{BRAIN_PATH}/areas/learning/daily-feedback/*" -newermt "{year - 1}-12-31 23:59:59" ! -newermt "{year}-12-31 23:59:59"`, grouped by area (the reviews reach the digest as its units, and the daily feedback through the weekly reviews' recommendations). Do not read `resources/strategy/` (reference material) or any project's `strategy/`. For projects, list names and one line of status only.

Then list the year's four quarterly reviews for this review's scope by name, without reading them: `ls` the paths `{PROJECT_PATH}/strategy/reviews/{YYYY}-Q{n}-quarterly.md` (project review) or `{BRAIN_PATH}/areas/reviews/{YYYY}-Q{n}-quarterly.md` (personal review), for n from 1 to 4. Going by name also finds a Q4 review saved the next January. Add the ones that exist to the paths above, once each.

Then roll the year up with the `digest` agent, called as in step 4 of Quarterly, with `Cadence: annual`, the period `{YYYY}` from `{YYYY}-01-01` to `{YYYY}-12-31`, one unit per month of the year, last year's annual review as the previous review, those paths as Decisions and analyses and the same read scope for this review's scope. Wait for it, and do not read the monthly reviews, the quarterly reviews or the listed files yourself. If the `atlas-core:digest` agent type is not available, start a fresh subagent whose prompt is the body of `../driver/agents/digest.md` followed by the filled prompt.

5. Walk through annual questions. In a project review, apply the digest's privacy rule to the user's answers too: only what concerns {PROJECT} goes into the review, never a personal matter (health, family, money, other clients and projects).

- **Vision Progress**: Where did you want to be? Where are you? What's the gap?
- **Biggest Wins**: Top 3-5 accomplishments that moved the needle most. What made them possible?
- **Biggest Misses**: What didn't happen that should have? Root causes?
- **Strategic Pivots**: Did the strategy change during the year? Were those pivots right?
- **Competitive Evolution**: How did the landscape shift? Are you better or worse positioned?
- **Key Decisions**: for each decision the digest lists with no recorded outcome, how did it turn out?
- **What Would You Do Differently**: If you could redo the year, what changes?
- **Next Year Vision**: Where do you want to be in 12 months? What needs to change to get there?

6. Save using the Annual Review template from `templates/strategic-review.md`, at the output path of step 4. Its default file name is `{YYYY}-annual.md`. Project review: before saving, replace every embed in the text with plain text as step 6 of Quarterly says, then check the final text, the replaced parts included, and take out every personal matter (health, family, money, other clients and projects).
