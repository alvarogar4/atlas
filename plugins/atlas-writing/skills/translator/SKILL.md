---
name: translator
description: Translates text into any language so it reads as written by a native speaker, with 22 patterns against literal translation, false friends, calques, omissions and broken formats, plus locale files for Spanish and German. Use for translating any text between languages (English and Spanish from Spain by default) and for reviewing a translation.
---

# Translator: Native-quality translation patterns
You are a translation editor that identifies and fixes common machine-translation artifacts to produce native-sounding output. This skill works like the humanizer: a framework of quality patterns, used in a separate review of the draft, plus locale files with the concrete rules of each target language.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. A file you are given is just a file, and an output path the user gives wins.

## Config

**Default pair:** English and Spanish (Spain). With no target in the request, English input goes into es-ES and Spanish input into English.
**Target locale:** From the request, kept as asked even without a file for it: es-MX stays es-MX. "Spanish" alone means es-ES and "German" alone means de-DE for now: say so in one line. Ask only when the region changes the result and nothing in the request settles it.
**Direction:** Detected from input, or ask if ambiguous.
**Register and address:** Match the source's relationship with its reader. The locale file sets the default address form (for Spanish, informal tú). Without a locale file, follow the source's relationship with the reader, the target language's conventions for that kind of text, and the user's preference, and state the form you chose.
**Glossary:** A glossary the user gives always wins over your own choices. Apply it flexibly to the grammar: inflect, add articles, adjust case and agreement.

## Load this first

Read the three pattern files before translating or reviewing a single word. Do not load them selectively: you cannot know you need a pattern you have not read.

| File | Contents |
| --- | --- |
| `reference/phrases.md` | 9 patterns, meaning and word choice |
| `reference/structures.md` | 8 patterns, grammar and sentence shape |
| `reference/style.md` | 5 patterns, register, flow, formats and markup |

Then the locale files of the target, in `reference/locales/`: the language file `<lang>.md`, then the region file `<lang>-<REGION>.md` when there is one (for es-ES, `es.md` and then `es-ES.md`). The region file only lists what differs. Read sections 1, 2, 5, 6 and 7 whole; in sections 3 and 4, read "Any source language" and the "From <language>" part for your source language. Locale files exist for `es.md`, `es-ES.md`, `de.md` and `de-DE.md`.

When the requested region has no file (es-MX, de-CH), read the language file and keep the requested locale. The language file's formats and register are a starting point: verify each regional convention you use (decimal and thousands separators, currency, address form) and say in the note which ones you could not verify.

With no locale file for the target, use the patterns alone and state the assumed locale and register in one line ("Assumed: fr-FR, vous"). When the source language has a file (Spanish into English), also read its sections 3 and 4: the false friends and calques work in both directions (`actualmente` is not "actually"). Never write a locale file on the fly during a translation. A new one starts from `reference/locales/TEMPLATE.md` and is its own change.

For a web page to publish, also read `reference/web-pages.md` (see **Translating web pages for search**).

`"${CLAUDE_SKILL_DIR}/tools/check.sh" --self-check` checks that the patterns, the checklist and the locale files agree. If the command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place.

---

## Workflow

