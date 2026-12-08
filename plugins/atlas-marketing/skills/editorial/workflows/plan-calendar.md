# Calendar: Plan
**Purpose**: Plan the next content calendar with phase objectives.

## Checkpoint enforcement

**Stop and wait at every checkpoint.**

## Setup

Run **Setup** from SKILL.md (Brain, Project, then the project's foundations).

## Process

1. **Define the number of weeks with the user:**
   - Ask how many weeks this calendar should cover. Recommend a few (around 4): a very short calendar means planning all the time, and a long one (12 weeks, a quarter) drifts because priorities change quickly in many projects
   - Find the latest calendar in `marketing/calendars/` and its last ISO week; the new one starts the week after (or the current week if there is none): `date '+%G-W%V'`
   - The file is `{G}-W{ww}-W{ww}.md`, e.g. `2026-W50-W53.md` (see `entities/calendar.md`). Never cover a week another calendar already has
   - If the new calendar takes over weeks the previous one still names (it ended early, or its last entries move here), rename the previous file to the weeks it really covered and update every link and idea status that names it before saving the new one

2. **Load project knowledge:**

Read these files to inform planning:

- `{PROJECT_PATH}/strategy/strategy.md`: Vision, goals, priorities, success metrics
- `{PROJECT_PATH}/marketing/themes/*.md`: Available content themes (topics, keywords, frequency targets)
- `{PROJECT_PATH}/marketing/audiences/*.md`: Target audience personas (goals, pain points, preferred channels)

Skip any that don't exist yet, but note them as gaps to the user and propose creating them first.

3. **Start from the angles:**

Every entry starts from an angle: an opinion the author wants to share, or a question they want to answer. Data never starts an entry. A number, a result or an open idea with nothing to say about it gets no date just because it exists or a week is empty.

- Read the latest calendar first (the last command in step 4): entries that slipped or carry over are candidates too, each with its angle, or with the question of what it is when it has none. One left without an angle goes back to the bench.
- Ask the user what they want to say in this period: the opinions they hold and the questions they want answered.
- Propose candidates only from what the user has said or written (strategy, themes, earlier posts, notes), each with where it comes from. An opinion the user hasn't stated is a question for them, never an angle.
- An angle is a sentence or two: enough to judge whether there is a post behind it, not the full context. The piece's context step (`../content/workflows/context.md`) develops it.

**Stop and wait.** Go on once the user has kept, changed or dropped each angle.

4. **Survey existing content and data:**

This is what the angles are checked against.

`{CONTENT_DIR}` is the project's content folder: `{PROJECT_PATH}/marketing/content`, unless the project's `STRUCTURE.md` places content elsewhere (`../content/SKILL.md` → Content folder discovery).

```bash
# List all content folders with their pipeline state
ls "{CONTENT_DIR}"/*/1_research.md 2>/dev/null
ls "{CONTENT_DIR}"/*/2_plan.md 2>/dev/null
ls "{CONTENT_DIR}"/*/3_draft-*.md 2>/dev/null
ls "{CONTENT_DIR}"/*/5_results*.md 2>/dev/null
```

```bash
# Open post ideas: the bench (see entities/ideas.md)
grep -l "| Open |" ${PROJECT_PATH}/marketing/ideas/*.md 2>/dev/null
```

```bash
# Read the latest calendar: slipped entries, bench and extras carry over
ls ${PROJECT_PATH}/marketing/calendars/*-W*.md 2>/dev/null | sort | tail -1 | xargs cat 2>/dev/null
```

File names are not evidence. Before a data verdict in step 5, open what it would rest on: the results files of the pieces an angle draws on, and the Evidence column of each idea row with the source it points to.

5. **Analyze content state:**

From the loaded knowledge and content survey, build:

- **Data verdict for each angle**: whether the data at hand answers it. Enough; partly, with what is missing named (a benchmark, a query, a source) and its effort; or it doesn't fit. A verdict names the evidence it rests on (a results file, an idea row, a source)
- **Data with no angle**: for open ideas, results and data that no angle uses, ask the user which question they answer. Once the question is written down, it is an angle like the others, with its own data verdict. Without one, it stays on the bench (step 10)
- Content pieces with dates and pipeline status
- Theme coverage (which themes have content, which are underserved)
- Audience coverage (which personas are being addressed)
- Gaps (weeks with no content)
- Scheduling conflicts
- **Refresh passes due**: published blog posts whose `refresh_passes` dates (see the GEO section of `../content/channels/blog.md`) fall in these weeks. Schedule them as calendar entries alongside new content. A refresh pass records the angle of the post it refreshes: the Angle section of its `0_context.md`, else its calendar entry, else ask the user. A published post decays out of AI citations in 60-90 days without an update, so a refresh pass is usually worth more than a net-new post in a saturated theme

6. **Present analysis and gather phase objectives:**

Show each entry with its angle and data verdict, never a bare title. Only an entry with an angle gets a date. A week with none stays open.

```
Calendar Planning: {Project} - {G}-W{ww} to W{ww}

## Phase Context
**Period**: {start date} - {end date}
**Phase Objective**: {ask user for high-level goal}
**Success Criteria**:
- {ask user for measurable targets}

## Current State
- Campaigns planned: {n}
- Blog posts scheduled: {n}
- Theme coverage: {breakdown}

## Entries
1. {date}: {opinion or question} → Data: {enough / partly: what is missing and its effort / doesn't fit}, from {evidence}

## Gaps Identified
1. Week {n}: No entry with an angle → Open, or an angle from the bench: {opinion or question}
2. {Theme}: Underrepresented → An angle for it: {opinion or question}, or leave it

## Conflicts
1. {Date}: {description} → Recommend: {action}
```

7. **Checkpoint: stop and wait.**

```
Save calendar? (y/n)
This will create: marketing/calendars/{G}-W{ww}-W{ww}.md
```

8. **Assign per-entry references:**

For each scheduled entry, ask: "Which competitor or audience files should be loaded when working on this piece?"

List available files:

- Competitors: `ls {PROJECT_PATH}/competitors/*.md`
- Audiences: `ls {PROJECT_PATH}/marketing/audiences/*.md`

Populate the References column accordingly, with paths from the project root (`competitors/acme.md`, `marketing/audiences/technical-tim.md`). Leave empty for entries that don't need specific context. Entries that come from a post idea cite its ID and, next to it, the idea file's path from the project root (`2026-11-29#2 marketing/ideas/2026-11-29-pricing.md`): two idea files from the same day both number their rows from 1, so the ID alone can point at two rows.

9. **If confirmed**, save the calendar using the Content Calendar template from `templates/calendar.md` at path `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`.

10. **Mark scheduled ideas:** in each idea's own file, set its status to `Scheduled: {calendar file}`. Save data left on the bench as an open idea (`entities/ideas.md` → Add) unless it has a row in any status, and set a carried-over idea that got no date and is still `Scheduled: {previous calendar}` back to `Open`.

11. **Populate `related` in frontmatter** (see `../content/reference/layout.md`): Add vault-root paths to brand-voice.md, themes, the previous calendar, and any existing content folders for scheduled entries.

12. **Schedule the next calendar:** add a to-do due on the Monday of this calendar's last week, where rule 8 of **Brain** says: "Plan the next content calendar ({G}-W{ww} onwards)". Say so in the summary.
