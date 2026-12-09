# Post ideas

The pool that calendars pick from. Each session that produces post ideas (a conversation, a research pass, a call debrief) saves them in one dated file with the context they came from, so the reason behind each idea stays next to it.

One file per session, `{PROJECT_PATH}/marketing/ideas/{YYYY-MM-DD}-{topic}.md`, from `templates/ideas.md`. Two sessions on the same day get two files with different topics.

## IDs

An idea's permanent ID is `{YYYY-MM-DD}#{n}`: the file's date and the row number in that file (`2026-11-29#2`). Numbering restarts in each file, so whoever cites an idea (a calendar, a content folder, a note) puts the idea file's path next to the ID. Never renumber a row or reuse a number; a dropped idea keeps its row.

## Status

Status lives only in the idea's own row, never copied elsewhere:

| Status | Set by | Written as |
| --- | --- | --- |
| Open | the session that adds it | `Open` |
| Scheduled | calendar planning, when the idea gets a slot | `Scheduled: {calendar file}` |
| Published | the results step, once the post is out | `Published: {content folder}` |
| Dropped | whoever drops it, with the reason | `Dropped: {why}, {who} {date}` |

## Operations

- **Add**: ideas for a known project go to a new dated file here, never to `inbox/` (that is only for ideas whose project is unknown). Context says what was being discussed, why the ideas came up and which sources were checked.
- **Find open ideas**: the rows with status `Open` across `marketing/ideas/` (`grep -l "| Open |" {PROJECT_PATH}/marketing/ideas/*.md`). Calendar planning uses them as its bench.
- **Update**: change the Status cell in the idea's own file. A content folder that came from an idea links that file in `related`.
- **Older idea lists**: a single list kept somewhere else (inside `calendars/`, for example) moves into `marketing/ideas/` as one dated file named after the day it was created, and its numbers become `{date}#{n}`.