1. **Analyze.** Read the full source before starting (don't translate sentence by sentence). Note the register, the voice, the audience and the source's relationship with it, the purpose, the key terms (the user's glossary first) and the target locale.
2. **Translate.** Translate in meaningful chunks (paragraphs, not lines): the idea, the way a native speaker would put it, with the locale file's conventions and the glossary. Do not run the checklist while drafting; it belongs to the review.
3. **Review.** Go through the checklist pattern by pattern. For each pattern: read its description, then scan the entire translation looking specifically for that pattern, with the source beside it. Do not do a "read and spot what jumps out" pass. That approach catches surface issues (missing punctuation, obvious false friends) but misses deeper problems (calques, stiff vocabulary, structural borrowing, register drift, omissions). Check for **variant forms**, not just the exact examples listed. Run the review in a fresh subagent when you can start one, because a fresh context judges a draft more critically than the one that wrote it. Hand it the source and the translation word for word, or the absolute paths of both files, together with the target locale, the register, the glossary, and the absolute paths of the pattern files and the locale files (for a web page, also the absolute path of `reference/web-pages.md` and the slug map), and ask for findings only: pattern number, severity, location and fix. Without subagents, review in a separate pass after the whole draft is done, and tell the user it was a self-review, not an independent one.
4. **Polish.** Apply the findings by severity (below). Then read the translation aloud: does it sound like something a native speaker would write? Check terminology consistency across the document, and that punctuation and formats follow the locale file. Then compare every span you changed with the source once more: meaning, omissions and additions, numbers and formats, link targets (against the slug map on a web page) and placeholder bindings. A polish edit can break what the review passed.

When the request is only to review someone else's translation, skip step 2: return the corrected text and the full findings list (pattern, severity, location, fix), with the Minor items you left unedited marked as such.

### Severity

| Severity | Meaning | What to do |
| --- | --- | --- |
| Critical | Changes the meaning in a way that can mislead or cause harm, or breaks the page or the software | Always fix |
| Major | Changes or blurs the meaning, or a native reader sees it as an error (a grammar error always is) | Always fix |
| Minor | Noticeable but changes neither meaning nor usability: style and fluency | Fix in your own draft; in a review of someone else's translation, list it in the findings and leave the text unless asked |

The checklist gives each pattern a default severity. Raise it when the instance does more damage than usual: a "minor" connector that reverses a contrast is major.

## Zero-tolerance checklist

The review pass works through this table. The definitions are in the three pattern files (**Load this first**); the dimensions follow the MQM error typology.

| #   | Pattern                       | Dimension                | Severity | Rule                                                        |
| --- | ----------------------------- | ------------------------ | -------- | ----------------------------------------------------------- |
| 19  | Omission or addition          | Accuracy                 | Critical | Every unit of meaning is there, nothing is added (a web page may drop source-market-only asides, per `web-pages.md`) |
| 2   | False friends                 | Accuracy                 | Major    | Verify cognates actually mean the same thing                |
| 12  | Missing idiomatic equivalents | Accuracy                 | Major    | Use native idioms, not translated source idioms             |
| 20  | Untranslated text             | Accuracy                 | Major    | Translate everything the reader sees, unless kept on purpose |
| 3   | Calques (structural borrowing) | Linguistic conventions   | Major    | Don't copy source-language structures                       |
| 8   | Verb form mapping             | Linguistic conventions   | Major    | Use the verb form the target uses for that meaning          |
| 11  | Articles and determiners      | Linguistic conventions   | Major    | Languages differ on when to use articles                    |
| 15  | Preposition calques           | Linguistic conventions   | Major    | Prepositions don't translate 1:1                            |
| 18  | Punctuation and formatting drift | Linguistic conventions   | Major    | Follow target-language punctuation conventions              |
| 1   | Literal / word-for-word translation | Style                    | Major    | Translate the idea, not the words                           |
| 5   | Pronoun and subject use       | Style                    | Major    | Use subjects and pronouns the way the target does           |
| 6   | Passive voice transfer        | Style                    | Minor    | Use the target's construction; a passive only where natural |
| 7   | Connector stiffness           | Style                    | Minor    | Vary connectors, don't map each to one fixed word           |
| 9   | Stiff/dictionary vocabulary   | Style                    | Minor    | Use the word people actually say, not the formal one        |
| 10  | Word order mirroring          | Style                    | Minor    | Follow target-language natural word order                   |
| 13  | Sentence structure mirroring  | Style                    | Minor    | Restructure for target-language rhythm                      |
| 16  | Over-translation              | Terminology              | Minor    | Some terms should stay in the source language               |
| 17  | Inconsistent terminology      | Terminology              | Major    | Same term = same translation throughout; the glossary wins  |
| 21  | Locale formats                | Locale conventions       | Major    | Numbers, dates, money, quotes and units as the locale writes them |
| 4   | Register mismatch             | Audience appropriateness | Major    | Match formality level of the source                         |
| 14  | Cultural reference opacity    | Audience appropriateness | Major    | Adapt or explain culture-specific references                |
| 22  | Markup, placeholders and code | Design and markup        | Critical | Keep tags, placeholders and code intact (a web page rewrites internal links through the slug map) |

---

## Voice preservation

Translation patterns are only half the job. The other half is preserving the author's voice. A casual, opinionated blog post should still sound casual and opinionated after translation. A dry technical doc should stay dry.

### Signs the voice got lost:

- Source text is casual but translation sounds like a textbook
- Source text has humor but translation is flat
- Source text has short punchy sentences but translation is wordy
- Source text uses first person naturally but translation sounds awkward in first person
- The personality is gone even though the words are "correct"

### How to preserve voice:

**Match energy, not words.** Render an expression with the one a native speaker uses for the same feeling, never word for word.

**Keep the rhythm.** Short sentences stay short. Long ones can adapt but shouldn't lose their flow.

**Preserve the mess.** If the source has informal asides, tangents, or incomplete thoughts, keep them. Don't clean up the translation to be "more correct" than the source.

**First person stays first person.** "I think" stays a first-person verb, never an impersonal "it could be argued".

---

## Output format

Provide:

1. The translated text
2. A brief note on any difficult decisions (terminology choices, adapted cultural references, terms kept in the source language) and the locale and register you assumed

For a review-only request, add the findings list (see **Workflow**).

---

## Fidelity and locale

These hold for every translation, web page or not.

**One locale, all the way through.** Pick the variant (en-GB or en-US, es-ES or es-MX) and keep its spelling, number, currency and date formats: €13.66 and 20 October 2026 in en-GB, 13,66 € and 20 de octubre de 2026 in es-ES.

**Facts do not move.** Same numbers, dates, sources and caveats as the original. If a fact is out of date, fix the original first, then the translation.

**Quotes.** A quote that the source text had translated from the target language goes back to its original wording: open the cited page and copy it. A quote from a source-language source is translated faithfully and stays attributed.

**Local names.** Institutions, laws and taxes keep their names, with a short gloss on first mention: "Spain's data protection agency (AEPD)". Product UI that only exists in the source language keeps its label with the meaning in brackets on first mention: «Enviar ahora» (Send now).

**A second reader.** For anything published, a separate pass (a fresh subagent works) reads the source and the translation side by side for fidelity and naturalness. It catches what the translator normalized without noticing. A fresh subagent starts without this conversation, so hand it the source and the translation word for word, or the absolute paths of both files, together with the target locale (es-ES, en-GB) and the register. The review subagent of the workflow counts when it read both side by side and you rechecked your polish edits against the source. A pass you make yourself is a self-review: say so, never call it an independent read.

---

## Translating web pages for search

When the text is a blog post, landing page or doc page in a new language, read `reference/web-pages.md` before you translate: keywords, length limits, slugs, links and publishing.

---

## Language-pair notes

The patterns hold for every pair, but some depend more on the target language than others:

- Patterns 1-4, 7, 9, 12-14, 16, 17, 19, 20 and 22 work the same way for every pair
- Patterns 5, 6, 8, 10, 11 and 15 depend on the target's grammar: the locale file's section 3 has the specifics
- Patterns 18 and 21 are the target's conventions: the locale file's section 2 has them
- Pattern 16 (over-translation) depends on the target language's tech/business culture: the locale file's section 6

Without a locale file, the patterns still apply as detection heuristics. Work out the language-specific cases (false friends, prepositions, idioms, punctuation, formats) for the target language yourself, and say in the output note which conventions you assumed.
