# Entity: Competitor profile

How to create, list, edit and delete a competitor profile: one file per competitor at `{PROJECT_PATH}/competitors/{slug}.md`, written from `templates/competitor.md`. The slug is the name in lowercase, spaces as hyphens, nothing but `a-z`, `0-9` and `-`: `echo "{name}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-'`. Profiles feed strategic analysis (`../strategy/workflows/analyze.md` loads them, and `../strategy/frameworks/competitive.md` starts from them instead of asking from scratch) and, when `atlas-marketing:content` is installed, the differentiation angles of content research.

**Required when creating**: name, website, domains, core offering, target market, positioning, 3 or more strengths, 3 or more weaknesses, and our differentiation. Domains are every domain they own, including old brands and the ones their customers' sites live on (`ghost.io`, `substack.com`): content never links to any of them (`atlas-marketing:content` → `channels/blog.md` → Never link to competitors).

## Create

1. Read `{PROJECT_PATH}/context.md`: the differentiation section compares against it.
2. Ask for the competitor's name and website.
3. Research it (Research enrichment below).
4. Merge the findings with what the user gave you and present the combined profile for confirmation before saving: the user may disagree with the findings or want to adjust them.
5. If the slug already exists, offer to overwrite or cancel. Create `competitors/` if needed and write the file from the template.

## Research enrichment

Start the `researcher` agent to gather real data before you write the profile:

```
subagent_type: atlas-core:researcher
prompt: "Research question: competitor {competitor name}, {url}
Why: a competitor profile for the project
Find: what they offer (products, services, public pricing); how they position themselves (tagline, messaging, target audience); recent news; strengths and weaknesses from reviews, press and community; market position and notable customers; every domain they own
Existing notes to read first (absolute paths): {PROJECT_PATH}/context.md
Project root: {PROJECT_PATH}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Research block defined in your instructions, every finding with its URL and dates. Do not create or change any file."
```

If the agent type is not available, start a fresh subagent whose prompt is the body of `agents/researcher.md` followed by the filled prompt above.

## List, edit, delete

- **List**: read every `.md` file in `competitors/` and show a table: name, core offering, positioning, our differentiation.
- **Edit**: find the profile by name or slug, show the current values and ask which sections to update. Keep the other sections and update the `updated` timestamp.
- **Delete**: confirm before deleting. A profile is deleted for good, not archived.
