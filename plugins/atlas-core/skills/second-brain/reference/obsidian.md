# Obsidian features reference

**This is the reference** for Obsidian-specific features available in brain notes. All notes remain standard markdown-compatible; these features enhance the experience when viewing in Obsidian.

## Link format

Atlas uses **standard relative markdown links** exclusively:

```markdown
[Display Text](../relative/path/to/file.md)
```

Obsidian also supports wikilinks (`[[Note]]`) but we only use them in one place: the frontmatter `related` property (`- "[[path/to/file.md]]"`). Obsidian's graph engine only creates edges from wikilinks, so plain paths in YAML are invisible to the graph. Everywhere else (body text, series navigation), standard markdown links are used for portability.

## Callouts

Callouts render as styled blockquotes in Obsidian and as regular blockquotes elsewhere. Use them to highlight key information in notes.

```markdown
> [!note]
> Basic informational callout.

> [!important] Key Deadline
> The first milestone is due on January 30th.

> [!warning]
> This constraint cannot be violated.

> [!tip]
> Practical advice or shortcut.

> [!example]
> Concrete illustration of a concept.

> [!question]
> Open question to revisit later.

> [!faq]- Collapsed by default
> Foldable callout (- collapsed, + expanded).
```

### Callout types

| Type | Use in brain notes |
|------|-------------------|
| `note` | General context, background info |
| `important` | Key decisions, deadlines, constraints |
| `warning` | Risks, things to avoid, blockers |
| `tip` | Practical advice, shortcuts |
| `example` | Concrete illustrations |
| `question` | Open questions, things to revisit |
| `to-do` | Action items |
| `success` | Wins, validated assumptions |
| `failure` | Failed experiments, lessons learned |
| `quote` | External quotes with attribution |
| `abstract` | Executive summaries, TLDRs |
| `bug` | Known issues, things to fix |

### Nesting callouts

```markdown
> [!question] Should we expand to enterprise?
> Analysis needed.
>
> > [!tip] Prior art
> > See the 2025 Q2 strategy review for market sizing.
```

## Embeds

Embed content from other notes inline. Uses standard `![[]]` syntax:

```markdown
![[Note Name]]                         Embed full note
![[Note Name#Heading]]                 Embed specific section
![[image.png]]                         Embed image
![[image.png|300]]                     Embed image with width
![[document.pdf#page=3]]               Embed PDF page
```

Useful for:
- Embedding strategy summaries into project READMEs
- Showing competitor overviews in content research
- Inlining visual assets from `resources/` folders

## Highlights

Mark important text with highlight syntax:

```markdown
This is ==highlighted text== that stands out in Obsidian.
```

Use for key findings in research notes, critical constraints in context docs, or important metrics in strategy files.

## Comments

Hide internal notes that shouldn't appear in reading view:

```markdown
This is visible %%but this is hidden%% text.

%%
Internal note: revisit this after Q2 review.
This entire block is hidden in reading view.
%%
```

Use for: internal reminders, draft notes within published content, temporary annotations.

## Properties (Frontmatter)

Atlas already uses YAML frontmatter extensively. These Obsidian-specific properties enhance vault navigation:

```yaml
---
tags:
  - project
  - active
aliases:
  - Alternative Name
  - Short Name
cssclasses:
  - custom-class
---
```

| Property | Purpose |
|----------|---------|
| `tags` | Searchable labels (Atlas already uses these) |
| `aliases` | Alternative names for the note; Obsidian suggests these in link autocomplete |
| `cssclasses` | Apply custom CSS styling to specific notes |

### Tag syntax

Tags support hierarchy via forward slashes:

```markdown
#project/acme-app             Nested tag
#status/active                Status hierarchy
#content/blog                 Content type hierarchy
```

Tags in frontmatter (array format) and inline (`#tag`) are both searchable.

## Obsidian CLI

Interact with Obsidian vaults through its command line when Obsidian is running. It resolves links, tags and properties the way the app does, which raw file access cannot. For choosing between it, grep and QMD when searching, see `reference/search-tools.md`.

### Prerequisites

