# What is read and what loads

Where agents keep memory and instruction files, how much of each a session starts with, and what the inventory (`tools/inventory.py`) reads and never reads.

The Claude Code facts here were checked against its documentation (`code.claude.com/docs/en/memory`, plus the pages on subagents and environment variables) on 2026-12-05, with Claude Code 2.1.337. The Antigravity paths come from its documentation alone (`antigravity.google/docs/rules`, checked 2026-12-05), not from a session. Layouts change: when a path or a limit below no longer matches the documentation, trust the documentation and tell the user.

## The default scope

The inventory reads these and nothing else. A path with no file is skipped without a word.

| Path | Kind | When it loads |
| --- | --- | --- |
| `~/.claude/CLAUDE.md` | instructions | Every Claude Code session |
| `~/.claude/rules/**/*.md` | rules | Every Claude Code session. With a `paths` field in its frontmatter, only when a matching file is read |
| `~/.codex/AGENTS.md`, `~/.grok/AGENTS.md`, `~/.gemini/GEMINI.md` | instructions | The global instruction file of that agent, listed when it exists |
| `~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md`, `~/.gemini/config/AGENTS.md` | instructions | Every Antigravity session |
| `~/.gemini/config/rules/*.md` | rules | Antigravity sessions, as the rule's `trigger` frontmatter says. Only the files at the top of the folder: Antigravity reads no subfolder. The `trigger` value is shown with the file |
| `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` at the repository's root | instructions | Every Claude Code session in that repository |
| `AGENTS.md` at the repository's root | instructions | Other agents. Claude Code reads it only when it finds no `CLAUDE.md` |
| `.claude/rules/**/*.md` in the repository | rules | As the global rules, in that repository |
| `GEMINI.md`, `.agents/AGENTS.md`, `.agents/GEMINI.md` at the repository's root | instructions | Every Antigravity session in that repository |
| `.agents/rules/*.md` and `.agent/rules/*.md` (its old name) in the repository | rules | As Antigravity's global rules, in that repository, top level only |
| `~/.claude/projects/<project>/memory/MEMORY.md` | memory index | The first 200 lines or 25KB, whichever comes first, in every session of that project |
| The other `.md` files in that memory folder | memory | Never by themselves: the agent opens one when the index makes it look relevant |

- `~/.claude` is the folder `CLAUDE_CONFIG_DIR` names, when that variable is set.
- "The repository" is the git working tree that holds the current folder, or the current folder when it is in no repository.
- A file reached through a link is listed once, under the first path found, with its real file and the other paths that reach it. `~/.codex/AGENTS.md` as a link to `~/.claude/CLAUDE.md` is one file, not two.
- A link is followed only to a `.md` file. A link found while listing a folder (a rules file, a memory file) is followed only when its real file sits in a folder of the scope: the Claude folder, the three other agents' folders (`~/.gemini` holds Antigravity's), the repository, and every folder or file the user names. In no repository, the current folder's `.claude` folder stands in for the repository.
- A rules folder or a memory folder that is itself a link to a place outside the scope is not listed, and a link to a folder inside a listed folder is never followed.
- Each link that was not followed is reported as `skipped-link`, with where it leads and the option that adds it. Claude Code loads rules through links, so what is behind a skipped link still reaches a session: tell the user.

## Limits

- **`MEMORY.md`**: the documentation says the first 200 lines or 25KB load and the rest is dropped. The inventory counts whole lines and reads 25KB as 25,000 bytes, the stricter reading, so it never calls a line loaded that is not. The documentation does not say where inside a line the byte limit cuts, so the line it falls in counts as loading in part at most. An entry is marked `yes` when all its lines load, `partly` when it crosses either limit, and `no` when it starts past it.
- **Instruction files**: the documentation advises under 200 lines per file, and says longer files are followed less well. A file over 4 MiB is skipped by Claude Code, and the inventory does not read one either.
- **Subagents** do not get the main conversation's memory (a fork of the conversation does). A rule that a subagent needs does not belong in memory.
- **Backups**: `backup.py save --expect absent` records that it is about to create a file, then creates it. When it is killed in between and another program creates an empty file at that path before the next save of it, that save takes the empty file as its own: it records it as new, and `undo` then prints an `rm` for it. Read the `undo` commands before you run them.

## The current project's memory

Claude Code keeps one memory folder per repository, shared by all its worktrees and subfolders, under a folder name it makes from the repository's path. The documentation does not state how the name is made. The inventory tries the names that the path would give with every character that is not a letter or a digit turned into a dash, for the main checkout, the working tree and the current folder, and uses the first that exists. When none exists it says which names it tried and lists the projects that have memory, by name only. Then the user picks one, and `--project NAME` reads it.

## Not in the default scope

Add these by path when the user wants them reviewed.

