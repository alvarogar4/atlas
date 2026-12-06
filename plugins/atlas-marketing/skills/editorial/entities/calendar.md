# Entity: Content calendar
## Purpose

Content calendars define publishing plans with phase objectives, scheduled content, and theme balance. Each entry can reference specific project files (competitors, audiences) that should be loaded when working on that content piece.

## Storage

- **Path**: `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`, one file per calendar, always named by the ISO weeks it covers, whatever its length. `{G}` is the ISO week-numbering year and weeks are two digits (`date '+%G-W%V'`): `2026-W50-W53.md`. A calendar that crosses the year names both years: `2026-W52-2027-W03.md`.
- **Type**: Collection (keyed by week range)
- **Length**: agreed with the user for each calendar (step 1 of the planning flow); the name is always the week range. A few weeks (around 4) usually works best: much shorter means planning all the time, and long ranges (12 weeks, a quarter) drift because priorities change quickly in many projects.
- **No overlaps**: every week belongs to at most one calendar. The next calendar starts the week after the current one ends. To change a week that another calendar already covers, edit that calendar.
- **Moving entries to a later calendar**: when a calendar ends early, or its last weeks' entries move to a new calendar, rename the old calendar to the weeks it actually covers (`2026-W45-W49.md` → `2026-W45-W48.md`) and update every link to it in the brain. Two calendars never claim the same week, even when one of them is finished.

## Template

Use the Content Calendar template from `templates/calendar.md`.

**Required fields when creating**:

- Period: the number of weeks agreed with the user, starting the week after the latest calendar ends (or the current week if there is none)
- Phase objective (high-level goal for the period)
- Success criteria (2-3 measurable targets)
- Scheduled content entries (week, date, title, type, theme, angle, data verdict, objective, references)

**The `Angle` column** holds the opinion the entry shares or the question it answers, in a sentence or two. **The `Data verdict` column** says whether the data at hand answers it: enough; partly, with what is missing; or it doesn't fit, and names the evidence it rests on. An idea or a piece of data with no angle stays on the bench, never on a date.

**The `References` column** specifies project files to load when working on that content entry, as paths from the project root:

- Competitor files: `competitors/{name}.md` -- load when the post involves differentiation or competitive positioning
- Audience files: `marketing/audiences/{name}.md`. Load to understand the ideal reader for this piece
- Strategy file: `strategy/strategy.md` -- loaded automatically during calendar planning, not per-entry
- Leave empty when no specific context is needed beyond defaults

Examples:

- A post comparing your approach vs a competitor: `competitors/acme.md`
- A post targeting a specific persona: `marketing/audiences/technical-tim.md`
- A post targeting a persona with competitor context: `competitors/acme.md, marketing/audiences/technical-tim.md`

## Calendar planning flow

Calendar planning is more than CRUD. The planning process:

1. **Number of weeks**: agree with the user how many weeks this calendar covers. Recommend a few (around 4): very short calendars mean planning all the time, and long ones (12 weeks) drift because priorities change quickly in many projects. Then list `marketing/calendars/`, find the latest calendar's last week, and start the week after it (the current week if there is no calendar yet). Never plan a week another calendar already covers.
2. **Load strategy**: Read `{PROJECT_PATH}/strategy/strategy.md` to align calendar objectives with strategic goals.
3. **Angles first**: Ask the user for the opinions they want to share and the questions they want answered in this period. Every entry starts from one of them, never from the data at hand. Entries that slipped or carry over from the latest calendar come through this step too.
4. **Survey existing content**: List all content folders and their pipeline status (research/plan/draft/review/results).
5. **Read themes**: Load all active themes for coverage analysis.
6. **Check the previous calendar and open ideas**: Read the latest calendar (entries that slipped and extras carry over, through step 3) and the open post ideas in `marketing/ideas/` (the bench, see `entities/ideas.md`). Scheduled ideas get `Scheduled: {calendar file}` in their own row.
7. **Check the data against the angles**: Give each angle a data verdict, after opening the results files and the ideas' Evidence it rests on, and name that evidence. Data or an idea with no angle gets a date only once the user names the question it answers; otherwise it stays on the bench as an open idea (`entities/ideas.md`).
8. **Analyze gaps**: Identify weeks without planned content, themes below target frequency, and scheduling conflicts. A week with no entry that has an angle stays open.
9. **Gather objectives**: Ask user for phase objective and success criteria.
10. **For each entry, ask about references**: Which competitor or audience files are relevant to this piece? List available files from `competitors/` and `marketing/audiences/` directories.
11. **Write calendar**: Save using template with References column populated.
12. **Schedule the next one**: add a to-do due on the Monday of the calendar's last week, where rule 8 of **Brain** says, to plan the next calendar, so the next one exists before the current one runs out.

See `calendar/plan.md` for the full planning flow.

## Calendar viewing

Read the calendar that covers the current week, and themes. Display:

- Weekly overview (posts and primary theme per week)
- Theme balance visualization (actual vs target frequency)
- Upcoming content (next 30 days)
- Gaps (weeks without content, themes below target)

See `calendar/view.md` for the view flow.

## Management

- **Create/Update**: Use the planning flow above. Updating a calendar edits its own file; never create a second file for weeks it already covers. An entry added, moved or changed there goes through the angle checkpoint (step 3 of `calendar/plan.md`) and gets a data verdict; a refresh pass takes the angle of the post it refreshes.
- **View**: Use the viewing flow above.
- **List**: Show all calendar files in week order with a summary line each (weeks, content count, phase objective).

## Integration

- **Content research** (`../content/workflows/research.md`): Reads calendar for phase objectives, per-post objectives, AND referenced files (competitors/audiences for this specific entry)
- **Content planning** (`../content/workflows/plan.md`): Reads referenced audience files to inform channel selection and messaging
- **Theme management**: Calendars reference themes for content categorization and balance tracking
