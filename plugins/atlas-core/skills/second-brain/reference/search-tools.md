# Finding notes: Which tool for which request

Three tools can find a note. Each wins a different kind of request, so pick by the request, not by habit. grep and find always work. The Obsidian CLI and QMD are optional: use each one only where its check passes, and fall back to grep where it doesn't.

## Which tool

| The request is...                                                                       | Use                                                                    | Why                                                                            |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| A note whose path you already have (given by the user, in memory, a known convention)   | Read it                                                                | No search needed                                                               |
| Work inside a folder you already know (a client folder, a draft, a calendar)            | grep and ls in that folder                                             | Few files, and exact strings pin things down                                   |
| A question, a topic, or "the note about X", location unknown                            | QMD: keyword lines plus one meaning line                               | Ranked; finds notes that use other words or another language                   |
| A phrase or a name you remember from a note                                             | QMD `search` with the phrase in quotes                                 | Finds it and ranks it first                                                    |
| An exact string inside a note (an identifier, a code, an error message), a regular expression | `grep -F` (or `-E`)                                              | Byte-exact. An index splits identifiers into words                             |
| A file name, or part of one                                                             | `find` or the harness's Glob                                           | grep reads contents, not names                                                 |
| A note written or edited a moment ago, a file that is not Markdown                      | grep                                                                   | It reads the files as they are now                                             |
| What links to a note, tags, orphans, unresolved links, properties                       | Obsidian CLI                                                           | It resolves links; grepping for a name also returns mentions that aren't links |
| QMD or the Obsidian CLI is not available here (another machine, a cloud session)        | grep                                                                   | Always there                                                                   |

After any search: read the top 3 to 5 results before answering. If none fits, rephrase once, then fall back to grep.

## Before using a tool

QMD and the Obsidian CLI each have a check to pass first. A failed check is not an error to report: use grep.

- **QMD**: only when the Atlas config names it (`ATLAS_QMD_CMD`, the absolute path of one executable) and it indexes this brain. Run `{QMD} update` only when the config has `ATLAS_QMD_REFRESH=1`. Read `reference/qmd.md` before the first QMD call: the check, the commands, the query syntax, and what Atlas never runs.
- **Obsidian CLI**: the command in `ATLAS_OBSIDIAN_CMD`, or `obsidian`, only while the Obsidian app is already running, and always with the brain's vault named. Read `reference/obsidian.md` (Obsidian CLI) before the first call: the check and the commands.
- **grep and find**: always. Use the harness's own tools (Grep, Glob, ripgrep) when it has them.

## grep

```bash
# An exact string, anywhere in the brain
grep -rlF 'INV-2026-0417' --include='*.md' "{BRAIN_PATH}"

# A file by its name
find "{BRAIN_PATH}" -iname '*budget*' -not -path '*/.*'

# Inside a known folder
grep -rilE 'compaction|merge tree' --include='*.md' "{BRAIN_PATH}/projects/acme/work"

# Across the brain, most matching lines first
grep -rciE 'pattern' --include='*.md' "{BRAIN_PATH}" | grep -v ':0$' | sort -t: -k2 -nr | head -10
```

- Scope it to a folder whenever you know one. Across a whole brain a generic word matches hundreds of notes in no useful order.
- It is the only one of the three that sees a file the moment it is written, reads files that are not Markdown, matches a string byte for byte, and takes regular expressions. It does not match file names: that is `find`.

## What the choice is based on

The routing comes from running the same requests through all three tools: first one search per tool for a request whose right note is known, then whole lookups where an agent may retry. The measured numbers stay with the notes they were measured on. What carries over to any brain is the pattern:

- **The right note on the first try.** QMD with keyword lines plus one meaning line puts the right note in the first results much more often than grep at its best ordering or an Obsidian CLI search.
- **Fewer searches per request.** With this routing an agent finds the note in fewer tries, and ends up finding slightly more notes.
- grep and the Obsidian CLI usually do contain the note, but among many unranked matches. QMD's gain is the ranking.
- A literal phrase is found by all three. The gap opens for a note recalled by name, a question in other words, and the same question in another language.
- The tool matters more than the model that writes the query.
- A search by meaning only misses many notes that contain the exact words asked for, so the meaning line goes next to the keyword lines and never replaces them.
- A raw question that QMD's own model expands into a query finds fewer notes than keyword lines plus a meaning line, and is slow on a CPU. Reranking was not compared.
- For backlinks, the Obsidian CLI returns the real links. Grepping for the note names returns several times as many hits, most of them not links.
