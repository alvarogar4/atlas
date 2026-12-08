# Entity: Post ideas

Post ideas are the pool content calendars pick from. Each session that produces ideas (a conversation, a research pass, a call debrief) saves them in one dated file with the context they came from.

- **Path**: `{PROJECT_PATH}/marketing/ideas/{YYYY-MM-DD}-{topic}.md`, one file per session that produced ideas. Several sessions on the same day get separate files with different topics.
- **IDs**: every idea has a permanent ID, `{YYYY-MM-DD}#{n}`, the file's date plus its row number in that file (`2026-11-29#2`). Numbering restarts in each file, and two files from the same day both start at `#1`, so calendars, content folders and other notes cite an idea by its ID with the idea file's path next to it. Never renumber a row or reuse a number; a dropped idea keeps its row.

## Status

Status lives only in the idea's own row, never copied elsewhere:

| Status | Set by | Written as |
| --- | --- | --- |
| Open | the session that adds it | `Open` |
| Scheduled | calendar planning, when the idea gets a slot | `Scheduled: {calendar file}` |
| Published | the results step, once the post is out | `Published: {content folder}` |
| Dropped | whoever drops it, with the reason | `Dropped: {why}, {who} {date}` |

## Operations

- **Add**: when a session produces post ideas for a known project, write them to a new dated file with the template below (capture them to `inbox/` only when the project is unknown). Fill Context with what was being discussed, why the ideas came up and which sources were checked.
- **Find open ideas**: read every file in `marketing/ideas/` and collect the rows whose status is `Open`, for example `grep -l "| Open |" "{PROJECT_PATH}/marketing/ideas/"*.md`. Calendar planning uses them as the bench.
- **Update**: change the Status cell in the idea's own file. A content folder that came from an idea links that file in `related`.
- **Older idea lists**: a single list kept somewhere else (for example inside `calendars/`) moves into `marketing/ideas/` as one dated file named after the day it was created; its existing numbers become `{date}#{n}`.

## Template

```yaml
---
project: {project_name}
type: content-ideas
created: {YYYY-MM-DD}
updated: {YYYY-MM-DD}
source: {conversation | research pass | call | inbox}
related:
  - "{note, call or research the ideas came from}"
---

# Ideas: {topic}

## Context

{What was being discussed, why these ideas came up, which sources were checked.}

## Ideas

IDs are `{YYYY-MM-DD}#{n}`. Flags: green publishable · yellow needs someone's OK or anonymizing · red blocked until a condition clears.

| # | Idea | Theme | Evidence | Flag | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | {one-line pitch} | {theme} | {source path or link} | {flag and why} | Open |
| 2 | {one-line pitch} | {theme} | {source} | {flag} | Scheduled: 2026-W50-W53 |
```
