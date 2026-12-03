# Calendar: view

**Purpose**: View the calendar that covers the current week, with theme balance.

## Setup

Run **Brain** and **Project** from SKILL.md.

## Process

1. **Determine the current ISO week:**

```bash
WEEK=$(date '+%G-W%V')
```

2. **Find current quarter content:**

`{CONTENT_DIR}` is the project's content folder: `{PROJECT_PATH}/marketing/content`, unless the project's `STRUCTURE.md` places content elsewhere (`../content/SKILL.md` → Content folder discovery).

```bash
# List content folders (match their dates against the calendar's weeks)
ls -d "{CONTENT_DIR}"/* 2>/dev/null
```

```bash
# Find the calendar whose week range contains $WEEK (files are {G}-W{ww}-W{ww}.md)
ls ${PROJECT_PATH}/marketing/calendars/*-W*.md 2>/dev/null
```

3. **Create calendars directory if needed:**

```bash
mkdir -p ${PROJECT_PATH}/marketing/calendars
```

4. **Read themes:**

```bash
ls ${PROJECT_PATH}/marketing/themes/*.md 2>/dev/null | head -20
```

5. **Generate summary:**

```
Marketing Calendar: {Project} - {G}-W{ww} to W{ww}

## Overview

| Week | Posts | Primary Theme |
|------|-------|---------------|
| W{ww} | {n} posts | {theme} |
| W{ww} | {n} posts | {theme} |

## Theme Balance
{Theme 1}: ████████░░ 80% (target: 70%) ✓
{Theme 2}: ██░░░░░░░░ 20% (target: 30%) ⚠

## Upcoming (Next 30 Days)
- {date}: {type} - {title}
- {date}: {type} - {title}

## Gaps
- Week {n}: No content planned
- {Theme}: Below target in this calendar
- Calendar ends W{ww}: next one planned? (if not, plan it this week)
```
