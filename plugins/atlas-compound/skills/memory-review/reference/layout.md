# What is read and what loads

What the inventory (`tools/inventory.ts`) reads and how much of each file a session starts with. When a path or a limit here no longer matches the agent's documentation, trust the documentation and tell the user.

## The default scope

The inventory reads these and nothing else. A path with no file is skipped.

| Path | Kind | When it loads |
| --- | --- | --- |
| `~/.claude/CLAUDE.md` | instructions | Every Claude Code session |
| `~/.claude/rules/**/*.md` | rules | Every Claude Code session. With a `paths` field in its frontmatter, only when a matching file is read |
| `~/.codex/AGENTS.md`, `~/.grok/AGENTS.md`, `~/.gemini/GEMINI.md` | instructions | That agent's global instruction file |
| `~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md`, `~/.gemini/config/AGENTS.md` | instructions | Every Antigravity session |
| `~/.gemini/config/rules/*.md` | rules | Antigravity sessions, as the rule's `trigger` frontmatter says. Top level only |
| `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` at the repository's root | instructions | Every Claude Code session in that repository |
| `AGENTS.md` at the repository's root | instructions | Other agents. Claude Code reads it only when it finds no `CLAUDE.md` |
| `.claude/rules/**/*.md` in the repository | rules | As the global rules, in that repository |
| `GEMINI.md`, `.agents/AGENTS.md`, `.agents/GEMINI.md` at the repository's root | instructions | Every Antigravity session in that repository |
| `.agents/rules/*.md` and `.agent/rules/*.md` in the repository | rules | As Antigravity's global rules, in that repository, top level only |
| `~/.claude/projects/<project>/memory/MEMORY.md` | memory index | The first 200 lines or 25KB, whichever comes first, in every session of that project |
| The other `.md` files in that memory folder | memory | Never by themselves: the agent opens one when the index makes it look relevant |

`~/.claude` is the folder `CLAUDE_CONFIG_DIR` names, when it is set. "The repository" is the git working tree of the current folder, or the current folder outside one. Links to `.md` files and to folders are followed; a file reached by several paths is listed once, with its real file.

## Limits

- **`MEMORY.md`**: an entry is `yes` when all its lines load, `partly` when it crosses either limit, and `no` when it starts past it. The inventory counts whole lines and 25KB as 25,000 bytes, so it never calls a line loaded that is not.
- **Instruction files**: the documentation advises under 200 lines per file. Claude Code skips a file over 4 MiB, and so does the inventory.
- **Subagents** do not get the main conversation's memory (a fork does): a rule a subagent needs does not belong in memory.

## The current project's memory

Claude Code keeps one memory folder per repository, shared by its worktrees and subfolders, named from the repository's path. When the inventory finds none that matches, it lists the names it tried and the projects that have memory: the user picks one, and `--project NAME` reads it.

## Not in the default scope

Add these by path when the user wants them reviewed. An organization's managed instruction file is never reviewed: the user cannot change it.

| What | Where | Option |
| --- | --- | --- |
| Memory moved with the `autoMemoryDirectory` setting | The folder the setting names | `--memory DIR` |
| A subagent's own memory | `~/.claude/agent-memory/<name>/`, or `.claude/agent-memory/<name>/` and `.claude/agent-memory-local/<name>/` in a repository | `--memory DIR` |
| Another agent's memory store | Ask the user | `--memory DIR` |
| Instruction files above the repository or in its subfolders, or one an instruction file imports with `@path` | Next to the code they cover, or the path after the `@` | `--file PATH` |
| A rules folder of the user's own, such as a brain's `.rules/` | The folder | `--file DIR` |
| Another repository | Its folder | `--repo DIR` |

## Never read

Session transcripts (the inventory lists project names and enters nothing but `memory/`), settings files and `.env` files (`refused` when named, and never copied or compared by `backup.ts`), and any file an entry only mentions: the inventory checks that it exists and opens nothing.

## Ids

An id is a letter for the kind (`m` memory, `i` instructions, `r` rules) and six hex digits from the file, the headings above the entry and its text: `m-3f2a9c`. It stays the same across runs until the entry or its heading is edited. A second entry with the same id is numbered, `m-3f2a9c-2`, and moves up when the copy before it goes. Entries split on headings and top-level list items, and a credential shows as `[redacted]` in every field.
