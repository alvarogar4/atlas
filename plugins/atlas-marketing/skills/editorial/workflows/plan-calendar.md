# Plan the next calendar

Plans the next few weeks of publishing with the user. Every entry starts from an angle the user holds, is checked against the data, and nothing is saved before the user's OK. Names, overlaps and columns follow `entities/calendar.md`.

### 1. Weeks

Agree with the user how many weeks the calendar covers (about 4, `entities/calendar.md` says why). It starts the week after the latest calendar in `marketing/calendars/` ends, or this week (`date '+%G-W%V'`) when there is none, and never covers a week another calendar has. If it takes over weeks the previous calendar still names (that one ended early, or its last entries move here), rename the previous file to the weeks it really covered and update every link and idea status that names it, before saving the new one.

### 2. Read the project

Read `{PROJECT_PATH}/strategy/strategy.md` (vision, goals, priorities, success metrics), `marketing/themes/*.md` and `marketing/audiences/*.md`. Name each one that is missing as a gap and offer to create it first.

### 3. Angles

Every entry starts from an angle: an opinion the author wants to share or a question they want answered. Data never starts an entry: a number, a result or an idea with nothing to say about it gets no date just because it exists or a week is empty.

- Read the latest calendar first. Entries that slipped or carry over are candidates too, each with its angle, or with the question of what it is when it has none. One left without an angle goes back to the bench.
- Ask the user what they want to say in this period: the opinions they hold and the questions they want answered.
- Propose candidates only from what the user has said or written (strategy, themes, earlier posts, notes), each with where it comes from. An opinion the user has not stated is a question for them, never an angle.
- An angle is a sentence or two, enough to judge whether there is a post behind it. The piece's context step (`../content/workflows/context.md`) develops it.

**Stop and wait.** Go on once the user has kept, changed or dropped each angle.

### 4. Survey content and data

`{CONTENT_DIR}` is the project's content folder (`../content/SKILL.md` → Content folder discovery). List its content folders with the pipeline files each holds (`1_research.md`, `2_plan.md`, `3_draft-*.md`, `4_review-*.md`, `5_results*.md`; `../content/workflows/status.md` reads them per channel), the open post ideas (`entities/ideas.md` → Find open ideas) and the latest calendar (the last `marketing/calendars/*-W*.md` in sort order, read in full: slipped entries, the bench and extras carry over).

File names are not evidence. Before a data verdict, open what it would rest on: the results files of the pieces an angle draws on, and the Evidence column of each idea row with the source it points to.

### 5. Analyze

From steps 2 to 4, build:

- **A data verdict for each angle**: enough; partly, naming what is missing (a benchmark, a query, a source) and its effort; or it doesn't fit. It names its evidence (a results file, an idea row, a source).
- **Data with no angle**: for open ideas, results and data that no angle uses, ask the user which question they answer. Once that question is written down, it is an angle like the others, with its own verdict. Without one, it stays on the bench (step 10).
- The content pieces with their dates and pipeline status, theme coverage (which themes are underserved), persona coverage, weeks with no content and scheduling conflicts.
- **Refresh passes due**: published blog posts whose `refresh_passes` dates (`../content/channels/blog.md` → Publishing and refresh cadence) fall in these weeks become entries next to the new content. A refresh pass carries the angle of the post it refreshes: the Angle section of its `0_context.md`, else its calendar entry, else ask the user. A post that is not updated drops out of AI citations in 60-90 days, so a refresh pass is usually worth more than a new post in a saturated theme.

### 6. Present

Show each entry with its angle and data verdict, never a bare title. Only an entry with an angle gets a date; a week with none stays open. Ask for the phase objective and its success criteria here.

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

### 7. Confirm

**Stop and wait.**

```
Save calendar? (y/n)
This will create: marketing/calendars/{G}-W{ww}-W{ww}.md
```

### 8. References

For each entry, ask which competitor or audience files to load when working on it, listing `{PROJECT_PATH}/competitors/*.md` and `{PROJECT_PATH}/marketing/audiences/*.md`. Write them as paths from the project root (`competitors/acme.md`, `marketing/audiences/technical-tim.md`), or leave the cell empty. An entry that comes from a post idea cites the idea's ID with the idea file's path next to it (`2026-11-29#2 marketing/ideas/2026-11-29-pricing.md`): two idea files from the same day both number their rows from 1.

### 9. Save

Save from `templates/calendar.md` as `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`. In `related` (`../content/reference/layout.md`), list the brand voice, the themes, the previous calendar and the content folders that already exist for scheduled entries.

### 10. Update the ideas

In each scheduled idea's own file, set its status to `Scheduled: {calendar file}`. Save the data left on the bench as an open idea (`entities/ideas.md` → Add) unless it already has a row in any status. Set a carried-over idea that got no date and is still `Scheduled: {previous calendar}` back to `Open`.

### 11. Schedule the next calendar

Add a to-do due on the Monday of this calendar's last week, where rule 8 of **Brain** says: "Plan the next content calendar ({G}-W{ww} onwards)". Say so in the summary.
