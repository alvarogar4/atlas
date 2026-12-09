# What is read and what loads

When a path or a limit here no longer matches the agent's documentation, trust the documentation and tell the user.

## The default scope

The inventory (`tools/inventory.ts`) reads these and nothing else, skips a path with no file, and prints for each file how it loads.

| Where | Instruction files | Rules files |
| --- | --- | --- |
| Claude Code, global | `~/.claude/CLAUDE.md` | `~/.claude/rules/**/*.md` |
| Codex, Grok, Gemini, global | `~/.codex/AGENTS.md`, `~/.grok/AGENTS.md`, `~/.gemini/GEMINI.md` | |
| Antigravity, global | `~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md`, `~/.gemini/config/AGENTS.md` | `~/.gemini/config/rules/*.md` |
| Claude Code, the repository's root | `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` | `.claude/rules/**/*.md` |
| Other agents, the repository's root | `AGENTS.md`. Claude Code reads it only when it finds no `CLAUDE.md` | |
| Antigravity, the repository's root | `GEMINI.md`, `.agents/AGENTS.md`, `.agents/GEMINI.md` | `.agents/rules/*.md`, `.agent/rules/*.md` |

- **Instruction files** load in every session of their agent, a repository's in that repository.
- **Rules files**: Claude Code's load the same way, or with a `paths` field in the frontmatter only when a matching file is read. Antigravity's load as the rule's `trigger` frontmatter says (shown with the file), top level of the folder only.
- **Memory**: `~/.claude/projects/<project>/memory/MEMORY.md` is the index. Its first 200 lines or 25KB, whichever comes first, load in every session of that project. The other `.md` files in that folder never load by themselves: the agent opens one when the index makes it look relevant.
- The inventory counts whole lines of the index and reads 25KB as 25,000 bytes, so it never calls a line loaded that is not. An entry's `loaded` is `yes` when all its lines load, `partly` when it crosses either limit, and `no` when it starts past it.
- Claude Code keeps one memory folder per repository, shared by its worktrees and subfolders, named from the repository's path. When the inventory finds none that matches, it lists the names it tried and the projects that have memory: the user picks one, and `--project NAME` reads it.
- **Subagents** do not get the main conversation's memory (a fork does): a rule a subagent needs does not belong in memory.
- `~/.claude` is the folder `CLAUDE_CONFIG_DIR` names, when it is set. "The repository" is the git working tree of the current folder, or the current folder outside one.
- A file reached through links is listed once, under the first path found, with its real file and the other paths that reach it. Links to `.md` files and to folders are followed. A link to any other file is followed only when the user names it, and is reported as `skipped-link` otherwise.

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

Session transcripts (the inventory lists project names and enters nothing but `memory/`), settings files and `.env` files (`refused` when named, and never copied or compared by `backup.ts`), and any file an entry only mentions: for a path under the home folder or next to the file, the inventory checks that it exists and opens nothing.

## What the inventory prints

Per file, its size, last change (UTC) and how it loads, and in the JSON its `sha256`; per entry, an id, its lines, its section and its first line as a quote. Entries split on headings and top-level list items, and the text between them is one entry. A credential is replaced by `[redacted]` in every field, with the rules of `../setup/tools/redact-rules.txt` that `../setup/tools/redact.ts` applies, and reported by file and line (`secret`). Each finding comes with its code and what it means; what to say about it is in `verdicts.md`.

An id is a letter for the kind (`m` memory, `i` instructions, `r` rules) and six hex digits from the file, the headings above the entry and its text: `m-3f2a9c`. It stays the same across runs until the entry or its heading is edited. A second entry with the same id is numbered, `m-3f2a9c-2`, and every entry of such a group is marked `repeats`. An entry names at most 20 others as `same` and 20 as `similar`, and counts the rest in `same_more`.
