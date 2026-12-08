# Obsidian features reference

Obsidian-specific features for brain notes. Every note stays standard Markdown: these only improve how it reads in Obsidian.

## Link format

Atlas uses **standard relative Markdown links** (`[Display Text](../relative/path/to/file.md)`) everywhere, body text and series navigation included, for portability. Wikilinks appear in one place only: the frontmatter `related` property (`- "[[path/to/file.md]]"`), because Obsidian's graph draws edges only from wikilinks (`reference/cross-referencing.md`).

## Callouts

Styled blockquotes in Obsidian, regular blockquotes elsewhere. Use them to highlight key information.

```markdown
> [!important] Key Deadline
> The first milestone is due on January 30th.

> [!faq]- Collapsed by default
> Foldable callout (- collapsed, + expanded).

> [!question] Should we expand to enterprise?
> > [!tip] Prior art
> > Callouts nest.
```

| Type | Use in brain notes |
|------|-------------------|
| `note` | General context, background info |
| `important` | Key decisions, deadlines, constraints |
| `warning` | Risks, things to avoid, blockers |
| `tip` | Practical advice, shortcuts |
| `example` | Concrete illustrations |
| `question` | Open questions, things to revisit |
| `todo` | Action items |
| `success` | Wins, validated assumptions |
| `failure` | Failed experiments, lessons learned |
| `quote` | External quotes with attribution |
| `abstract` | Executive summaries, TLDRs |
| `bug` | Known issues, things to fix |

## Embeds, highlights and comments

```markdown
![[Note Name]]                         Embed full note
![[Note Name#Heading]]                 Embed specific section
![[image.png|300]]                     Embed image (the `|300` width is optional)
![[document.pdf#page=3]]               Embed PDF page
This is ==highlighted text==           Key findings, critical constraints, important metrics
Visible %%but this is hidden%% text    Hidden in reading view; `%%` on lines of their own hide a block
```

Embeds suit strategy summaries in a project README, competitor overviews in content research, and visual assets from a `resources/` folder. Comments suit internal reminders and temporary annotations.

## Properties

Atlas already uses YAML frontmatter. Obsidian adds two list properties: `aliases` (alternative names for the note, suggested in link autocomplete) and `cssclasses` (custom CSS for one note). Tags in frontmatter (a list) and inline (`#tag`) are both searchable, and a `/` nests them (`#project/acme-app`): the conventions are in `reference/cross-referencing.md`.

## Obsidian CLI

Works on a vault through Obsidian's command line while the app is running. It resolves links, tags and properties the way the app does, which raw file access cannot. For choosing between it, grep and QMD when searching, see `reference/search-tools.md`.

### Prerequisites

- Obsidian must already be open on this machine, with the vault loaded. Check before every call, not once per session (`pgrep -x Obsidian` on macOS and Linux): the user may have quit it since your last call, and calling the CLI with the app closed opens the app, so never call it then
- Name the vault on every call, reads and writes alike: `obsidian vault="<name>" <command> ...`. Without `vault=`, the CLI answers for whichever vault was focused last. `obsidian vaults verbose` lists each vault with its path (once per session is enough): use the one whose path is `{BRAIN_PATH}`. If none has that path, or two vaults share that name, don't use the CLI. The examples below leave `vault=` out to stay short
- The CLI must be switched on by the user: Settings → General → Advanced → Command line interface. While it is off, every command answers "Command line interface is not enabled"
- The command is `ATLAS_OBSIDIAN_CMD` from the Atlas config when set (for example the app binary itself, `/Applications/Obsidian.app/Contents/MacOS/Obsidian` on macOS), otherwise `obsidian` on the PATH. The examples below write `obsidian`: put the configured command in its place. Where other Atlas files write `{OBSIDIAN}` and `{VAULT}`, they mean this command and the name of that vault
- The CLI includes `eval` and developer commands that run code inside the app, so switching it on is the user's decision. Never do it for them
- Use the CLI where it answers something files cannot (links, tags, properties) or where the user wants the change made through the app, and only when these prerequisites hold. Otherwise use file operations (grep, read, append, and for a daily note today's file), silently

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
- Search results are not ranked: it lists the notes that match, like `grep -l`. For search it does the same job as grep, with Obsidian's operators. For questions use QMD (`reference/qmd.md`).
- `path=` is exact (`folder/note.md` from the vault root); `file=` resolves a name the way a wikilink does.
- Backlinks are exact. Grepping for a note's name also returns mentions that are not links.

## Defuddle (web content extraction)

Extracts clean Markdown from a web page, without navigation, ads and clutter:

```bash
defuddle parse <url> --md                         # clean Markdown
defuddle parse <url> --json                       # JSON with metadata
defuddle parse <url> --md -o output.md            # save to a file
defuddle parse <url> -p title,description,domain  # specific metadata
```

Prefer it over WebFetch for standard web pages (articles, docs, blog posts). Fall back to WebFetch for SPAs, auth-gated content, or pages defuddle can't parse.

Docs: [Obsidian Flavored Markdown](https://help.obsidian.md/obsidian-flavored-markdown), [callouts](https://help.obsidian.md/callouts), [embeds](https://help.obsidian.md/embeds), [properties](https://help.obsidian.md/properties), [CLI](https://help.obsidian.md/cli).
