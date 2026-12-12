# What is read and what loads

What the inventory (`tools/inventory.ts`) reads and how much of each file loads. Where the agent's documentation disagrees, trust it and tell the user.

## The default scope

The inventory reads these and nothing else.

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
| The other `.md` files in that memory folder | memory | Only when the agent opens one because the index makes it look relevant |

`~/.claude` is the folder `CLAUDE_CONFIG_DIR` names, when it is set. "The repository" is the git working tree of the current folder, or the current folder outside one. Links to `.md` files and to folders are followed; a file reached by several paths is listed once, with its real file.

## Limits

- **`MEMORY.md`**: an entry loads `yes` (all its lines), `partly` (it crosses either limit) or `no` (it starts past it).
- **Instruction files**: under 200 lines advised; Claude Code and the inventory skip a file over 4 MiB.
- **Subagents** do not get the main conversation's memory (a fork does), so a rule a subagent needs does not belong there.

## The current project's memory

Claude Code keeps one memory folder per repository (worktrees and subfolders share it), named from its path. When none matches, the inventory lists the names it tried and the projects with memory: the user picks one for `--project NAME`.

## Not in the default scope

Add these by path when the user wants them. An organization's managed instruction file is never reviewed: the user cannot change it.

| What | Where | Option |
| --- | --- | --- |
| Memory moved with the `autoMemoryDirectory` setting | The folder the setting names | `--memory DIR` |
| A subagent's own memory | `~/.claude/agent-memory/<name>/`, or `.claude/agent-memory/<name>/` and `.claude/agent-memory-local/<name>/` in a repository | `--memory DIR` |
| Another agent's memory store | Ask the user | `--memory DIR` |
| Instruction files above the repository or in its subfolders, or one an instruction file imports with `@path` | Next to the code they cover, or the path after the `@` | `--file PATH` |
| A rules folder of the user's own, such as a brain's `.rules/` | The folder | `--file DIR` |
| Another repository | Its folder | `--repo DIR` |

## Never read

Session transcripts (the inventory enters nothing of a project but `memory/`), settings files and `.env` files (`refused` when named, and never copied or compared by `backup.ts`), and any file an entry only mentions: the inventory checks that it exists and opens nothing.

## Ids

An id such as `m-3f2a9c` (`m` memory, `i` instructions, `r` rules) holds across runs until the entry or its heading is edited; a repeated one is numbered (`m-3f2a9c-2`) and moves up when the copy before it goes. Entries split on headings and top-level list items; a credential shows as `[redacted]`.
