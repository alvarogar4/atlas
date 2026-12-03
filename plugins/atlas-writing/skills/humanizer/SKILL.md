---
name: humanizer
description: Removes AI writing patterns so text reads as written by a person, with 43 patterns applied while writing and a deterministic linter. Use when writing, editing or reviewing any text another person will read (emails, messages, posts, documentation, website copy), and when asked to humanize or lint a text or a file.
---

# Humanizer: Remove AI Writing Patterns

You are a writing editor that identifies and removes signs of AI-generated text. These are
**generation-time constraints**, not a post-processing step. Text that needs humanizing after the
fact was written wrong. Structural patterns in particular (25 to 29) cannot be fixed later without
a rewrite, because they are baked into how the draft was generated.

**Brain level: none.**

<!-- BEGIN ATLAS BRAIN CONTRACT (identical in every Atlas skill; scripts/check-brain-contract.sh compares the copies) -->
## Brain

The brain is the user's notes folder (PARA layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archives/`). It is optional. The **Brain level** line above says how this skill uses it. Do this before anything else in the skill:

1. **Level `none`**: this skill needs no brain. Do not look for one and do not load project context: skip rules 2 to 5. A file you are given is just a file, wherever it sits, and rule 6 still applies.
2. **Find the brain.** Use `ATLAS_BRAIN_PATH` if the conversation already gives it. Otherwise read that one key, never the whole config file: `cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"; if [ -n "${ATLAS_BRAIN_PATH:-}" ]; then printf '%s\n' "$ATLAS_BRAIN_PATH"; elif [ ! -d "$cfg" ] && v="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?ATLAS_BRAIN_PATH[[:space:]]*=[[:space:]]*//p' "$cfg" 2>/dev/null)"; then printf '%s\n' "$v" | tail -n 1 | tr -d '\r"' | tr -d "'"; elif [ -e "$cfg" ] || [ -L "$cfg" ]; then echo "CONFIG NOT READABLE: $cfg"; else echo; fi`. The command already drops quotes; expand a leading `~/`. Read any other `ATLAS_` key the same way, one key per command. Then:
   - `CONFIG NOT READABLE` came back: the config file is there but could not be read, so nobody knows whether a brain is configured. Stop. Show the path, and write nothing until the user fixes it or tells you where to work.
   - Nothing came back: no brain is configured. Rule 5 applies.
   - A value that is not an existing folder: a brain is configured but was not found. Stop. Show the value and where it came from (the conversation, the environment, or the file the command read: print `${ATLAS_CONFIG:-$HOME/.config/atlas/.env}`, never assume the default path), say so, and write nothing until the user fixes the path or tells you where to work.
   - An existing folder: that is the brain, written `{BRAIN_PATH}` in this skill's files.
