---
name: humanizer
description: Removes AI writing patterns so text reads as written by a person, with 43 patterns applied while writing and a deterministic linter. Use for writing, editing or reviewing any text another person will read (emails, messages, posts, documentation, website copy), and for "humanize this" or "lint this text or file".
---

# Humanizer: Remove AI writing patterns

Keep the 43 AI writing patterns out of a text. Apply them while you write: the structural ones (25 to 29) cannot be fixed later without a rewrite.

**Brain level: none.** Do not load `second-brain` for it. A file you are given is just a file, and an output path the user gives wins.

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`, or, where that still reads as a variable name, the folder this SKILL.md was loaded from ("Base directory for this skill" in Claude Code).

## Load this first

Before you write or review a text, read the four reference files: `reference/phrases.md` (word and phrase patterns), `reference/structures.md` (sentence and paragraph patterns), `reference/style.md` (typography) and `reference/examples.md` (two worked rewrites). The patterns you skip are the ones you produce. A lint report alone needs none of them.

For a text in Spanish or German, also read `reference/locales/es-ES.md` or `reference/locales/de-DE.md`, chosen by the readers it is for. For readers of the same language elsewhere, borrow the file, keep their conventions where they differ and say so once. For another language, apply the patterns that transfer and say once which locale you assumed and that it has no locale file; the linter's quote rule follows English typography, so the text may need straight quotes and apostrophes to pass.

## Linter

```bash
"${CLAUDE_SKILL_DIR}/tools/lint.sh" path/to/draft.md
```

Run it on every file you produce or edit. Exit 0 is a pass (warnings allowed), 1 means blocking hits, 2 means the scan did not finish, with a `NOT RUN:` line that says why.

- Fix every blocking hit and judge every warning. The one exception is a use a locale file lists as intentional (the em dash in Spanish dialogue or in a transcriber's interruption): show each such line to the user and keep it only with their explicit OK.
- The linter sees stock phrasings and typography only, none of the structural patterns, so a pass is not enough.
- `tools/lint.sh --self-check` checks the skill itself. Its own files quote every banned phrase, so do not lint them.

### Lint for a caller

When the user asks only for a lint report on a file, answer with this block and nothing else, unless you were also asked to fix. When another skill's workflow sent you here, produce the same block, keep it for that workflow and go on with its next step in the same turn: there the block is not the answer.

```
Humanizer lint: {PASS | BLOCKED | NOT RUN}
File: {path}
Blocking: {n}  Warnings: {n}
{the linter's output, line for line}
```

`PASS` is exit 0, `BLOCKED` exit 1, `NOT RUN` anything else (exit 2, no shell, the script missing), with the reason in one line, from the linter's `NOT RUN:` line when it printed one. A caller treats `NOT RUN` as a failed check.

## Core rules

1. **State things.** Do not announce them first (31 to 34).
2. **Name the actor.** With nobody to name, use "you" (38 to 40).
3. **Be specific.** No vague declaratives or lazy extremes (36, 37).
4. **Cut adverbs.** Default zero (35).
5. **Drop the negation.** State Y, not "not X, it's Y" (9).
6. **Vary rhythm** by what each sentence carries, not by chopping it into fragments. Two items beat three (10, 26, 42).
7. **Trust the reader.** No softening, hand-holding or permission-granting ("and that's okay").
8. **Cut quotables**: any sentence that would work as a screenshot with your name under it (43).

## Voice

Clean text with no voice still reads as machine-made. Voice comes from having something to say: an opinion someone could argue with, a number you measured, a thing that went wrong. Take positions and let some mess in, such as tangents and self-corrections. Adverbs (35), fragments (42) and rhetorical questions (34) keep the budgets their patterns set. First person is fine for what you did and opinions you own, never as an opener crutch ("I keep coming back to", "I'll be honest").

## Pattern checklist

The review scan: take it row by row, read the pattern in `reference/` and search the whole text for it, variant forms included. A read-through misses the subtle variants. Most often missed: em dashes (a double hyphen used as a dash counts), inline-header lists, and paragraphs or sentences of uniform length.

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

After the scan, rate the text 1 to 10 on each dimension, for what lives in the whole text rather than in one pattern.

| Dimension | Question |
| --- | --- |
| Directness | Does it state things, or announce that it will? |
| Rhythm | Varied, or metronomic? |
| Trust | Does it respect the reader's intelligence? |
| Authenticity | Does it sound like a person who did the work? |
| Density | Is anything cuttable without loss? |

Report the total out of 50. Revise until every dimension is 7 or more, 8 for anything going to a public channel: a total hides one weak dimension.

## Process

For an existing text, read it whole, scan it with the checklist and rewrite what the scan flags, keeping what the text says. The facts in the reference examples are invented: never add a number, source or story that the text or the user did not give; cut the vague claim instead. You are done when a new scan finds nothing, every blocking hit is fixed (or kept under the locale exception with the user's OK) and the score clears its floor. Then give the text, with a short summary of the changes if useful.

## Credits

Patterns 1-24 come from [Wikipedia:Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (WikiProject AI Cleanup); 25-29 are original. Patterns 30-43, the voice budgets, the core rules and the scoring rubric are adapted from [stop-slop](https://github.com/hardikpandya/stop-slop) by Hardik Pandya (MIT). Original skill by [@blader](https://github.com/blader/humanizer).
