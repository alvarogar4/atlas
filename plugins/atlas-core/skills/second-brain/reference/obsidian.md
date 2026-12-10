# Obsidian reference

The Obsidian syntax Atlas writes into notes, and how to use the Obsidian CLI. Notes stay plain Markdown; these features only render better in Obsidian. Full syntax: [Obsidian Flavored Markdown](https://help.obsidian.md/obsidian-flavored-markdown); the CLI: [Obsidian CLI](https://help.obsidian.md/cli).

## Links

In the body, Atlas writes standard relative Markdown links (`[Text](../path/to/file.md)`), for portability. Wikilinks appear in one place only: the frontmatter `related` property (`- "[[path/to/file.md]]"`), because Obsidian's graph draws edges only from wikilinks (`reference/cross-referencing.md`).

## Note syntax

- **Callouts**: `> [!type] Optional title`, then `>` lines. Types: `note`, `important`, `warning`, `tip`, `example`, `question`, `todo`, `success`, `failure`, `quote`, `abstract`, `bug`. `[!faq]-` folds one (`+` opens it). Nest one inside another with `> >`:

  ```markdown
  > [!question] Should we expand to enterprise?
  > Analysis needed.
  >
  > > [!tip] Prior art
  > > See the market sizing in the strategy review.
  ```

- **Embeds**: `![[Note]]`, `![[Note#Heading]]`, `![[image.png|300]]`, `![[doc.pdf#page=3]]`.
- **Highlights**: `==text==`. **Comments**: `%%hidden%%`, inline or as a block, hidden in reading view.
- **Properties**: besides `tags`, `aliases` (other names, offered in link autocomplete) and `cssclasses`. Tag conventions: `reference/cross-referencing.md`.

## Obsidian CLI

The CLI resolves links, tags and properties the way the app does, which file access cannot. When to use it rather than grep or QMD: `reference/search-tools.md`.

### Check

- Obsidian is already open with the vault loaded. Check before every call, not once per session (`pgrep -x Obsidian`): calling the CLI with the app closed opens it, so never call it then.
- The command is `ATLAS_OBSIDIAN_CMD` when the config sets it (on macOS the app binary itself answers, `/Applications/Obsidian.app/Contents/MacOS/Obsidian`), otherwise `obsidian` on the PATH. Other Atlas files write it `{OBSIDIAN}`, and the vault name `{VAULT}`.
- Name the vault on every call, reads and writes alike: `obsidian vault="<name>" <command>`. Without it the CLI answers for whichever vault was focused last. `obsidian vaults verbose` (once per session) lists each vault with its path: use the one whose path is `{BRAIN_PATH}`. If none has it, or two vaults share that name, don't use the CLI.
- The user switches the CLI on (Settings → General → Advanced → Command line interface); while it is off, every command answers "Command line interface is not enabled". It includes commands that run code inside the app, so switching it on is the user's decision: never do it for them, and never start Obsidian.
- Any check fails: use file operations (grep, read), silently.

### Commands

The examples leave `vault=` out to stay short.

```bash
obsidian read file="My Note"
obsidian search query='"disk encryption" path:resources' limit=20 format=json
obsidian create name="New Note" content="# Hello" silent
obsidian append file="My Note" content="New line"
obsidian daily:read
obsidian daily:append content="- [ ] New task"
obsidian property:set name="status" value="done" file="My Note"

# What grep cannot answer exactly
obsidian tags sort=count counts
obsidian backlinks path="areas/decisions/2026-04-02-budget.md" format=json
obsidian links path="areas/decisions/2026-04-02-budget.md"
obsidian unresolved
obsidian orphans
obsidian properties
```

- Search: all words must appear; `OR`, quoted phrases, `path:` and `tag:` work; case and accents are ignored. Results are not ranked, like `grep -l`.
- `path=` is exact (`folder/note.md` from the vault root); `file=` resolves a name the way a wikilink does.
- Use the CLI where it answers what files cannot (backlinks, tags, properties) or where the user wants the change made through the app. Grepping for a name returns mentions that are not links too.

## Defuddle

`defuddle parse <url> --md` extracts clean Markdown from a web page (`--json` adds metadata, `-o file.md` saves it). Prefer it over WebFetch for articles, docs and blog posts; use WebFetch for single-page apps, pages behind a login, or what defuddle can't parse.
