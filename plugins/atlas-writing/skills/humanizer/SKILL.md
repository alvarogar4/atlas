---
name: humanizer
description: Removes AI writing patterns so text reads as written by a person, with 43 patterns applied while writing and a deterministic linter. Use for writing, editing or reviewing any text another person will read (emails, messages, posts, documentation, website copy), and for "humanize this" or "lint this text or file".
---

# Humanizer: Remove AI writing patterns

Apply the 43 patterns while you write, not as a pass afterwards: the structural ones (25 to 29) cannot be fixed later without a rewrite.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. A file you are given is just a file, and an output path the user gives wins.

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## Load this first

Read all four reference files before you write or review a word, because the patterns you skip are the ones you will produce: `reference/phrases.md` (18 word and phrase patterns), `reference/structures.md` (19 sentence and paragraph patterns), `reference/style.md` (6 typographic patterns) and `reference/examples.md` (two worked rewrites).

For a text in Spanish or German, also read `reference/locales/es-ES.md` or `reference/locales/de-DE.md`, chosen by the readers the draft is for. When they are known and are not in Spain or Germany (Swiss German, Mexican Spanish), borrow the file, keep their conventions where they differ (Swiss German keeps `«»` and writes `ss` for `ß`) and say so once. For another language, apply the patterns that transfer, and say once which locale you assumed and that it has no locale file. The linter's quote and apostrophe rule (pattern 18) follows English typography, so a draft in such a language may use straight quotes and apostrophes to pass: say so once.

## Linter

Run it on every file you produce or edit:

```bash
"${CLAUDE_SKILL_DIR}/tools/lint.sh" path/to/draft.md
```

Exit code 0 is a pass (warnings allowed), 1 means blocking hits, 2 means the scan did not finish, and a line starting `NOT RUN:` says why.

