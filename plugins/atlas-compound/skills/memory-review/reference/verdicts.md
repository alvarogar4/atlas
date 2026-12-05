# Verdicts, placement and findings

What to propose for an item, where an item belongs, and what to flag about the files themselves. Every example in this file is invented.

## The verdicts

Each item gets one verdict from this list, with the reason and the evidence in one or two lines.

| Verdict | When | What the proposal must show |
| --- | --- | --- |
| **Keep** | True, still needed, and in the right place | Nothing more than the reason |
| **Fix** | Right place, wrong or stale content: a path that is gone, a tool that was renamed, a fact tied to a date that has passed | The new text, in full |
| **Promote** | True and needed, in the wrong layer | Where it goes and why there (the placement table), and the text as it will read in the new place |
| **Merge** | The same thing said twice, in one file or across projects | Which copy stays, and its text if the copies add to each other |
| **Delete** | Wrong, obsolete, already covered by a rule, a skill or a tool's default behavior, or contradicted by a newer item | What makes it wrong or what already covers it |
| **Ask** | You cannot tell: a preference only the user can confirm | One question, with your default |

How to choose:

- Decide on evidence, and say which. "The path does not exist" is evidence. "This looks old" is not: check what the item names.
- No evidence either way means Keep or Ask. Delete needs a reason you can show.
- An item that is true and badly placed is a Promote, never a Delete: the content survives the move.
- A contradiction is two items. The newer or narrower one usually wins, and the user confirms which.
- A promotion is a move. The item is written in the new place and removed from the old one in the same approved change, so a fact lives in one place.

## Where an item belongs

Pick the narrowest layer that still reaches every session that needs the item.

| The item is | It belongs in | Why there |
| --- | --- | --- |
| How every agent should work, in every project | The global instruction file | It loads in every session. For the same reason it stays short: a line that only some tasks need costs every session and crowds out the rest |
| A personal rule or a setup fact that only some tasks need | A rules file, one topic per file, read on demand: the `.rules/` folder of the user's brain when the brain has one, otherwise the user's global rules folder. The global instruction file gets one row that says when to read it | It costs nothing until a task needs it, and the row makes sure it is found |
| A procedure with steps, done again and again | A skill: one of the user's own, or a plugin's skill when the procedure belongs to that plugin | A skill loads when a request matches it. A plugin's skill is never edited here: the change goes through `/atlas-compound:feedback`, as an issue and then a pull request |
| A fact about the user, a project, a person or a decision | The brain | Notes can be searched, dated and linked, and every agent can read them. Offer this only when the user has a brain |
| True in one repository only | That repository's instruction file | It loads only there, and everyone who works in the repository gets it |
| A fresh correction that has not settled yet | Memory, where it is | Leave it until it has held for a while. Promote it once it was confirmed again, or shows up in a second project |

In Claude Code, a file in `~/.claude/rules/` without a `paths` field loads in every session, the same way the global file does. A rule placed there is not read on demand. For on-demand rules use a folder that nothing loads by itself, or give the rule a `paths` field so that it loads only with matching files.

## Findings about the files

Flag these before the first batch. They are about a file as a whole, not about one item. The first column names what the inventory prints for the ones it can see.

| Finding | How it shows | What to say |
| --- | --- | --- |
| An instruction file too long to be followed | `long`, and the line that says what every session starts with | The size, what loads in every session, and which sections could move to rules read on demand or to a skill |
| `MEMORY.md` content past the part that loads | `past-load`, and entries marked as partly loaded or not loaded | Which entries load in part or never, and that the index needs shortening: one line per memory, detail in the memory's own file |
| A secret in a memory or an instruction file | `secret`, with the file and the line | The file and the line, that the value has to be rotated because it sat in plain text, and that the item should point at where the secret lives instead. Never the value |
| Pointers that lead nowhere | `dead-path`, `not-indexed`, `not-reachable`, `no-index`, `dangling-link` | What points where, and whether the target moved, is gone, or is linked only from index lines that do not load |
| The same thing in several places | `duplicate`, `similar` | The ids, and which copy would stay |
| Contradictions between files | Only by reading: two items that cannot both be followed | Both ids, which one a session would follow today, and a question about which should win |
| A "don't" that hides a cause | Only by reading: a rule that forbids a behavior something else produces, such as a skill's instruction, a tool's default, a hook or a missing permission rule | The cause, and that removing it fixes the behavior for good, after which the rule can go |
| Explained several times, never saved | Two or more feedback entries about the same behavior, or the same fact in several projects' memories | The text to save and the layer it belongs in |
| Files the inventory did not read | `unreadable`, `not-a-file`, `too-large`, `refused`, `skipped-link` | Which file, and that it was left out of the review. For a skipped link: where it leads, that a session still gets what is behind it, and the option that adds it |