| What | Where | Option |
| --- | --- | --- |
| Memory that was moved with the `autoMemoryDirectory` setting | The folder the setting names | `--memory DIR` |
| A subagent's own memory | `~/.claude/agent-memory/<name>/`, or `.claude/agent-memory/<name>/` and `.claude/agent-memory-local/<name>/` in a repository | `--memory DIR` |
| Another agent's memory store | Wherever that agent keeps it: ask the user | `--memory DIR` |
| Instruction files in folders above the repository or in its subfolders | Next to the code they cover | `--file PATH` |
| A file that an instruction file pulls in with an `@path` import | The path after the `@` | `--file PATH` |
| A rules folder of the user's own, such as a brain's `.rules/` | The folder | `--file DIR` |
| Another repository | Its folder | `--repo DIR` |

An organization's managed instruction file is not reviewed: the user cannot change it.

## Never read

- Session transcripts. They sit in each project's folder, next to its `memory/` folder. The inventory lists project names only and enters nothing but `memory/`.
- Settings files and `.env` files. A memory folder moved by a setting is found by asking the user.
- Neither is read when `--file` names one, or when a link named like a rule leads to one: the first is reported as `refused`, the second as `skipped-link`.
- `tools/backup.py` neither copies nor compares one either, named by its own path or reached through a link.
- Any file that an entry merely mentions. For a path under the home folder or next to the file, the inventory looks up whether it exists, and opens nothing.

## What the inventory prints

For each file: its kind, lines, bytes, when it was last changed (UTC), how it loads, whether it is a link and, in the JSON, a `sha256` of its content. For each entry: an id, its first and last line, the section it sits under, and its first line as a quote, with the home folder written `~`. A line that holds what looks like a secret is never quoted: its quote is `[secret removed]`, and the entry is marked `secret`. Entries are split on headings and top-level list items, and a run of text between them is one entry.

An id is a letter for the kind of file (`m` memory, `i` instructions, `r` rules) and six hex digits made from the file, the headings the entry sits under and the entry's own text: `m-3f2a9c`. The same text in the same place gives the same id on every run, and editing an entry or its heading changes its id. The same line under two headings gets two ids. A second entry that would get the same id is numbered, `m-3f2a9c-2`: that happens to the same line twice under one heading and, rarely, to two different entries whose six digits collide. When the first of such a pair goes, the second loses its number and takes over the id, with the same quote and the same section. For that reason every entry of such a group is marked `repeats`, and an approval for one of them does not survive a change to its file: the workflow asks again. An approval is also checked against the file's `sha256`, and the inventory is run with the same options every time: numbers are given in the order the files are read.

An entry names at most 20 others as the same (`same`) and 20 as nearly the same (`similar`). Further copies are counted in `same_more`.

A value shaped like a secret is replaced in every field the inventory prints, paths included: a private key block, a token of a known service, credentials inside a URL, what follows `Bearer`, the value of an assignment whose name holds `password`, `passphrase`, `secret`, `token`, `pass`, `pwd`, `authorization`, `contraseña` or a key word such as `api_key` (`DB_PASSWORD=...`, `password: ...`), and a password given as a flag (`--password VALUE`, mysql's `-pVALUE`, `sshpass -p VALUE`). The whole value goes, whatever it looks like, so a line that only says where a secret is kept is flagged too. A section (the headings an entry sits under) or a frontmatter value that holds one is withheld whole, as `[secret removed]`: a mask can miss the words after a value. The inventory reports the file and the line. The check knows these shapes only, and a password in a plain sentence is not one of them: read for secrets yourself as well.

| Finding | Meaning |
| --- | --- |
| `past-load` | `MEMORY.md` has lines past the part that loads, or a line that crosses the byte limit |
| `long` | An instruction or rules file over 200 lines |
| `too-large` | A file over 4 MiB, not read |
| `secret` | A line, or a file's own path, holds what looks like a secret |
| `dead-path` | An entry names a path that does not exist (only a path written as a Markdown link or in backticks is checked; a path in plain text is not) |
| `not-indexed` | A memory file that `MEMORY.md` does not link |
| `not-reachable` | A memory file that `MEMORY.md` links only from lines that do not load whole: a session starts with no sure pointer to it |
| `no-index` | A memory folder without a `MEMORY.md` |
| `duplicate` | The same words in the same order in two or more entries, whatever the case, the list marker or the punctuation |
| `similar` | Two entries in different files that share most of their words. A hint to read both, not a verdict |
| `dangling-link`, `not-a-file`, `unreadable` | A path that could not be read as a file, and why |
| `skipped-link` | A link that was not followed, where it leads, and the option that adds it |
| `refused` | A transcript, a settings file or a `.env` file named with `--file`: never read |
| `stopped` | A folder with more files or entries than the inventory handles in one run |