- Fix every blocking hit: those rules have no legitimate use. Judge each warning.
- The one exception is an intentional use that a locale file lists (the em dash in Spanish dialogue or in a transcriber's interruption): report each such line to the user and keep it only with their explicit OK; otherwise rewrite it.
- A pass is not enough: the linter sees about a third of the 43 patterns and none of the structural ones.
- Do not run it on this skill's own files: SKILL.md and `reference/` quote every banned phrase on purpose. `tools/lint.sh --self-check` checks the skill itself.

### Lint for a caller

When the user asks only for a lint report on a file, run the linter and answer with this block and nothing else, unless you were also asked to fix. When another skill's workflow sent you here (a draft being written or reviewed, a client message, film copy), produce the same block, keep it as a result for that workflow, and go on with that workflow's next step in the same turn: there the block is not the answer, and the work does not end with it.

```
Humanizer lint: {PASS | BLOCKED | NOT RUN}
File: {path}
Blocking: {n}  Warnings: {n}
{the linter's output, line for line}
```

`PASS` is exit code 0. `BLOCKED` is exit code 1. `NOT RUN` is anything else: exit code 2, no shell, the script missing. Say why in one line, from the linter's `NOT RUN:` line when it printed one. A caller treats `NOT RUN` as a failed check, never as a pass.

## Core rules

The patterns in eight lines:

1. **State things.** Do not announce that you are about to state them (31 to 34).
2. **Name the actor.** A person did it. With nobody to name, use "you" (38 to 40).
3. **Be specific.** No vague declaratives, no lazy extremes (36, 37).
4. **Cut adverbs.** Default zero (35).
5. **Drop the negation.** State Y, not "not X, it's Y" (9).
6. **Vary rhythm honestly**, by what each sentence carries, not by chopping prose into fragments. Two items beat three (10, 26, 42).
7. **Trust the reader.** No softening, hand-holding or permission-granting ("and that's okay").
8. **Cut quotables.** Rewrite any sentence that would work as a screenshot with your name under it (43).

## Voice

Text with no voice is as recognizable as slop, and sprinkled personality markers do not fix it. Voice comes from having something to say: an opinion someone could argue with, a number you measured, a thing that went wrong on a Tuesday. Have opinions instead of reporting neutrally. Let some mess in: tangents and self-corrections are human, and a perfectly straight argument reads as generated.

Voice devices are rationed, and going over the budget turns a human signal into an AI tell. Adverbs (35), sentence fragments (42) and rhetorical questions (34) carry their budget in their pattern. First person is unlimited for experience you had and opinions you own. Use "I" for what you did, not as an opener crutch that announces a thought: "I keep coming back to", "Here's what gets me", "I'll be honest", "I genuinely don't know".

## Zero-tolerance checklist

The review scan. Take it row by row: read the pattern's definition in `reference/`, then search the whole draft for it, variant forms included. A read-through for what jumps out misses every subtle variant.

The three that slip through most: em dashes (none allowed, and a double hyphen used as a dash counts), inline-header lists (a bold label and a colon at the start of each bullet), and paragraphs or sentences of uniform length.

| # | Pattern | Signal |
| --- | --- | --- |
| 13 | Em dashes (`—`) | Very high |
| 7 | AI vocabulary | Very high |
| 19 | Communication artifacts | Very high |
| 21 | Sycophantic tone | Very high |
| 31 | Throat-clearing openers | Very high |
| 35 | Adverbs and intensifiers | Very high |
| 1 | Significance inflation | High |
| 3 | Superficial -ing phrases | High |
| 4 | Promotional language | High |
| 6 | Formulaic sections | High |
| 8 | Copula avoidance | High |
| 9 | Negative parallelisms | High |
| 17 | Emojis in content | High |
| 20 | Knowledge-cutoff disclaimers | High |
| 24 | Generic positive conclusions | High |
| 25 | Uniform paragraph lengths | High |
| 26 | Uniform sentence lengths | High |
| 27 | Parallel section structures | High |
| 30 | Business jargon | High |
| 32 | Emphasis crutches | High |
| 33 | Meta-commentary | High |
| 34 | Rhetorical setups | High |
| 37 | Vague declaratives | High |
| 38 | False agency | High |
| 39 | Passive voice | High |
| 42 | Dramatic fragmentation | High |
| 2 | Notability emphasis | Medium |
| 5 | Vague attributions | Medium |
| 10 | Rule of three | Medium |
| 12 | False ranges | Medium |
| 14 | Overuse of boldface | Medium |
| 15 | Inline-header lists | Medium |
| 22 | Filler phrases | Medium |
| 23 | Excessive hedging | Medium |
| 28 | Uniform information density | Medium |
| 29 | Too-clean logical flow | Medium |
| 36 | Lazy extremes | Medium |
| 40 | Narrator-from-a-distance | Medium |
| 41 | Wh- sentence starters | Medium |
| 43 | Pull-quote sentences | Medium |
| 11 | Synonym cycling | Low |
| 16 | Title case headings | Low |
| 18 | Curly quotes/apostrophes | Low |

## Scoring

After the checklist scan, rate the draft 1-10 on each dimension. The score does not replace the checklist: it catches failures that live in the whole text and survive a pattern-by-pattern pass.

| Dimension | Question |
| --- | --- |
| Directness | Does it state things, or announce that it will? |
| Rhythm | Varied, or metronomic? |
| Trust | Does it respect the reader's intelligence? |
| Authenticity | Does it sound like a person who did the work? |
| Density | Is anything cuttable without loss? |

Below 35/50: revise. Below 40/50 for anything going to a public channel: revise.

## Process

For an existing text, read it whole, scan it with the checklist and rewrite the passages the scan flags, keeping what the text says. You are done when:

- the checklist scan of the result finds nothing left;
- the linter has run on it, every blocking hit is fixed (or kept under the locale exception, with the user's OK) and every warning is judged;
- read aloud, it sounds natural and keeps the tone its context calls for;
- the score clears its threshold. Below it, revise and scan again.

Then present the text, with a brief summary of the changes if useful.

## Credits

Patterns 1-24 come from [Wikipedia:Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (WikiProject AI Cleanup). Patterns 25-29 are original additions for the structural signals AI detectors read. Patterns 30-43, the voice budgets, the core rules and the scoring rubric are adapted from [stop-slop](https://github.com/hardikpandya/stop-slop) by Hardik Pandya (MIT). Original skill by [@blader](https://github.com/blader/humanizer).
