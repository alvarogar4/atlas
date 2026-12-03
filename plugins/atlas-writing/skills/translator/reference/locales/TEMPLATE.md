# Locale file template

Copy this file to `<lang>.md` for a language (for example `fr.md`), or to `<lang>-<REGION>.md` for a variant (for example `fr-CA.md`), and fill every section. A file is written for one target: what goes wrong when you translate into this language or variant. Keep the eight `##` headings, in this order, even when a section has nothing to add: write "Nothing beyond `<lang>.md`." or "Not covered yet." `tools/check.sh --self-check` checks the headings and every pattern number you cite.

Rules for the content:

- Concrete and checkable. "Decimal comma: 3,14" works; "follow local conventions" gets over-applied. Leave out what you cannot state precisely.
- Cite a pattern with a `####` heading that repeats its number and name exactly as in the pattern files: `#### 5. Pronoun and subject use`.
- Group traps by source language under `### From <language>` headings, and rules that hold whatever the source under `### Any source language`.
- Examples are invented. Nothing from a real client, person or project.
- Mark anything a native reader still has to confirm with "(native check)".
- Date every source.

---

## 1. Locale and default register

The locale code, who it is for, and the default address form (informal or formal second person, and when to switch).

## 2. Locale conventions

Quotation marks, decimal and thousands separators, dates, times, currency, percentages and units, spacing around punctuation, capitalization. One line each, with an example.

## 3. Interference traps by source language

The specifics of patterns 5, 6, 8, 10, 11 and 13 for this target, each under a `####` pattern heading.

### Any source language

### From English

## 4. False friends and calques by source language

Patterns 2, 3 and 15: tables of look-alike words, borrowed structures and prepositions.

### From English

## 5. How this variant differs from sister variants

In a language file: which region files exist and what they cover. In a region file: vocabulary, address forms and formats that differ from the other variants.

## 6. Terminology policy and authorities

Which authority settles a doubt (academy, dictionary, standard), how to treat loanwords, and which source terms usually stay untranslated (pattern 16).

## 7. Examples

Three to five invented before/after pairs, each naming the patterns it shows.

## 8. Sources

Dated links, and what a native reader still has to check.
