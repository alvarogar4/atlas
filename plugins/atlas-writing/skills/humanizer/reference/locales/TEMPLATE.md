# Locale file template

A locale file adapts the 43 patterns to one language and region. Name it with the locale code (`es-ES.md`, `de-DE.md`, `fr-FR.md`) and give it these level-two headings, in this order and with these exact words. `tools/lint.sh --self-check` checks the headings and every pattern number the file cites. Keep the file under about 900 words: it is read on top of the four pattern files.

A new locale file is loaded only once `SKILL.md` names it in its "Load this first" section: add it there.

Write the language's own words and phrases in backticks, and the before/after examples as `>` lines, so the repo's style check does not read them as English prose.

## When to load

One or two lines: load the file for text written in this language, whatever the source, including a translation. Say how it relates to nearby locales of the same language, if any.

## How the patterns apply

A table with the pattern number in the first column and what changes in this language in the second: the pattern applies differently, does not apply, or needs a local form. List only the patterns that change; every other pattern applies as written. Cite a pattern only in that first column or as "pattern N", with N from 1 to 43. Always cover pattern 13 (dashes) and pattern 18 (quotes), and say what the linter allows and blocks: it blocks the em dash U+2014 and the curly quotes U+2018, U+2019, U+201C and U+201D in every language, except the closing mark of a German pair on one line (U+201E then U+201C, U+201A then U+2018), and its phrase rules are English only.

## Local AI tells

Openers, connectors, filler, inflated vocabulary and stock phrases that read as machine-written in this language, each with a natural alternative, as a table. Add the calques from English that AI text in this language shows. Mark any tell no source confirms.

## Typography and punctuation

Quotation marks, other punctuation the language has, decimal and thousands separators, dates, times, percentages and currency, capitalization in titles, and spacing.

## Register

The default form of address by context (formal and informal "you"), and when to switch.

## Examples

Three to five invented before/after pairs as `>` lines, each tagged with the patterns or tells it fixes. Never quote a real person, client or note: the repo is public.

## Sources

Each source with its link and the date you checked it. Separate what you opened from what you saw only in a search result, and list what you could not verify.
