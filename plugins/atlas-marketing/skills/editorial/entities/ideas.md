# Entity: post ideas

## Purpose

Post ideas are the pool content calendars pick from. Each session that produces ideas (a conversation, a research pass, a call debrief) saves them in one dated file with the context they came from, so the reason behind an idea stays next to it.

## Storage

- **Path**: `{PROJECT_PATH}/marketing/ideas/{YYYY-MM-DD}-{topic}.md`, one file per session that produced ideas. Several sessions on the same day get separate files with different topics.
- **Type**: Collection (keyed by date and topic)
- **Template**: `templates/ideas.md`

## IDs

Every idea has a permanent ID: `{YYYY-MM-DD}#{n}`, the file's date plus its row number in that file (`2026-11-29#2`). Numbering restarts in each file. Calendars, content folders and other notes cite ideas by this ID with the idea file's path next to it, since two files from the same day both start at `#1`. Never renumber a row or reuse a number; a dropped idea keeps its row.

## Status

Status lives only in the idea's own row, never copied elsewhere:

| Status | Set by | Written as |
| --- | --- | --- |
| Open | the session that adds it | `Open` |
| Scheduled | calendar planning, when the idea gets a slot | `Scheduled: {calendar file}` |
| Published | the results step, once the post is out | `Published: {content folder}` |
| Dropped | whoever drops it, with the reason | `Dropped: {why}, {who} {date}` |

## Operations

- **Add**: when a session produces post ideas for a known project, write them to a new dated file (capture them to `inbox/` only when the project is unknown). Fill Context with what was being discussed, why the ideas came up and which sources were checked.
- **Find open ideas**: read every file in `marketing/ideas/` and collect the rows whose status is `Open`, e.g. `grep -l "| Open |" {PROJECT_PATH}/marketing/ideas/*.md`. Calendar planning uses this as the bench.
- **Update**: change the Status cell in the idea's own file. Content folders that came from an idea link that file in `related`.
- **Older idea lists**: a single list kept somewhere else (for example inside `calendars/`) moves into `marketing/ideas/` as one dated file named after the day it was created; its existing numbers become `{date}#{n}`.

## Integration

- **Calendar planning** (`calendar/plan.md`): builds the bench from open ideas and marks the ones it schedules.
- **Content results** (`../content/workflows/results.md`): marks the idea Published.
- **Capture** (`atlas-core:second-brain`, when installed): post ideas for a known project go here instead of `inbox/`.
