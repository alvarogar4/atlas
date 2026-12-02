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

4. **Gather the quarter** of step 1, by its calendar bounds (macOS `find` compares whole seconds, so these bounds keep a file saved at midnight in the quarter that starts then).

- Project review: `find "{PROJECT_PATH}/strategy" -name '*.md' -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"` (analyses, decisions, and past reviews in `strategy/reviews/`). Do not read `{BRAIN_PATH}/areas/decisions/` or any area's `decisions/`: those are personal.
- Personal review: `find "{BRAIN_PATH}/areas" -name '*.md' -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"`, grouped by area. Do not read `resources/strategy/` (reference material) or any project's `strategy/`. For projects, list names and one line of status only.

Read the files yourself when there are about 10 or fewer. With more, hand the reading to one general-purpose subagent: give it the absolute paths, the same do-not-read rules and "do not create files", and ask for the files grouped by type, a summary of the period, and the major decisions and changes. Its prompt also names, as absolute paths, the project root (or "none") and the only folders it may read, says that a link leading out of those folders is not opened, and names the project's external knowledge source to query as well, when the project declares one.

5. Read other reviews if they exist for the quarter to synthesize.

6. Walk through quarterly questions:

- **Goals Achievement**: Quarter goals met? What was achieved? What wasn't, and why?
- **Strategic Progress**: Moving toward vision? Pivots needed? Compare against strategy.md goals.
- **Major Wins**: Biggest accomplishments? What made them possible?
- **Major Challenges**: Biggest obstacles? What would you do differently?
- **Next Quarter**: Strategic priorities? Changes to approach?

7. Save using the Quarterly Review template from `templates/strategic-review.md`. Resolve the path with **Storage** in SKILL.md (project or personal). The file is `{YYYY}-Q{n}-quarterly.md`, and its `period` is `{YYYY}-Q{n}`, both for the quarter of step 1.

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

4. **Gather the year** of step 1, by its calendar bounds.

- Project review: `find "{PROJECT_PATH}/strategy" -name '*.md' -newermt "{year - 1}-12-31 23:59:59" ! -newermt "{year}-12-31 23:59:59"` (analyses, decisions, and past reviews in `strategy/reviews/`). Do not read `{BRAIN_PATH}/areas/decisions/` or any area's `decisions/`: those are personal.
- Personal review: `find "{BRAIN_PATH}/areas" -name '*.md' -newermt "{year - 1}-12-31 23:59:59" ! -newermt "{year}-12-31 23:59:59"`, grouped by area. Do not read `resources/strategy/` (reference material) or any project's `strategy/`. For projects, list names and one line of status only.

Read the files yourself when there are about 10 or fewer. With more, hand the reading to one general-purpose subagent: give it the absolute paths, the same do-not-read rules and "do not create files", and ask for the files grouped by type, a summary of the year, and the major decisions and changes. Its prompt also names, as absolute paths, the project root (or "none") and the only folders it may read, says that a link leading out of those folders is not opened, and names the project's external knowledge source to query as well, when the project declares one.

5. Read quarterly reviews for the year to synthesize.

6. Walk through annual questions:

- **Vision Progress**: Where did you want to be? Where are you? What's the gap?
- **Biggest Wins**: Top 3-5 accomplishments that moved the needle most. What made them possible?
- **Biggest Misses**: What didn't happen that should have? Root causes?
- **Strategic Pivots**: Did the strategy change during the year? Were those pivots right?
- **Competitive Evolution**: How did the landscape shift? Are you better or worse positioned?
- **What Would You Do Differently**: If you could redo the year, what changes?
- **Next Year Vision**: Where do you want to be in 12 months? What needs to change to get there?

7. Save using the Annual Review template from `templates/strategic-review.md`. Resolve the path with **Storage** in SKILL.md (project or personal).
