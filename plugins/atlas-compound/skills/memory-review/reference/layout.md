# What is read and what loads

What the inventory (`tools/inventory.py`) reads, how much of each file a session starts with, and what it prints. When a path or a limit here no longer matches the agent's documentation, trust the documentation and tell the user.

## The default scope

The inventory reads these and nothing else. A path with no file is skipped.

| Path | Kind | When it loads |
| --- | --- | --- |
| `~/.claude/CLAUDE.md` | instructions | Every Claude Code session |
| `~/.claude/rules/**/*.md` | rules | Every Claude Code session. With a `paths` field in its frontmatter, only when a matching file is read |
| `~/.codex/AGENTS.md`, `~/.grok/AGENTS.md`, `~/.gemini/GEMINI.md` | instructions | That agent's global instruction file |
| `~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md`, `~/.gemini/config/AGENTS.md` | instructions | Every Antigravity session |
| `~/.gemini/config/rules/*.md` | rules | Antigravity sessions, as the rule's `trigger` frontmatter says (shown with the file). Top level only |
| `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` at the repository's root | instructions | Every Claude Code session in that repository |
| `AGENTS.md` at the repository's root | instructions | Other agents. Claude Code reads it only when it finds no `CLAUDE.md` |
| `.claude/rules/**/*.md` in the repository | rules | As the global rules, in that repository |
| `GEMINI.md`, `.agents/AGENTS.md`, `.agents/GEMINI.md` at the repository's root | instructions | Every Antigravity session in that repository |
| `.agents/rules/*.md` and `.agent/rules/*.md` in the repository | rules | As Antigravity's global rules, in that repository, top level only |
| `~/.claude/projects/<project>/memory/MEMORY.md` | memory index | The first 200 lines or 25KB, whichever comes first, in every session of that project |
| The other `.md` files in that memory folder | memory | Never by themselves: the agent opens one when the index makes it look relevant |

- `~/.claude` is the folder `CLAUDE_CONFIG_DIR` names, when it is set. "The repository" is the git working tree of the current folder, or the current folder outside one.
- A file reached through links is listed once, under the first path found, with its real file and the other paths that reach it. Links to `.md` files and to folders are followed. A link to any other file is followed only when the user names it, and is reported as `skipped-link` otherwise.

## Limits

- **`MEMORY.md`**: the inventory counts whole lines and reads 25KB as 25,000 bytes, so it never calls a line loaded that is not. An entry is `yes` when all its lines load, `partly` when it crosses either limit, and `no` when it starts past it.
- **Instruction files**: the documentation advises under 200 lines per file. Claude Code skips a file over 4 MiB, and so does the inventory.
- **Subagents** do not get the main conversation's memory (a fork does): a rule a subagent needs does not belong in memory.

## The current project's memory

Claude Code keeps one memory folder per repository, shared by its worktrees and subfolders, named from the repository's path. The inventory tries the path with every character that is not a letter or a digit turned into a dash, for the main checkout, the working tree and the current folder, and uses the first that exists. When none does, it lists the names it tried and the projects that have memory: the user picks one, and `--project NAME` reads it.

## Not in the default scope

Add these by path when the user wants them reviewed. An organization's managed instruction file is never reviewed: the user cannot change it.

| What | Where | Option |
| --- | --- | --- |
| Memory moved with the `autoMemoryDirectory` setting | The folder the setting names | `--memory DIR` |
| A subagent's own memory | `~/.claude/agent-memory/<name>/`, or `.claude/agent-memory/<name>/` and `.claude/agent-memory-local/<name>/` in a repository | `--memory DIR` |
| Another agent's memory store | Ask the user | `--memory DIR` |
| Instruction files above the repository or in its subfolders | Next to the code they cover | `--file PATH` |
| A file an instruction file imports with `@path` | The path after the `@` | `--file PATH` |
| A rules folder of the user's own, such as a brain's `.rules/` | The folder | `--file DIR` |
| Another repository | Its folder | `--repo DIR` |

## Never read

Session transcripts (the inventory lists project names and enters nothing but `memory/`), settings files and `.env` files (`refused` when named, and never copied or compared by `backup.py`), and any file an entry only mentions: for a path under the home folder or next to the file, the inventory checks that it exists and opens nothing.

## What the inventory prints

Per file: its kind, lines, bytes, last change (UTC), how it loads, whether it is a link, and in the JSON its `sha256`. Per entry: an id, its first and last line, its section and its first line as a quote. Entries split on headings and top-level list items, and the text between them is one entry. A credential is replaced by `[redacted]` in every field, with the rules of `../setup/tools/redact-rules.txt` that `../setup/tools/redact.py` applies, and reported by file and line (`secret`). The finding codes are in `verdicts.md`.

An id is a letter for the kind (`m` memory, `i` instructions, `r` rules) and six hex digits made from the file, the headings above the entry and its text: `m-3f2a9c`. The same text in the same place keeps its id on every run, and an edit to the entry or its heading changes it. A second entry with the same id is numbered, `m-3f2a9c-2`, and every entry of such a group is marked `repeats`. Numbers follow the order the files are read in, so every run uses the same options. An entry names at most 20 others as `same` and 20 as `similar`. Further copies are counted in `same_more`.