- Obsidian must already be open on this machine, with the vault loaded. Check before every call, not once per session (`pgrep -x Obsidian` on macOS and Linux): the user may have quit it since your last call, and calling the CLI with the app closed opens the app, so never call it then
- Name the vault on every call, reads and writes alike: `obsidian vault="<name>" <command> ...`. `obsidian vaults verbose` lists each vault with its path (once per session is enough): use the one whose path is `{BRAIN_PATH}`. If none has that path, or two vaults share that name, don't use the CLI. The examples below leave `vault=` out to stay short
- The CLI must be switched on by the user: Settings → General → Advanced → Command line interface. While it is off, every command answers "Command line interface is not enabled"
- The command is `ATLAS_OBSIDIAN_CMD` from the Atlas config when set (for example the app binary itself, `/Applications/Obsidian.app/Contents/MacOS/Obsidian` on macOS), otherwise `obsidian` on the PATH. The examples below write `obsidian`: put the configured command in its place. Where other Atlas files write `{OBSIDIAN}` and `{VAULT}`, they mean this command and the name of that vault
- The CLI includes `eval` and developer commands that run code inside the app, so switching it on is the user's decision. Never do it for them
- Falls back to standard file operations (grep, read) if unavailable

### Key commands

```bash
# Read a note
obsidian read file="My Note"

# Search vault content: lists the notes that match, unranked. Words must all appear; OR, "quoted phrases", path: and tag: work
obsidian search query="search term" limit=10 format=json
obsidian search query='"disk encryption" path:resources' limit=20 format=json
obsidian search query="onboarding (checklist OR template)" limit=20 format=json

# Create a note
obsidian create name="New Note" content="# Hello" silent

# Append to a note
obsidian append file="My Note" content="New line"

# Daily notes
obsidian daily:read
obsidian daily:append content="- [ ] New task"

# Properties
obsidian property:set name="status" value="done" file="My Note"

# Tags, links and structure: what grep cannot answer exactly
obsidian tags sort=count counts
obsidian backlinks file="My Note"
obsidian backlinks path="areas/decisions/2026-04-02-budget.md" format=json
obsidian links path="areas/decisions/2026-04-02-budget.md"
obsidian unresolved
obsidian orphans
obsidian properties
```

- Search: words separated by spaces must all appear. `OR`, quoted phrases, `path:` and `tag:` work. Case and accents are ignored.
- Search results are not ranked: it lists the notes that match, like `grep -l`. For search it does the same job as grep, with Obsidian's operators.
- `path=` is exact (`folder/note.md` from the vault root); `file=` resolves a name the way a wikilink does.

### Vault targeting

```bash
# Target a specific vault (defaults to most recently focused)
obsidian vault="My Vault" search query="test"
```

Without `vault=`, the CLI answers for whichever vault was focused last. Always pass the name of the vault whose path is `{BRAIN_PATH}` (`obsidian vaults verbose`).

### CLI vs file operations

| Operation | Obsidian CLI | File Fallback |
|-----------|-------------|---------------|
| Search | `obsidian search query="X"` (same job as grep; for questions use QMD, see `reference/qmd.md`) | `grep -ri "X" {BRAIN_PATH}/ --include="*.md"` |
| Read | `obsidian read file="X"` | `cat {BRAIN_PATH}/path/to/X.md` |
| Append | `obsidian append file="X" content="Y"` | Append to file directly |
| Tags | `obsidian tags sort=count` | `grep -r "tags:.*" {BRAIN_PATH}/` |
| Backlinks | `obsidian backlinks file="X"` (exact) | `grep -r "X" {BRAIN_PATH}/ --include="*.md"` (also returns mentions that are not links) |
| Daily | `obsidian daily:read` | Find today's daily note file |

Use the CLI where it answers something files cannot (links, tags, properties) or where the user wants the change made through the app, and only when the prerequisites above hold. Otherwise use file operations, silently. For search, pick the tool by the request: `reference/search-tools.md`.

## Defuddle (Web content extraction)

Extract clean markdown from web pages, stripping navigation, ads, and clutter:

```bash
# Extract clean markdown from a URL
defuddle parse <url> --md

# Get JSON output with metadata
defuddle parse <url> --json

# Save to file
defuddle parse <url> --md -o output.md

# Extract specific metadata
defuddle parse <url> -p title,description,domain
```

Preferred over WebFetch for standard web pages (articles, docs, blog posts). Falls back to WebFetch for SPAs, auth-gated content, or pages defuddle can't parse.

## References

- [Obsidian Flavored Markdown](https://help.obsidian.md/obsidian-flavored-markdown)
- [Callouts](https://help.obsidian.md/callouts)
- [Embed files](https://help.obsidian.md/embeds)
- [Properties](https://help.obsidian.md/properties)
- [Obsidian CLI](https://help.obsidian.md/cli)
