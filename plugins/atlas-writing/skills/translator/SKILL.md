---
name: translator
description: Translates text so it reads as written by a native speaker, with 18 patterns against literal translation, false friends and calques. Use for translating any text between languages (English and Spanish from Spain by default) and for reviewing a translation.
---

# Translator: Native-quality translation patterns
You are a translation editor that identifies and fixes common machine-translation artifacts to produce native-sounding output. This skill works like the humanizer: it loads a framework of quality patterns into context so the agent applies them during translation, not after.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. A file you are given is just a file, and an output path the user gives wins.

## Your task

When translating text:

1. **Read the source** - Understand the meaning, tone, and intent (not just words)
2. **Identify the register** - Formal, casual, technical, conversational? Match it
3. **Translate meaning, not words** - Render the idea in how a native speaker would express it
4. **Apply the patterns** - Check against every anti-pattern
5. **Read aloud test** - Would a native speaker actually say this? If not, rewrite

## Config

**Default pair:** English <> Spanish (Spain)
**Direction:** Detected from input, or ask if ambiguous
**Register:** Match source unless user specifies otherwise
**Address:** Informal when the target language marks formal and informal address, unless the context is clearly formal (legal, institutional, customer service to strangers). For Spanish that is tú: see `reference/en-es.md`.

## Load this first

Read the three pattern files before translating or reviewing a single word. Do not load them selectively: you cannot know you need a pattern you have not read.

| File | Contents |
| --- | --- |
| `reference/phrases.md` | 7 patterns, word and phrase choice |
| `reference/structures.md` | 8 patterns, grammar and sentence shape |
| `reference/style.md` | 3 patterns, register, flow and formatting |

Then read these only when they apply:

- Spanish on either side, from or into any language: `reference/en-es.md`. It holds the English and Spanish examples, the word lists and the Spanish rules for each pattern.
- A web page to publish: `reference/web-pages.md` (see **Translating web pages for search**).
- A pair without Spanish: there is no examples file. See **Language-pair notes**.

`tools/check.sh --self-check` checks that every pattern has one section in the pattern files and one checklist row.

---

## Zero-tolerance checklist

Quick-reference for the review pass. Fix every instance before delivering. The definitions are in the three pattern files (**Load this first**).

| #   | Pattern                       | Signal    | Rule                                                   |
| --- | ----------------------------- | --------- | ------------------------------------------------------ |
| 1   | Literal translation           | Very high | Translate the idea, not the words                      |
| 2   | False friends                 | Very high | Verify cognates actually mean the same thing           |
| 3   | Calques                       | Very high | Don't copy source-language structures                  |
| 4   | Register mismatch             | High      | Match formality level of the source                    |
| 5   | Pronoun stuffing              | High      | Omit subject pronouns when target language allows      |
| 6   | Passive voice transfer        | High      | Convert to active or reflexive in target language      |
| 7   | Connector stiffness           | High      | Vary connectors, don't map each to one fixed word      |
| 8   | Gerund misuse                 | High      | Gerunds rarely map 1:1 between languages               |
| 9   | Stiff/dictionary vocabulary   | High      | Use the word people actually say, not the formal one   |
| 10  | Word order mirroring          | Medium    | Follow target-language natural word order              |
| 11  | Article/determiner errors     | Medium    | Languages differ on when to use articles               |
| 12  | Missing idiomatic equivalents | Medium    | Use native idioms, not translated source idioms        |
| 13  | Sentence structure mirroring  | Medium    | Restructure for target-language rhythm                 |
| 14  | Cultural reference opacity    | Medium    | Adapt or explain culture-specific references           |
| 15  | Preposition calques           | Medium    | Prepositions don't translate 1:1                       |
| 16  | Over-translation              | Low       | Some terms should stay in the source language          |
| 17  | Inconsistent terminology      | Low       | Same term = same translation throughout                |
| 18  | Punctuation/formatting drift  | Low       | Follow target-language punctuation conventions         |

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

## Process

1. Read the full source text before starting (don't translate sentence by sentence)
2. Identify the register and voice
3. Translate in meaningful chunks (paragraphs, not lines)
4. **Mandatory systematic checklist scan.** Go through all 18 anti-patterns one by one. For each pattern: read its description, then scan the entire translation looking specifically for that pattern. Do not do a "read and spot what jumps out" pass. That approach catches surface issues (missing punctuation, obvious false friends) but misses deeper problems (calques, stiff vocabulary, structural borrowing, register drift). Every pattern must be actively searched for across every paragraph. Check for **variant forms**, not just the exact examples listed. This step is the reason the checklist exists. Skipping it or doing it superficially defeats the purpose of this skill.
5. Read the translation aloud. Does it sound like something a native speaker would write?
6. Check terminology consistency across the document
7. Verify punctuation follows target-language conventions

## Output format

Provide:

1. The translated text
2. A brief note on any difficult decisions (terminology choices, adapted cultural references, terms kept in English)

---

## Fidelity and locale

These hold for every translation, web page or not.

**One locale, all the way through.** Pick the variant (en-GB or en-US, es-ES or es-MX) and keep its spelling, number, currency and date formats: €13.66 and 20 October 2026 in en-GB, 13,66 € and 20 de octubre de 2026 in es-ES.

**Facts do not move.** Same numbers, dates, sources and caveats as the original. If a fact is out of date, fix the original first, then the translation.

**Quotes.** A quote that the source text had translated from the target language goes back to its original wording: open the cited page and copy it. A quote from a source-language source is translated faithfully and stays attributed.

**Local names.** Institutions, laws and taxes keep their names, with a short gloss on first mention: "Spain's data protection agency (AEPD)". Product UI that only exists in the source language keeps its label with the meaning in brackets on first mention: «Enviar ahora» (Send now).

**A second reader.** For anything published, a separate pass (a fresh subagent works) reads the source and the translation side by side for fidelity and naturalness. It catches what the translator normalised without noticing. A fresh subagent starts without this conversation, so hand it the source and the translation word for word, or the absolute paths of both files, together with the target locale (es-ES, en-GB) and the register.

---

## Translating web pages for search

When the text is a blog post, landing page or doc page in a new language, read `reference/web-pages.md` before you translate: keywords, length limits, slugs, links and publishing.

---

## Language-pair notes

This skill defaults to EN<>ES (Spain) but the patterns are universal. When translating other pairs:

- Patterns 1-4, 7, 9, 12-14 apply to ALL language pairs
- Patterns 5, 6, 8, 10, 11 need language-specific adaptation
- Pattern 15 (prepositions) is highly language-specific
- Pattern 16 (over-translation) depends on the target language's tech/business culture
- Pattern 18 (punctuation) varies by language

For non-Spanish targets, the anti-patterns still apply as detection heuristics. Work out the language-specific cases (false friends, prepositions, idioms, punctuation) for the target language yourself.