## Worked examples

One line of each item is quoted, as a batch shows it.

**Keep**

> m-41c7e2 · "Show the plan before you edit more than three files."

A working preference. Two feedback entries from this month confirm it, and no other file says it. It is recent, so it stays in memory for now.

**Fix**

> m-9e02b7 · "Run the linter with `~/work/shop/scripts/lint.sh` before every commit."

The inventory flags the path as gone, and the repository's history shows the script moved to `tools/lint.sh` last month. Proposed text: "Run the linter with `tools/lint.sh` from the repository root before every commit."

**Promote to a repository's instruction file**

> m-27ab40 · "In the ledger repository, migrations are created with `make migration`, never by hand."

True, and only in that repository. It sits in a project memory that subagents do not get and that teammates never see. It goes to that repository's instruction file, under its section on the database, and leaves memory.

**Promote to a skill**

> m-63d09f · "To cut a release: update the changelog, bump the version, tag, wait for the build, then post the notes."

A procedure of five steps, saved as one memory line. It belongs in a skill that loads when a release is asked for. If it is the release procedure of a plugin, save it with the `feedback` skill instead, and keep the memory until that change ships.

**Promote to the brain**

> m-b5183c · "The team chose the second payment provider in March because of the lower fees."

A decision about a project, with its reason. It is a fact, and it tells no agent how to work. With a brain, it becomes a decision note there. Without a brain, the verdict is Keep.

**Promote to the global file, and merge**

> m-0c3ed1 · "Never push without running the tests." (also m-7a1165 and m-d4f90a, in two other projects)

The inventory, run with `--project all`, marks the three as nearly the same. The user gave the same correction in three projects, so it is how they want every agent to work. One line goes to the global instruction file and the three memories are removed.

**Merge**

> r-5521c8 · "Commit messages are one line, in the imperative." and r-88f03d · "Write commit messages in the imperative mood."

Two rules files say the same thing. The first is the more complete one and stays as it is.

**Delete**

> m-e7a476 · "Add the `--legacy` flag to every test run, the runner crashes without it."

A workaround. The runner's changelog says the crash was fixed two versions ago, the installed version is newer, and the suite passes without the flag. Nothing replaces it.

> i-3d19f2 · "Do not add a signature line to commits."

A setting already turns that line off, so the tool behaves this way by default and the rule only costs context.

**Ask**

> m-f2c85b · "Prefers tabs in shell scripts."

Nothing in scope confirms or contradicts it, and only the user knows whether it still holds. Question: "Do you still want tabs in shell scripts? I keep it unless you say otherwise."

**A finding about a file**

The global instruction file has 480 lines and every session starts with all of them, where the tool's documentation advises under 200 per file. Three sections, 210 lines together, describe single procedures: each could be a skill or a rules file read on demand.

**A contradiction**

> i-6a90e4 · "Ask before every commit." (the global file) and i-c1d709 · "Commit after each finished step." (a repository's file)

A session in that repository gets both. Ask which one wins there. Then the other is fixed to say where it applies, or deleted.

**A "don't" that hides a cause**

> i-74be1a · "Do not read the files in `dist/`."

The agent reads them because a search over the repository returns them. An ignore rule or a permission rule for that folder removes the cause, and then the line can go.

**A secret**

> m-1b6dc3 · "The staging key is [secret removed] for now."

Say that line 14 of that memory file holds what looks like a token, that it has to be rotated, and that the memory should name where the key is kept. Do not quote the value, and do not copy it anywhere, the backup aside.
