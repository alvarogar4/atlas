# Workflow: Plan the content calendar

Plan the next content calendar under one phase objective. **Stop and wait at every checkpoint.** Run **Setup** from SKILL.md first. Naming, rules, columns and template: `entities/calendar.md`.

### 1. Agree the weeks

- Ask the user how many weeks this calendar covers, and recommend a few, around 4 (`entities/calendar.md` → Length).
- Find the latest calendar in `marketing/calendars/` and its last ISO week. The new one starts the week after, or the current week when there is none (`date '+%G-W%V'`). Never cover a week another calendar already has.
- If the new calendar takes over weeks the previous one still names, rename the previous file to the weeks it really covered and update every link and idea status that names it before you save the new one.

### 2. Load project knowledge

Read `{PROJECT_PATH}/strategy/strategy.md` (vision, goals, priorities, success metrics: the calendar's objectives follow them), the active themes in `{PROJECT_PATH}/marketing/themes/*.md` (topics, keywords, frequency targets) and the personas in `{PROJECT_PATH}/marketing/audiences/*.md` (goals, pain points, preferred channels). Skip any that is missing, but name it to the user as a gap and propose creating it first.

### 3. Start from the angles

Every entry starts from an angle: an opinion the author wants to share, or a question they want to answer. Data never starts an entry: a number, a result or an open idea with nothing to say about it gets no date just because it exists or a week is empty.

- Read the latest calendar first (the last command of step 4): entries that slipped or carry over are candidates too, each with its angle, or with the question of what it is when it has none. One left without an angle goes back to the bench.
- Ask the user what they want to say in this period: the opinions they hold and the questions they want answered.
- Propose candidates only from what the user has said or written (strategy, themes, earlier posts, notes), each with where it comes from. An opinion the user hasn't stated is a question for them, never an angle.
- An angle is a sentence or two: enough to judge whether there is a post behind it. The piece's context step (`../content/workflows/context.md`) develops the full context.

**Stop and wait.** Go on once the user has kept, changed or dropped each angle.

### 4. Survey existing content and data

The angles are checked against these (`{CONTENT_DIR}`: `entities/calendar.md` → Rules):

```bash
# Content folders and their pipeline state
ls "{CONTENT_DIR}"/*/1_research.md 2>/dev/null
ls "{CONTENT_DIR}"/*/2_plan.md 2>/dev/null
ls "{CONTENT_DIR}"/*/3_draft-*.md 2>/dev/null
ls "{CONTENT_DIR}"/*/5_results*.md 2>/dev/null
# Open post ideas: the bench (entities/ideas.md)
grep -l "| Open |" "{PROJECT_PATH}/marketing/ideas/"*.md 2>/dev/null
# The latest calendar: slipped entries, bench and extras carry over
ls "{PROJECT_PATH}/marketing/calendars/"*-W*.md 2>/dev/null | sort | tail -1 | xargs cat 2>/dev/null
```

File names are not evidence. Before a data verdict in step 5, open what it would rest on: the results files of the pieces an angle draws on, and the Evidence column of each idea row with the source it points to.

### 5. Analyze the content state

Build, from the knowledge and the survey:

- **A data verdict for each angle**: whether the data at hand answers it. Enough; partly, with what is missing named (a benchmark, a query, a source) and its effort; or it doesn't fit. A verdict names the evidence it rests on (a results file, an idea row, a source).
- **Data with no angle**: for open ideas, results and data that no angle uses, ask the user which question they answer. A question written down is an angle like the others, with its own data verdict. Without one, the data stays on the bench (step 10).
- The content pieces with their dates and pipeline status, theme coverage (which themes have content, which are below target), audience coverage (which personas are addressed), gaps (weeks with no content) and scheduling conflicts.
- **Refresh passes due**: published blog posts whose `refresh_passes` dates (the GEO section of `../content/channels/blog.md`) fall in these weeks. Schedule them as calendar entries alongside new content, each with the angle of the post it refreshes: the Angle section of that post's `0_context.md`, else its calendar entry, else ask the user. A published post decays out of AI citations in 60-90 days without an update, so a refresh pass is usually worth more than a net-new post in a saturated theme.

### 6. Present the analysis and gather the phase objective

Show, under "Calendar Planning: {Project} - {G}-W{ww} to W{ww}":

- **Phase context**: the period (start and end date). Ask the user for the phase objective (the high-level goal) and the measurable success criteria.
- **Current state**: how many campaigns are planned and blog posts scheduled, and the theme coverage.
- **Entries**, never a bare title: `{date}: {opinion or question} → Data: {enough / partly: what is missing and its effort / doesn't fit}, from {evidence}`. Only an entry with an angle gets a date.
- **Gaps**: a week with no entry with an angle stays open, or takes an angle from the bench; an underrepresented theme gets an angle proposed for it, or is left.
- **Conflicts**: the date, what clashes and the action you recommend.

### 7. Ask before saving

Ask "Save calendar? (y/n)" and name the file it will create: `marketing/calendars/{G}-W{ww}-W{ww}.md`. **Stop and wait.**

### 8. Assign per-entry references

For each scheduled entry, ask: "Which competitor or audience files should be loaded when working on this piece?" List the files there are (`ls {PROJECT_PATH}/competitors/*.md`, `ls {PROJECT_PATH}/marketing/audiences/*.md`) and fill the References column (`entities/calendar.md` → Columns).

An entry that comes from a post idea cites its ID and, next to it, the idea file's path from the project root (`2026-11-29#2 marketing/ideas/2026-11-29-pricing.md`): the ID alone can point at two rows (`entities/ideas.md` → IDs).

### 9. Save

If the user confirmed, save the calendar with the template in `entities/calendar.md` as `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`.

### 10. Mark the ideas

In each scheduled idea's own file, set its status to `Scheduled: {calendar file}`. Save data left on the bench as an open idea (`entities/ideas.md` → Add) unless it has a row in any status. Set a carried-over idea that got no date and is still `Scheduled: {previous calendar}` back to `Open`.

### 11. Fill `related`

Add to the calendar's frontmatter (`../content/reference/layout.md`) vault-root paths to `brand-voice.md`, the themes, the previous calendar and any existing content folders for scheduled entries.

### 12. Schedule the next calendar

Add a to-do due on the Monday of this calendar's last week, where rule 8 of **Brain** says: "Plan the next content calendar ({G}-W{ww} onwards)". Say so in the summary.
