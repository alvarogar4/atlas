# Calendar Template

Template for content calendars (a range of ISO weeks agreed with the user; see `entities/calendar.md`).

## Content Calendar Template

**Path**: `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`

```yaml
---
project: {project_name}
period: {G}-W{ww} to W{ww}
created: {ISO timestamp}
updated: {ISO timestamp}
type: content-calendar
---

# Content Calendar: {G}-W{ww} to W{ww} ({start date} - {end date})

## Phase Objective

**Goal**: {high-level goal}

**Success Criteria**:
- [ ] {measurable target 1}
- [ ] {measurable target 2}

## Scheduled Content

| Week | Date | Content | Type | Theme | Objective | References | Status |
|------|------|---------|------|-------|-----------|------------|--------|
| W1 | {date} | {title} | Blog | {theme} | {objective} | competitors/acme.md | Planned |
| W2 | {date} | {title} | LinkedIn | {theme} | {objective} | marketing/audiences/technical-tim.md | Planned |
| W3 | {date} | {title} | Blog | {theme} | {objective} | | Planned |

```
