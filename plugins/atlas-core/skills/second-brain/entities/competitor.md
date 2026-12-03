# Entity: Competitor profile
## Purpose

Competitor profiles document companies that compete in the same space. Each profile captures positioning, strengths, weaknesses, and differentiation. Competitor data feeds into strategic analysis and content differentiation.

## Storage

- **Path**: `{PROJECT_PATH}/competitors/{slug}.md`, one file per competitor
- **Type**: Collection (multiple per project)
- **Slug rule**: Lowercase, spaces to hyphens, strip non-alphanumeric except hyphens

## Template

Use the Competitor Profile template from `templates/competitor.md`.

**Required fields when creating**:

- Competitor name
- Website
- Domains: every domain they own, including old brands and the ones their customers' sites live on (`ghost.io`, `substack.com`). Content never links to any of them (`atlas-marketing:content` → `channels/blog.md` → Never link to competitors)
- Core offering
- Target market
- Positioning
- Strengths (3+)
- Weaknesses (3+)
- Our differentiation

## Context

Read `{PROJECT_PATH}/context.md` before creating a competitor profile. This provides comparison context for the differentiation section.

## Research enrichment

When creating a competitor, start the `researcher` agent to gather real data before writing the profile:

```
subagent_type: atlas-core:researcher
prompt: "Research question: competitor {competitor name}, {url}
Why: a competitor profile for the project
Find: what they offer (products, services, public pricing); how they position themselves (tagline, messaging, target audience); recent news; strengths and weaknesses from reviews, press and community; market position and notable customers; every domain they own
Existing notes to read first (absolute paths): {PROJECT_PATH}/context.md
Project root: {PROJECT_PATH}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Research block defined in your instructions, every finding with its URL and dates. Do NOT create or change any file."
```

If the agent type is not available, start a fresh subagent whose prompt is the body of `agents/researcher.md` followed by the filled prompt above; if you cannot start one, follow that file yourself and keep its output format.

Merge the researcher's findings with what the user provided. Present the combined profile to the user for confirmation before saving: the user may disagree with or want to adjust the researcher's findings.

## Management

- **Create**: Read project context first. Ask for competitor name and website. Start the `researcher` agent to enrich (Research enrichment above). Merge user input with research findings. Present for confirmation. Check if slug exists (offer overwrite or cancel). Create `competitors/` directory if needed. Write using template.
- **List**: Read all `.md` files in competitors directory. Display table: name, core offering, positioning, our differentiation.
- **Edit**: Find by name or slug. Show current values. Ask which sections to update. Preserve unchanged sections. Update `updated` timestamp.
- **Delete**: Confirm before deleting. Unlike themes, competitors are hard-deleted (no archive).

## Integration

- **Strategic analysis** (`../strategy/workflows/analyze.md`): Competitor files are loaded explicitly
- **Content research** (`atlas-marketing:content`, when installed): Competitor positioning informs differentiation angles
- **Competitive framework** (`../strategy/frameworks/competitive.md`): Analysis should pull from existing competitor profiles rather than asking from scratch
