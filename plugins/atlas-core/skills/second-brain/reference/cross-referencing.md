# Cross-referencing rules

**This is the single source of truth** for how brain files link to each other. Every skill that creates or updates files follows it. Search and recall follow the `related` property to find connected files, and Obsidian draws its graph from it.

## The `related` property

Every brain file should carry a `related` list in its frontmatter: wikilinks to the files it connects to. Wikilinks are required because Obsidian only creates graph edges from `[[...]]` syntax: plain YAML strings are invisible to the graph. Paths inside them are **relative to the vault root** (the brain root), without a leading `/`.

```yaml
---
related:
  - "[[projects/acme-app/marketing/brand-voice.md]]"
  - "[[projects/acme-app/marketing/audiences/technical-tim.md]]"
  - "[[projects/acme-app/marketing/calendars/2026-W05-W08.md]]"
---
```

Link the files that are **directly related** to the current one:

| File type                                         | Link to                                                    |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Content pipeline files                            | Siblings in the same content folder, calendar entry, theme |
| Entity files (themes, audiences, competitors)     | Related entities, brand-voice, strategy                    |
| Foundation files (context, strategy, brand-voice) | Themes, audiences they reference                           |
| Calendar files                                    | Brand voice, content folders for scheduled entries         |
| Inbox captures                                    | Project context or area files if clearly related           |
| Results files                                     | Calendar, quarterly review, series siblings                |

- Always link to files, never to directories.
- Quote wikilinks in YAML (`- "[[path]]"`) so the parser reads the brackets as a string.
- When creating a file, fill `related` with the connections you know. Other files need no link back: Obsidian shows incoming links in its backlinks panel.
- When a file is renamed or moved, grep for its old path across the brain and update the `related` entries that name it.

## Tags

Simple, broad categories in frontmatter, for filtering and browsing: no namespaces, no detailed hierarchies. Relationships between files go in `related`, not in tags.

```yaml
tags: [marketing, strategy, decision, content]
```

- Topics: `marketing`, `strategy`, `architecture`, `product`, `content`, `competitor`, `audience`
- Types: `idea`, `decision`, `learning`, `reference`
- Status: `urgent`, `blocked`, `review`
- Obsidian nests a tag at a `/`, which is supported for a project or a content type: `project/acme-app`, `content/blog`.

## Series navigation (results files only)

A content series needs explicit prev and next links, which `related` and tags can't express. If a piece belongs to a named series, add a series line at the end of its results file:

```markdown
**Series**: {Series Name} | prev: [#N: Title](../YYYY-MM-DD_slug/5_results.md) | next: [#N: Title](../YYYY-MM-DD_slug/5_results.md)
```

- Only in `5_results.md` (or `5_results-{channel}.md`).
- The first entry has `next` only, the last has `prev` only.
- When adding a new series entry, update the previous entry's `next` link.
