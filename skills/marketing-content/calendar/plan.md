# Calendar: Plan

**Purpose**: Plan the next content calendar with phase objectives.

## Checkpoint Enforcement (CRITICAL)

**STOP AND WAIT at every checkpoint.**

## Setup

Execute **Full** config from `atlas:second-brain`.

## Process

1. **Define the number of weeks with the user:**
   - Ask how many weeks this calendar should cover. Recommend a few (around 4): a very short calendar means planning all the time, and a long one (12 weeks, a quarter) drifts because priorities change quickly in many projects
   - Rename any calendar in `marketing/calendars/` that isn't named by week range (see `second-brain/entities/calendar.md`, Older files) and update its links
   - Find the latest calendar in `marketing/calendars/` and its last ISO week; the new one starts the week after (or the current week if there is none): `date '+%G-W%V'`
   - The file is `{G}-W{ww}-W{ww}.md`, e.g. `2026-W50-W53.md` (see `second-brain/entities/calendar.md`). Never cover a week another calendar already has
   - If the new calendar takes over weeks the previous one still names (it ended early, or its last entries move here), rename the previous file to the weeks it really covered and update every link to it before saving the new one

2. **Load project knowledge:**

Read these files to inform planning:

- `{PROJECT_PATH}/strategy/strategy.md` — Vision, goals, priorities, success metrics
- `{PROJECT_PATH}/marketing/themes/*.md` — Available content themes (topics, keywords, frequency targets)
- `{PROJECT_PATH}/marketing/audiences/*.md` — Target audience personas (goals, pain points, preferred channels)

Skip any that don't exist yet, but note them as gaps to the user and propose creating them first.

3. **Survey existing content:**

```bash
# List all content folders with their pipeline state
ls ${PROJECT_PATH}/marketing/content/*/1_research.md 2>/dev/null
ls ${PROJECT_PATH}/marketing/content/*/2_plan.md 2>/dev/null
ls ${PROJECT_PATH}/marketing/content/*/3_draft-*.md 2>/dev/null
```

```bash
# Open post ideas: the bench (see second-brain/entities/ideas.md)
grep -l "| Open |" ${PROJECT_PATH}/marketing/ideas/*.md 2>/dev/null
```

```bash
# Read the latest calendar: slipped entries, bench and extras carry over
ls ${PROJECT_PATH}/marketing/calendars/*-W*.md 2>/dev/null | sort | tail -1 | xargs cat 2>/dev/null
```

4. **Analyze content state:**

From the loaded knowledge and content survey, build:

- Content pieces with dates and pipeline status
- Theme coverage (which themes have content, which are underserved)
- Audience coverage (which personas are being addressed)
- Gaps (weeks with no content)
- Scheduling conflicts
- **Refresh passes due**: published blog posts whose `refresh_passes` dates (see the GEO section of `channels/blog.md`) fall in these weeks. Schedule them as calendar entries alongside new content. A published post decays out of AI citations in 60-90 days without an update, so a refresh pass is usually worth more than a net-new post in a saturated theme

5. **Present analysis and gather phase objectives:**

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

## Gaps Identified
1. Week {n}: No content → Recommend: Blog on {theme}
2. {Theme}: Underrepresented → Recommend: Add {n} posts

## Conflicts
1. {Date}: {description} → Recommend: {action}
```

6. **CHECKPOINT — STOP AND WAIT.**

```
Save calendar? (y/n)
This will create: marketing/calendars/{G}-W{ww}-W{ww}.md
```

7. **Assign per-entry references:**

For each scheduled entry, ask: "Which competitor or audience files should be loaded when working on this piece?"

List available files:

- Competitors: `ls {PROJECT_PATH}/competitors/*.md`
- Audiences: `ls {PROJECT_PATH}/marketing/audiences/*.md`

Populate the References column accordingly. Leave empty for entries that don't need specific context. Entries that come from a post idea cite its ID (`2026-11-29#2`).

8. **If confirmed**, save the calendar using the Content Calendar template from `second-brain/templates/calendar.md` at path `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`.

9. **Mark scheduled ideas:** in each idea's own file, set its status to `Scheduled: {calendar file}`.

10. **Populate `related` in frontmatter** (see `second-brain/reference/cross-referencing.md`): Add vault-root paths to brand-voice.md, themes, the previous calendar, and any existing content folders for scheduled entries.

11. **Schedule the next calendar:** if the user keeps a task or to-do system, add a task due in this calendar's last week: "Plan the next content calendar ({G}-W{ww} onwards)". Say so in the summary.
