# Locale file template

A locale file adapts the 43 patterns to one language and region. Name it with the locale code (`fr-FR.md`) and give it these level-two headings, in this order and with these exact words: `tools/lint.sh --self-check` checks the headings and every pattern number the file cites. Keep it under about 900 words, since it is read on top of the four pattern files, and name it in the "Load this first" section of `SKILL.md`, or it is never loaded.

Write the language's own words in backticks and the before/after examples as `>` lines, so the repo's style check does not read them as English prose.

## When to load

One or two lines: the readers the file is for, and how it relates to nearby locales of the same language.

## How the patterns apply

A table: the pattern number, then what changes in this language. List only the patterns that change. Cite a pattern only in that first column or as "pattern N". Always cover pattern 13 (dashes) and pattern 18 (quotes), and say what the linter allows and blocks: it blocks the em dash U+2014 and the curly quotes U+2018, U+2019, U+201C and U+201D in every language, except the closing mark of a German pair on one line (U+201E then U+201C, U+201A then U+2018), and its phrase rules are English only.

## Local AI tells

Openers, connectors, filler, inflated vocabulary, stock phrases and calques from English that read as machine-written in this language, each with a natural alternative, as a table.

## Typography and punctuation

Quotation marks, other punctuation, decimal and thousands separators, dates, times, percentages, currency, capitalization and spacing.

## Register

The default form of address by context, and when to switch.

## Examples

Invented before/after pairs as `>` lines, each tagged with what it fixes. Never quote a real person, client or note: the repo is public.

## Sources

Each source with its link and the date you checked it, what you only saw in a search result, and what you could not verify.
