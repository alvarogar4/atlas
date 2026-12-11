# Plan the next calendar

Plans the next few weeks of publishing with the user. Every entry starts from an angle the user holds and is checked against the data, and nothing is saved before the user's OK. Names, overlaps and columns follow `entities/calendar.md`.

### 1. Weeks

Agree how many weeks the calendar covers (about 4, `entities/calendar.md` says why). It starts the week after the latest calendar in `marketing/calendars/` ends, or this week (`date '+%G-W%V'`) when there is none, and covers no week another calendar has. If it takes over weeks the previous calendar still names, rename that file to the weeks it really covered and update every link and idea status that names it, before saving the new one.

### 2. Read the project

Read `{PROJECT_PATH}/strategy/strategy.md`, `marketing/themes/*.md` and `marketing/audiences/*.md`. Name each one that is missing as a gap and offer to create it first.

### 3. Angles

Every entry starts from an angle: an opinion the author wants to share or a question they want answered, in a sentence or two. A number, a result or an idea with nothing to say about it gets no date just because a week is empty.

- Read the latest calendar: entries that slipped or carry over are candidates too, each with its angle, or the question of what it is. One left without an angle goes back to the bench.
- Ask the user what they want to say in this period.
- Propose candidates only from what the user has said or written (strategy, themes, earlier posts, notes), each with its source. An opinion the user has not stated is a question for them, never an angle.

**Stop and wait.** Go on once the user has kept, changed or dropped each angle.

### 4. Survey content and data

List the content folders in `{CONTENT_DIR}` (`../content/SKILL.md` → Content folder discovery) with the pipeline files each holds, the open post ideas (`entities/ideas.md` → Find open ideas) and the latest calendar in full (slipped entries, the bench and extras carry over).

File names are not evidence: before a data verdict, open what it rests on, the results files an angle draws on and the source each idea row's Evidence column points to.

### 5. Analyze

- **A data verdict for each angle** (`entities/calendar.md` → Columns), with the effort of whatever is missing.
- **Data with no angle**: for open ideas, results and data no angle uses, ask the user which question they answer. Once written down, it is an angle like the others; without one, it stays on the bench.
- Pipeline status of each piece, theme and persona coverage, empty weeks and scheduling conflicts.
- **Refresh passes due**: published blog posts whose `refresh_passes` dates (`../content/channels/blog.md` → Refresh cadence) fall in these weeks become entries, carrying the angle of the post they refresh (its `0_context.md`, else its calendar entry, else ask). A refresh is often worth more than a new post in a saturated theme.

### 6. Present

Show each entry with its angle and data verdict, never a bare title. Only an entry with an angle gets a date; a week without one stays open. Ask for the phase objective and 2 or 3 measurable success criteria.

```
Calendar Planning: {Project} - {G}-W{ww} to W{ww}

Phase objective: {ask}
Success criteria: {ask}

## Entries
1. {date}: {opinion or question} → Data: {enough / partly: what is missing and its effort / doesn't fit}, from {evidence}

## Gaps
1. Week {n}: no entry with an angle → open, or an angle from the bench
2. {Theme}: underrepresented → an angle for it, or leave it

## Conflicts
1. {date}: {description} → {recommendation}
```

### 7. References

For each entry, ask which competitor or audience files to load when working on it, listing `{PROJECT_PATH}/competitors/*.md` and `{PROJECT_PATH}/marketing/audiences/*.md`. Write them as paths from the project root, or leave the cell empty. An entry from a post idea cites the idea's ID with its file's path (`2026-11-29#2 marketing/ideas/2026-11-29-pricing.md`), since two files of the same day both number from 1.

### 8. Confirm

Ask "Save calendar `marketing/calendars/{G}-W{ww}-W{ww}.md`?" **Stop and wait.**

### 9. Save

Save from `templates/calendar.md`. In `related` (`../content/reference/layout.md`), list the brand voice, the themes, the previous calendar and the content folders that exist for scheduled entries.

### 10. Update the ideas

Set each scheduled idea's status in its own file to `Scheduled: {calendar file}`. Save data left on the bench as an open idea (`entities/ideas.md` → Add) unless it already has a row. Set a carried-over idea that got no date and is still `Scheduled: {previous calendar}` back to `Open`.

### 11. Schedule the next calendar

Add a to-do due on the Monday of this calendar's last week, where rule 8 of **Brain** says: "Plan the next content calendar ({G}-W{ww} onwards)". Say so in the summary.
