---
name: translator
description: Translates text into any language so it reads as written by a native speaker, with 22 patterns against literal translation, false friends, calques, omissions and broken formats, plus locale files for Spanish and German. Use for every translation request, however short (a sentence, a UI string, a help page, a post), between any languages (English and Spanish from Spain by default), and for reviewing a translation.
---

# Translator: Native-quality translation patterns

Translate the idea the way a native speaker would put it, then review the draft against the 22 patterns and the target's locale files.

**Brain level: none.** Do not load `second-brain` for it. A file you are given is just a file, and an output path the user gives wins.

## Defaults

- **Pair:** English and Spanish (Spain). With no target in the request, English goes into es-ES and Spanish into English. Ask only if the direction is ambiguous.
- **Target locale:** as the request names it, even without a file for it: es-MX stays es-MX. "Spanish" alone means es-ES and "German" alone de-DE: say so in one line. Ask only when the region changes the result and nothing in the request settles it.
- **Register and address:** match the source's relationship with its reader. The locale file sets the default form (for Spanish, informal tú); without one, follow the target's conventions for that kind of text and state the form you chose.
- **Glossary:** a glossary the user gives wins. Fit it to the grammar: inflection, articles, case and agreement.

## Load this first

Read `reference/patterns.md`, then the target's locale files in `reference/locales/`: the language file `<lang>.md`, then the region file `<lang>-<REGION>.md` when there is one (es-ES: `es.md`, then `es-ES.md`). In sections 3 and 4, read "Any source language" and the part for your source language. Locale files exist for `es.md`, `es-ES.md`, `de.md` and `de-DE.md`.

- **The region has no file** (es-MX, de-CH): read the language file, keep the requested locale, and name in the note each regional convention you could not verify (separators, currency, address form).
- **The language has no file:** work out its false friends, prepositions, idioms, punctuation and formats yourself, state the assumed locale and register in one line ("Assumed: fr-FR, vous"), and name in the note the conventions you assumed.
- **The source language has a file** (Spanish into English): also read its sections 3 and 4, since false friends work both ways.
- Do not write a locale file during a translation. A new one starts from `reference/locales/TEMPLATE.md` and is its own change.

`"${CLAUDE_SKILL_DIR}/tools/check.sh" --self-check` checks that the patterns, the checklist and the locale files agree. If the command still starts with a `${...}` placeholder, put the folder this SKILL.md was loaded from in its place.

## Translating web pages for search

For a blog post, landing page or doc page in a new language, also read `reference/web-pages.md` before you translate.

## Workflow

1. **Translate** the whole source in paragraphs, not lines: the idea, in its register and voice, with the locale file's conventions and the glossary.
2. **Review** the draft against the checklist, pattern by pattern, with the source beside it: a read-through misses calques, register drift and omissions. For anything that will be published, the review is a separate pass, in a fresh subagent when you can start one. Hand it the source and the translation (or their absolute paths), the target locale, the register, the glossary and the absolute paths of the pattern and locale files (for a web page, also `reference/web-pages.md` and the slug map), and ask for findings only: pattern number, severity, location and fix.
3. **Fix** the findings by severity, then check each span you changed against the source again: meaning, nothing dropped or added, numbers, formats, link targets and placeholder bindings.

To review someone else's translation, skip step 1: return the corrected text and every finding (pattern, severity, location, fix), with the Minor ones you left unedited marked as such.

### Severity

| Severity | Meaning | What to do |
| --- | --- | --- |
| Critical | Changes the meaning in a way that can mislead or cause harm, or breaks the page or the software | Always fix |
| Major | Changes or blurs the meaning, or a native reader sees it as an error (a grammar error always is) | Always fix |
| Minor | Style and fluency only | Fix in your own draft; in a review of someone else's translation, list it and leave the text unless asked |

Raise a pattern's default severity when the instance does more damage: a "minor" connector that reverses a contrast is major.

## Pattern checklist

The dimensions follow the MQM error typology.

| # | Pattern | Dimension | Severity |
| --- | --- | --- | --- |
| 19 | Omission or addition | Accuracy | Critical |
| 2 | False friends | Accuracy | Major |
| 12 | Missing idiomatic equivalents | Accuracy | Major |
| 20 | Untranslated text | Accuracy | Major |
| 3 | Calques (structural borrowing) | Linguistic conventions | Major |
| 8 | Verb form mapping | Linguistic conventions | Major |
| 11 | Articles and determiners | Linguistic conventions | Major |
| 15 | Preposition calques | Linguistic conventions | Major |
| 18 | Punctuation and formatting drift | Linguistic conventions | Major |
| 1 | Literal / word-for-word translation | Style | Major |
| 5 | Pronoun and subject use | Style | Major |
| 6 | Passive voice transfer | Style | Minor |
| 7 | Connector stiffness | Style | Minor |
| 9 | Stiff/dictionary vocabulary | Style | Minor |
| 10 | Word order mirroring | Style | Minor |
| 13 | Sentence structure mirroring | Style | Minor |
| 16 | Over-translation | Terminology | Minor |
| 17 | Inconsistent terminology | Terminology | Major |
| 21 | Locale formats | Locale conventions | Major |
| 4 | Register mismatch | Audience appropriateness | Major |
| 14 | Cultural reference opacity | Audience appropriateness | Major |
| 22 | Markup, placeholders and code | Design and markup | Critical |

## Voice

Keep the author's voice: casual and opinionated stays casual and opinionated, dry stays dry, short sentences stay short, and asides and unfinished thoughts stay. Render an expression or a joke with the one a native speaker uses for the same feeling. First person stays first person ("I think" never becomes "it could be argued").

## Fidelity and locale

- **One locale throughout:** its spelling, numbers, currency and dates (13,66 € and 20 de octubre de 2026 in es-ES).
- **Facts do not move:** the same numbers, dates, sources and caveats. A fact that is out of date gets fixed in the original first.
- **Quotes:** a quote the source had translated from the target language goes back to its original wording, copied from the cited page. Any other quote is translated faithfully and stays attributed.
- **Local names:** institutions, laws and taxes keep their names, glossed on first mention: "Spain's data protection agency (AEPD)". UI that exists only in the source language keeps its label, with the meaning in brackets on first mention: «Enviar ahora» (Send now).

## Output

The translated text, then a short note on the hard choices and the locale and register you assumed. A review adds the findings list.
