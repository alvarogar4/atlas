# Marketing layout

Where the `atlas-marketing` skills save a project's marketing files, what each is called and what it links to. A project's `STRUCTURE.md` wins: where it names another folder, file name, field or link style, follow it and use this page for the rest.

## Folders

Everything sits in `marketing/` under the project root; a folder is created when its first file needs it. The project's context, strategy and competitor profiles sit at the project root, next to `marketing/`.

```
{PROJECT_PATH}/marketing/
├── brand-voice.md                 # Brand voice (brand)
├── visual-identity.md             # Visual identity (brand)
├── audiences/{persona-slug}.md    # Audience personas (brand)
├── themes/{theme-slug}.md         # Content themes (editorial), archived in themes/_archived/
├── calendars/{G}-W{ww}-W{ww}.md   # Content calendars, named by ISO week range (editorial)
├── ideas/YYYY-MM-DD-{topic}.md    # Post ideas, one file per session (editorial)
└── content/YYYY-MM-DD_{topic}/    # One folder per piece (content, content-review)
    ├── 0_context.md               # Angle, constraints, framing
    ├── 1_research.md              # Research, shared by every channel
    ├── 2_plan.md                  # Content brief, shared by every channel
    ├── 3_draft-{channel}.md       # Draft for one channel
    ├── 4_review-{channel}.md      # Review of that draft
    ├── 5_results-{channel}.md     # Results after publishing
    └── resources/                 # Image prompts, briefs and assets
```

Slugs (themes, personas, topics) are lower case with spaces as hyphens and no other punctuation. A calendar is named by the ISO weeks it covers: `date '+%G-W%V'` prints the current week.

With no brain, the same tree sits under the current folder and wikilink paths start there. The map of the whole brain is `atlas-core:second-brain` → `reference/folder-structure.md`.

## Frontmatter

Every file starts with this block; pipeline files add `topic`, which groups the files of one piece, and each workflow adds its own fields (`channel`, `status`, `approved`):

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

`related` lists the files a file is directly connected to, as wikilinks, because Obsidian draws graph edges only from `[[...]]`. Paths start at the brain root with no leading `/`, each quoted in YAML. Link files, never folders; the other file needs no link back. When a file is renamed or moved, grep the brain for its old path and update the `related` entries that name it.

| File | Links to |
| --- | --- |
| Content pipeline files | Their siblings, the calendar that schedules the piece, the theme and audience files it references |
| Results files | The same, plus the post idea's file, the quarterly review and the series siblings |
| Themes and audience personas | Related themes and personas, the brand voice, the strategy |
| Brand voice | The theme and audience files that exist |
| Calendars | The brand voice, the themes, the previous calendar, the content that exists for scheduled entries |

## Series navigation

A series needs an order, which `related` cannot express. A piece in a named series gets this line at the end of its results file, `5_results-{channel}.md` (or `5_results.md` in older pieces), and nowhere else:

```markdown
**Series**: {Series Name} | prev: [#N: Title](../YYYY-MM-DD_slug/5_results-{channel}.md) | next: [#N: Title](../YYYY-MM-DD_slug/5_results-{channel}.md)
```

The first entry has only `next`, the last only `prev`. After adding an entry, update the `next` link of the one before it.
