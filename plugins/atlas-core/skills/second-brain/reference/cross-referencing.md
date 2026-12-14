# Cross-referencing rules

How brain files link to each other (rule 7 of **Brain**), and the tag conventions.

## The `related` property

Wikilinks, because Obsidian draws graph edges only from `[[...]]`; paths relative to the brain root, with no leading `/`, quoted so YAML reads the brackets as a string.

```yaml
---
related:
  - "[[projects/acme-app/marketing/brand-voice.md]]"
  - "[[projects/acme-app/marketing/audiences/technical-tim.md]]"
---
```

| File type | Link to |
| --- | --- |
| Content pipeline files | Siblings in the same content folder, calendar entry, theme |
| Entity files (themes, audiences, competitors) | Related entities, brand-voice, strategy |
| Foundation files (context, strategy, brand-voice) | Themes, audiences they reference |
| Calendar files | Brand voice, content folders for scheduled entries |
| Inbox captures | Project context or area files if clearly related |
| Results files | Calendar, quarterly review, series siblings |

- Link files, never folders.
- Fill `related` when you create a file. Don't add links back from the other files: Obsidian shows backlinks.
- When a file is renamed or moved, grep the brain for its old path and update the `related` entries that name it.

## Tags

Broad categories, for filtering and browsing. Relationships between files go in `related`, not in tags.

```yaml
tags: [marketing, strategy, decision, content]
```

- Topics: `marketing`, `strategy`, `architecture`, `product`, `content`, `competitor`, `audience`
- Types: `idea`, `decision`, `learning`, `reference`
- Status: `urgent`, `blocked`, `review`
- Sub-categories nest with `/` (`project/acme-app`, `content/blog`, `status/active`). Tags in frontmatter and inline `#tag` are both searchable.

## Series navigation (results files only)

A named content series gets a prev/next line at the end of `5_results.md` (or `5_results-{channel}.md`):

```markdown
**Series**: {Series Name} | prev: [#N: Title](../YYYY-MM-DD_slug/5_results.md) | next: [#N: Title](../YYYY-MM-DD_slug/5_results.md)
```

The first entry has `next` only, the last `prev` only. When you add an entry, update the previous entry's `next` link.
