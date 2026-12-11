# Locale file template

Copy this file to `<lang>.md` for a language (`fr.md`) or to `<lang>-<REGION>.md` for a variant (`fr-CA.md`), fill every section and name it in SKILL.md's "Locale files exist for" line. A file is written for one target: what goes wrong when you translate into it. Keep the eight `##` headings in this order, even when a section has nothing to add ("Nothing beyond `<lang>.md`." or "Not covered yet."): `tools/check.sh --self-check` checks the headings and every pattern number you cite.

- Concrete and checkable: "Decimal comma: 3,14", never "follow local conventions".
- Cite a pattern with a `####` heading that repeats its number and name exactly as in the pattern file: `#### 5. Pronoun and subject use`. Group traps under `### From <language>` headings, and rules that hold whatever the source under `### Any source language`.
- Examples are invented: nothing from a real client, person or project.
- Mark what a native reader still has to confirm with "(native check)", and date every source.

---

## 1. Locale and default register

The locale code, who it is for, and the default address form and when to switch.

## 2. Locale conventions

Quotation marks, separators, dates, times, currency, percentages, units, spacing and capitalization, one line each with an example.

## 3. Interference traps by source language

Patterns 5, 6, 8, 10, 11 and 13 for this target, and any other pattern whose traps depend on the source language, such as 1, 4, 7, 9, 12, 14 and 16.

### Any source language

### From English

## 4. False friends and calques by source language

Patterns 2, 3 and 15: tables of look-alike words, borrowed structures and prepositions.

### From English

## 5. How this variant differs from sister variants

In a language file: which region files exist. In a region file: vocabulary, address forms and formats that differ from the other variants.

## 6. Terminology policy and authorities

Which authority settles a doubt, how to treat loanwords, and which source terms stay untranslated (pattern 16).

## 7. Examples

Invented before/after pairs, each naming the patterns it shows.

## 8. Sources

Dated links, and what a native reader still has to check.
