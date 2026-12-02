# Marketing layout

The four `atlas-marketing` skills save a project's marketing files into this layout. It says where each file lives, what it is called and what it links to. A project's `STRUCTURE.md` wins over it: where that file names another folder, file name, frontmatter field or link style, follow it and use this page for the rest.

## Folders

Everything sits in `marketing/` under the project root. Create a folder when its first file needs it. The example project on this page is `acme-app`.

```
{PROJECT_PATH}/marketing/
├── brand-voice.md                 # Brand voice (brand)
├── visual-identity.md             # Visual identity (brand)
├── audiences/                     # Audience personas (brand)
│   └── {persona-slug}.md
├── themes/                        # Content themes (editorial)
│   ├── {theme-slug}.md
│   └── _archived/
├── calendars/                     # Content calendars, named by ISO week range (editorial)
│   └── {G}-W{ww}-W{ww}.md
├── ideas/                         # Post ideas, one file per session (editorial)
│   └── YYYY-MM-DD-{topic}.md
└── content/                       # One folder per piece (content, content-review)
    └── YYYY-MM-DD_{topic}/
        ├── 0_context.md           # Angle, constraints, framing
        ├── 1_research.md          # Research, shared by every channel
        ├── 2_plan.md              # Content brief, shared by every channel
        ├── 3_draft-{channel}.md   # Draft for one channel
        ├── 4_review-{channel}.md  # Review of that draft
        ├── 5_results-{channel}.md # Results after publishing
        └── resources/             # Image prompts, briefs and assets
```

The business files of the project (its context, strategy and competitor profiles) sit at the project root, next to `marketing/`.

## File names

| File | Name |
| --- | --- |
| Content folder | `YYYY-MM-DD_{topic}`: the date, then `_`, then the topic in lower case with hyphens |
| Pipeline file | The step number, then the channel for steps 3 to 5: `3_draft-linkedin.md` |
| Calendar | The ISO weeks it covers: `2026-W03-W06.md`. `date '+%G-W%V'` prints the current week |
| Post ideas and other dated notes | `YYYY-MM-DD-{kebab-case-topic}.md` |
| Theme, audience persona | A slug: lower case, spaces to hyphens, no other punctuation |

## Frontmatter

Every file starts with this block:

```yaml
---
created: 2026-01-12
modified: 2026-01-12
tags: [marketing, idea]
project: acme-app
related:
  - "[[projects/acme-app/context.md]]"
  - "[[projects/acme-app/marketing/brand-voice.md]]"
---
```

Content pipeline files add `topic`, which groups the files of one piece. The workflow that writes a file adds its own fields on top (`channel`, `status`, `approved`).

```yaml
---
created: 2026-01-12
modified: 2026-01-12
tags: [marketing, content]
project: acme-app
topic: pricing-page-teardown
related:
  - "[[projects/acme-app/marketing/content/2026-01-12_pricing-page-teardown/0_context.md]]"
  - "[[projects/acme-app/marketing/calendars/2026-W03-W06.md]]"
---
```

## The `related` property

`related` lists the files a file is directly connected to, as wikilinks. Obsidian draws graph edges only from `[[...]]`, and a search can follow the same links to the connected files.

- The path inside a wikilink starts at the vault root, which is the brain root, with no leading `/`: `"[[projects/acme-app/context.md]]"`.
- Quote each wikilink in YAML (`- "[[path]]"`), so the parser reads the brackets as a string.
- Link to files, never to folders.
- Fill `related` when you create a file. The other file needs no link back: Obsidian lists incoming links in its backlinks panel.
- When a file is renamed or moved, grep the brain for its old path and update the `related` entries that name it.

| File | Links to |
| --- | --- |
| Content pipeline files | Their siblings in the same content folder, the calendar that schedules the piece, the theme and audience files it references |
| Results files | The same, plus the post idea's file, the quarterly review and the series siblings |
| Themes and audience personas | Related themes and personas, the brand voice, the strategy |
| Brand voice | The theme and audience files that exist |
| Calendars | The brand voice, the themes, the previous calendar, the content that already exists for scheduled entries |

## Series navigation (results files only)

A series needs an explicit order, which `related` cannot express. If a piece belongs to a named series, add this line at the end of its results file:

```markdown
**Series**: {Series Name} | prev: [#N: Title](../YYYY-MM-DD_slug/5_results.md) | next: [#N: Title](../YYYY-MM-DD_slug/5_results.md)
```

The line goes only in `5_results.md` or `5_results-{channel}.md`. The first entry has `next` only and the last has `prev` only. After adding an entry, update the `next` link of the one before it.

## Without a brain, and content kept elsewhere

With no brain configured, the same tree sits under the current folder, and wikilink paths start there.

A project's `STRUCTURE.md` can place the content folders somewhere else, for example in `posts/`. The workflows then use that folder as `{CONTENT_DIR}`, in place of `marketing/content`.

The map of the whole brain is `atlas-core:second-brain` → `reference/folder-structure.md`. This file is the part `atlas-marketing` owns.
