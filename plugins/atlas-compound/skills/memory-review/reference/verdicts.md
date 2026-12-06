# Verdicts, placement and findings

## Verdicts

One per item, with the reason and the evidence in a line or two.

| Verdict | When | The proposal shows |
| --- | --- | --- |
| **Keep** | True, still needed, in the right place | The reason |
| **Fix** | Right place, stale content: a path that is gone, a tool renamed, a date passed | The new text, in full |
| **Promote** | True and needed, in the wrong layer | Where it goes and why (the placement table), and its text there |
| **Merge** | The same thing said twice, in one file or across projects | Which copy stays, and its text if the copies add to each other |
| **Delete** | Wrong, obsolete, already covered by a rule, a skill or a tool's default, or contradicted by a newer item | What makes it wrong or covers it |
| **Ask** | Only the user can tell | One question, with your default |

- Decide on evidence and name it. "The path does not exist" is evidence, "this looks old" is not.
- No evidence either way: Keep or Ask. Delete needs a reason you can show.
- True but badly placed is a Promote, never a Delete. A promotion is a move: written in the new place and removed from the old one in the same approved change.
- A contradiction is two items. The newer or narrower one usually wins, and the user confirms.

## Where an item belongs

The narrowest layer that still reaches every session that needs it.

| The item is | It belongs in |
| --- | --- |
| How every agent should work, in every project | The global instruction file. It loads in every session, so it stays short |
| A personal rule or setup fact that only some tasks need | A rules file, one topic per file, read on demand: the brain's `.rules/` folder when there is a brain, otherwise the user's global rules folder. The global instruction file gets one row that says when to read it |
| A procedure with steps, done again and again | A skill of the user's own, or the plugin's skill it belongs to, changed through `/atlas-compound:feedback` |
| A fact about the user, a project, a person or a decision | The brain, when there is one |
| True in one repository only | That repository's instruction file |
| A fresh correction that has not settled | Memory, where it is, until it is confirmed again or shows up in a second project |

In Claude Code, a file in `~/.claude/rules/` without a `paths` field loads in every session, like the global file. For a rule read on demand, use a folder nothing loads by itself, or a `paths` field.

## Findings about the files

Flag these before the first batch. The codes are what the inventory prints.

| Codes | Finding | What to say |
| --- | --- | --- |
| `long` | An instruction or rules file over 200 lines | Its size, what loads in every session, and which sections could move to rules read on demand or to a skill |
| `past-load` | `MEMORY.md` has lines past the part that loads, or one that crosses the byte limit | Which entries load in part or never, and that the index needs one line per memory, the detail in the memory's own file |
| `secret` | A line holds what looks like a secret | The file and the line, that the value has to be rotated, and that the item should name where the secret lives. Never the value |
| `dead-path` (a path in a Markdown link or in backticks that does not exist), `not-indexed` (a memory file `MEMORY.md` does not link), `not-reachable` (linked only from index lines that do not load whole), `no-index` (a memory folder without `MEMORY.md`), `dangling-link` | Pointers that lead nowhere | What points where, and whether the target moved, is gone, or is linked only from lines that do not load |
| `duplicate` (the same words in the same order, whatever the case, list marker or punctuation), `similar` (entries in different files that share most of their words: a hint to read both) | The same thing in several places | The ids, and which copy stays |
| `unreadable`, `not-a-file`, `too-large` (over 4 MiB), `refused` (a transcript, settings or `.env` file named with `--file`), `skipped-link` (a link to a file that is not `.md`), `stopped` (more files or entries than one run handles) | Files not read | Which file, and that it was left out of the review. For a skipped link, where it leads |

Found only by reading:

- **A contradiction**: two items that cannot both be followed. Give both ids, which one a session follows today, and a question about which should win.
- **A "don't" that hides a cause**: a rule against a behavior that something else produces (a skill's instruction, a tool's default, a hook, a missing permission rule). Name the cause: removing it fixes the behavior for good, and then the rule can go.
- **Explained several times, never saved**: two or more feedback entries about one behavior, or one fact in several projects' memories. Give the text to save and its layer.
