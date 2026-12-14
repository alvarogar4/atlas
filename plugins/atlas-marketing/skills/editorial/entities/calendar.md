# Content calendars

A calendar plans a few weeks of publishing under one phase objective. Each entry carries its angle, a data verdict, its objective and the project files to load when someone works on it.

## Files

- One file per calendar, `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`, named by the ISO weeks it covers. `{G}` is the ISO week-numbering year and weeks have two digits (`date '+%G-W%V'` prints the current week): `2026-W50-W53.md`. A calendar that crosses the year names both years: `2026-W52-2027-W03.md`.
- The length is agreed with the user each time. Recommend about 4 weeks: shorter means planning all the time, and 12 weeks drift as priorities change.
- Every week belongs to at most one calendar, even a finished one. To change a week another calendar covers, edit that calendar.
- When a calendar ends early, or its last entries move to a new one, rename it to the weeks it really covered (`2026-W45-W49.md` → `2026-W45-W48.md`) and update every link to it.

## Columns

The template is `templates/calendar.md`: the period, a phase objective, 2 or 3 measurable success criteria and the entries.

- **Angle**: the opinion the entry shares or the question it answers, in a sentence or two.
- **Data verdict**: whether the data at hand answers the angle: enough; partly, naming what is missing (a benchmark, a query, a source); or it doesn't fit. It names the evidence it rests on.
- **References**: the files to load when working on the entry, as paths from the project root, comma-separated: `competitors/{name}.md` when the post positions against a competitor, `marketing/audiences/{name}.md` for its reader. Empty when the defaults are enough. The strategy is read at planning time, never listed here.

## Operations

- **Plan**: `workflows/plan-calendar.md`.
- **Update**: edit the calendar's own file. An entry added, moved or changed goes through the angle checkpoint (`workflows/plan-calendar.md` step 3) and gets a data verdict; a refresh pass takes the angle of the post it refreshes. Show the change and save it only on the user's OK. **Stop and wait.**
- **List**: every calendar file in week order, one line each: weeks, number of entries, phase objective.
- **View**: find the calendar whose weeks include the current one, match the content folders in `{CONTENT_DIR}` (`../content/SKILL.md` → Content folder discovery) to its weeks by date, and read the themes. Show the posts per week with their theme, the upcoming entries of the next 30 days (date, type, title), each theme's share against its target, and the gaps: empty weeks, themes below target, and whether the next calendar is planned when this one ends soon.