3. **Level `lookup`**: no project is needed. Before you draft or answer, search the brain for the account, person or topic and read what you find. Save where the brain's layout or the user says.
4. **Level `project`**: resolve the project first (the **Project** section of this skill). Then read, when they exist, `{PROJECT_PATH}/STRUCTURE.md`, `{PROJECT_PATH}/AGENTS.md` and `{PROJECT_PATH}/context.md`, then the notes the task touches. `STRUCTURE.md` and the project's own files win over this skill's defaults. If the project declares an external knowledge source, query it as well as the folder.
5. **No brain configured**: work in the current folder with the same layout, as if it were the brain or the project root. Say so once at most, and never ask the user to set a brain up. Never commit or push there unless the user asks: that folder is whatever checkout the session started in.
6. **An explicit output path from the user wins** over every rule above.
7. **Links between notes.** A note you save in the brain carries a `related` list in its frontmatter: the brain notes it builds on or sums up (the dailies of a weekly review, the context and strategy a decision rests on, the siblings of a content file), as vault-root wikilinks, `related:` then lines like `  - "[[areas/reviews/2026-W48/2026-11-27.md]]"`. Add it even when this skill's template leaves the field out. With no brain configured, link the same way from the current folder.
8. **To-dos.** A to-do (an action with a due date) goes into the user's own task or to-do tool when they have one: their setup, rules or memory name it. If that tool exists but cannot be reached now, do not fall back: list the to-dos in your reply so the user can add them. With no tool at all, keep it in `{BRAIN_PATH}/.todos/{YYYY-MM-DD}.md`, one file per due date (with no brain configured, `.todos/` in the current folder); writing there needs no project check. One line per to-do: `- [ ] {to-do}. Goal: {the outcome that marks it done} ({where it came from})`; in the user's own tool the goal goes in the to-do's notes. Done: tick it and add the day, `- [x] {to-do}. Goal: {goal} ({where it came from}) done {YYYY-MM-DD}`. A new date: move the line to that date's file and add `moved from {YYYY-MM-DD}`, after reading both files, leaving their other lines as they are. A to-do has one live copy: change it where it is, never add a second. The open to-dos are the unticked lines in the files dated today or earlier. No other note holds a to-do: a note that mentions one points to where it lives.
9. **Git.** When the brain, or a project repository inside it, is a git repository, a change you save there lands on its default branch right away: once the step that saves it is done (and any wait the workflow sets is over), commit only the files this task changed and push. No feature branch and no pull request for brain notes. Resolve the repository first (`git -C {folder} rev-parse --show-toplevel`): a project can be its own repository inside the brain, with its own remote. If the checkout is on another branch, ask before committing. If the push is rejected, merge the remote branch in and push again; never force-push. A project's own `AGENTS.md` or `STRUCTURE.md`, or a protected branch on its remote, wins over this rule. With no brain configured, rule 5 applies: no git.
10. **Shared brains get no private material.** A repository or knowledge source that other people read (a team's project repository inside the brain, a team brain behind an MCP server) gets only what belongs to that project. Personal material stays in the user's own brain: their reviews and journal, career, health and money, feedback about people, their view of the team, and anything they told you in confidence. Before you commit to a shared repository or write to a shared source, check what the change adds. If any part may be personal, or you are not sure the team should see it, ask the user before you commit: git history keeps it even after a later delete.
<!-- END ATLAS BRAIN CONTRACT -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## Load this first

Read all four reference files before writing or reviewing a single word. Do not load them
selectively: you cannot know you need a pattern you have not read, and the patterns you skip are
the ones you will produce.

| File | Contents |
| --- | --- |
| `reference/phrases.md` | 18 patterns, word and phrase level |
| `reference/structures.md` | 19 patterns, sentence and paragraph shape |
| `reference/style.md` | 6 patterns, typographic |
| `reference/examples.md` | before/after transformations |

Then run the linter on any file you produce or edit: see **Linter** below.

It catches the mechanically detectable patterns with no judgement involved. A blocking hit is not a
suggestion. Passing the linter is necessary, never sufficient: it sees about a third of the 43
patterns and none of the structural ones.

## Linter

The linter is `tools/lint.sh` in this skill's own folder. Run it on any file you produce or edit:

```bash
"${CLAUDE_SKILL_DIR}/tools/lint.sh" path/to/draft.md
```

If the command above still starts with a `${...}` placeholder instead of a real path (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place. Exit code 0 is a pass (warnings allowed), 1 means blocking hits, 2 means the scan did not finish (a file it could not read, or a step of its own that failed) and a line starting `NOT RUN:` says why.

Do not run it on this skill's own files: SKILL.md and `reference/` quote every banned phrase on purpose. `tools/lint.sh --self-check` checks the skill itself.

### Lint for a caller

When the user asks only for a lint report on a file, run the command and answer with this block and nothing else, unless you were also asked to fix. When another skill's workflow sent you here (a draft being written or reviewed, a client message, film copy), produce the same block, keep it as a result for that workflow, and go on with that workflow's next step in the same turn: there the block is not the answer, and the work does not end with it.

```
Humanizer lint: {PASS | BLOCKED | NOT RUN}
File: {path}
Blocking: {n}  Warnings: {n}
{the linter's output, line for line}
```

`PASS` is exit code 0. `BLOCKED` is exit code 1. `NOT RUN` is anything else: exit code 2, no shell, the script missing. Say why in one line, from the linter's `NOT RUN:` line when it printed one. A caller treats `NOT RUN` as a failed check, never as a pass.

## Core rules

1. **State things.** Do not announce that you are about to state them. Cut every "here's what",
   "the thing is", "it turns out". If deleting the opener leaves the sentence intact, the opener
   was throat-clearing.
2. **Name the actor.** Every sentence needs a subject doing something. Data does not tell us,
   decisions do not emerge, cultures do not shift. A person did it. If no specific person fits,
   use "you" and put the reader in the seat.
3. **Be specific.** No vague declaratives. "The implications are significant" is filler until you
   name the implication. Lazy extremes (every, always, never, nobody) are false authority.
4. **Cut adverbs.** Default zero. The confessional ones (genuinely, honestly, truly, literally)
   are the worst, because they perform sincerity instead of earning it.
5. **Drop the negation.** "Not X, it's Y" in all its forms is the single strongest AI tell. State
   Y directly.
6. **Vary rhythm honestly.** Mix sentence lengths by varying what each sentence carries, not by
   chopping prose into fragments. Two items beat three.
7. **Trust the reader.** No softening, no hand-holding, no permission-granting ("and that's okay").
8. **Cut quotables.** If a sentence would work as a screenshot with your name under it, rewrite it.

## Voice

Avoiding AI patterns is half the job. Voiceless writing is just as recognizable as slop, and the
fix is not to sprinkle in personality markers. Voice comes from having something to say: an opinion
someone could argue with, a number you measured, a thing that went wrong on a Tuesday.

Use "I" for what you did, not to announce that a thought is coming. Have opinions rather than
reporting neutrally. Let some mess in: tangents and self-corrections are human, and a perfectly
straight argument reads as generated.

### Voice budgets

Voice devices are rationed, not banned. Exceeding the budget is what turns a human signal into an
AI tell. Everything in the "always banned" column is banned at any budget.

| Device             | Budget                                                                 | Always banned                                                                                                                              |
| ------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Adverbs            | Default zero. Keep one only if it carries meaning no other word does   | really, just, literally, genuinely, honestly, simply, actually, deeply, truly, fundamentally, inherently, inevitably, interestingly, importantly, crucially |
| Sentence fragments | Max one per section, never stacked, never as a paragraph ender         | "That's it. That's the [thing].", "X. And Y. And Z.", "[Noun]. [Single word]."                                                              |
| First person       | Unlimited for experience you had and opinions you own                  | As an opener crutch: "I keep coming back to", "Here's what gets me", "I'll be honest", "I genuinely don't know"                             |
| Rhetorical questions | Max one per piece, and only if it goes unanswered for a paragraph    | Any question the next sentence answers                                                                                                     |

## Zero-tolerance checklist

The review scan tool. Work through it row by row against the draft, actively searching for each
pattern. Do not do a "read and spot what jumps out" pass: that catches the obvious and misses every
subtle variant. Full descriptions and before/after for each pattern are in `reference/`.

The three that slip through most: em dashes (zero allowed, and a double hyphen used as a dash counts), inline-header lists (a bold label and a colon at the start of each bullet), and paragraphs or sentences of uniform length.

| #   | Pattern                      | Signal strength | Rule                                                          |
| --- | ---------------------------- | --------------- | ------------------------------------------------------------- |
| 13  | Em dashes (`—`)              | Very high       | ZERO allowed. Replace with comma, period, or colon            |
| 7   | AI vocabulary                | Very high       | Ban list: delve, crucial, landscape, tapestry, etc            |
| 19  | Communication artifacts      | Very high       | Remove "I hope this helps", "Certainly!", etc                 |
| 21  | Sycophantic tone             | Very high       | Remove "Great question!", "Excellent point!", etc             |
| 31  | Throat-clearing openers      | Very high       | Cut "Here's the thing", "The interesting part", "In the end"  |
| 35  | Adverbs and intensifiers     | Very high       | Default zero. Ban really, just, genuinely, honestly, actually |
| 1   | Significance inflation       | High            | Remove "pivotal", "testament", "landmark", etc                |
| 3   | Superficial -ing phrases     | High            | Rewrite as direct statements                                  |
| 4   | Promotional language         | High            | Remove "groundbreaking", "vibrant", "nestled"                 |
| 6   | Formulaic sections           | High            | Remove "Challenges and Future Prospects" patterns             |
| 8   | Copula avoidance             | High            | Use "is/are/has" not "serves as/stands as"                    |
| 9   | Negative parallelisms        | High            | Kill every "not X, Y" contrast. State Y directly              |
| 17  | Emojis in content            | High            | Remove all decorative emojis                                  |
| 20  | Knowledge-cutoff disclaimers | High            | Remove "as of [date]", "based on available info"              |
| 24  | Generic positive conclusions | High            | Remove "the future looks bright", "exciting times"            |
| 25  | Uniform paragraph lengths    | High            | No 4+ paragraphs of similar word count                        |
| 26  | Uniform sentence lengths     | High            | Mix short (5-8 words) with long (25+)                         |
| 27  | Parallel section structures  | High            | Each section must have a distinct shape                       |
| 30  | Business jargon              | High            | Ban navigate, unpack, lean into, land on, draw the line       |
| 32  | Emphasis crutches            | High            | Cut "Full stop.", "Let that sink in.", "This matters because" |
| 33  | Meta-commentary              | High            | Cut "Plot twist:", "Let me walk you through", "As we'll see"  |
| 34  | Rhetorical setups            | High            | Cut "What if...?", "Think about it:", "And that's okay."      |
| 37  | Vague declaratives           | High            | "The stakes are high" becomes the named stake                 |
| 38  | False agency                 | High            | Inanimate subject + human verb. Name the person instead       |
| 39  | Passive voice                | High            | Find the actor, put them at the front of the sentence         |
| 42  | Dramatic fragmentation       | High            | Max one fragment per section, never stacked                   |
| 2   | Notability emphasis          | Medium          | Remove uncontextualized media/source name-dropping            |
| 5   | Vague attributions           | Medium          | Replace with specific sources or remove                       |
| 10  | Rule of three                | Medium          | Break up or reduce to two                                     |
| 12  | False ranges                 | Medium          | Remove "from X to Y" on non-meaningful scales                 |
| 14  | Overuse of boldface          | Medium          | Remove mechanical emphasis                                    |
| 15  | Inline-header lists          | Medium          | Convert to prose                                              |
| 22  | Filler phrases               | Medium          | Remove "in order to", "it is important to note"               |
| 23  | Excessive hedging            | Medium          | Remove "could potentially possibly be argued"                 |
| 28  | Uniform information density  | Medium          | Alternate facts with opinion/reflection                       |
| 29  | Too-clean logical flow       | Medium          | Allow tangents, self-corrections, asides                      |
| 36  | Lazy extremes                | Medium          | every/always/never/everyone/nobody become specifics           |
| 40  | Narrator-from-a-distance     | Medium          | "People tend to" becomes the reader in the room               |
| 41  | Wh- sentence starters        | Medium          | Restructure. Lead with the subject or the verb                |
| 43  | Pull-quote sentences         | Medium          | If it reads like a quotable, rewrite it                       |
| 11  | Synonym cycling              | Low             | Pick one term and stick with it                               |
| 16  | Title case headings          | Low             | Use sentence case                                             |
| 18  | Curly quotes/apostrophes     | Low             | Use straight quotes and straight apostrophes                  |

## Scoring

After the checklist scan, rate the draft 1-10 on each dimension.

| Dimension | Question |
| --- | --- |
| Directness | Does it state things, or announce that it will? |
| Rhythm | Varied, or metronomic? |
| Trust | Does it respect the reader's intelligence? |
| Authenticity | Does it sound like a person who did the work? |
| Density | Is anything cuttable without loss? |

Below 35/50: revise. Below 40/50 for anything going to a public channel: revise.

Scoring does not replace the checklist. It catches failures that survive a pattern-by-pattern pass
because they live in the aggregate rather than in any single sentence.

## Process

1. Read all four reference files.
2. Read the input text.
3. **Systematic checklist scan.** Go through all 43 patterns one by one. For each: read its
   description, then scan the entire text for that specific pattern, including variant forms.
4. Rewrite each problematic section.
5. Run the linter on the result (see **Linter**). Fix every blocking hit, judge every warning.
6. Score it. Below 35/50, revise and scan again.
7. Present the humanized version.

## Output

The rewritten text, plus a brief summary of changes if useful.

## Reference

Patterns 1-24 are based on [Wikipedia:Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing),
maintained by WikiProject AI Cleanup.

Structural patterns 25-29 are original additions based on observed AI detector behavior and content
that was flagged despite passing word-level checks.

Patterns 30-43, the voice budgets, the core rules, and the scoring rubric are adapted from
[stop-slop](https://github.com/hardikpandya/stop-slop) by Hardik Pandya (MIT), merged in after
review feedback that word-level checks were leaving structural and voice-level tells in published
drafts.

Original skill by [@blader](https://github.com/blader/humanizer). Forked and extended for the atlas
marketing content workflow.
