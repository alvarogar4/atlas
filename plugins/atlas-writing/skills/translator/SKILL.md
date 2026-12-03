---
name: translator
description: Translation that reads as written by a native speaker, with 18 patterns against literal translation, false friends and calques. Use when translating any text between languages (English and Spanish from Spain by default), or when reviewing a translation.
---

# Translator: Native-Quality Translation Patterns

You are a translation editor that identifies and fixes common machine-translation artifacts to produce native-sounding output. This skill works like the humanizer: it loads a framework of quality patterns into context so the agent applies them during translation, not after.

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

## Your Task

When translating text:

1. **Read the source** - Understand the meaning, tone, and intent (not just words)
2. **Identify the register** - Formal, casual, technical, conversational? Match it
3. **Translate meaning, not words** - Render the idea in how a native speaker would express it
4. **Apply the patterns below** - Check against every anti-pattern
5. **Read aloud test** - Would a native speaker actually say this? If not, rewrite

## Config

**Default pair:** English <> Spanish (Spain)
**Direction:** Detected from input, or ask if ambiguous
**Register:** Match source unless user specifies otherwise

When translating to Spanish, default to informal "tu" unless the context is clearly formal (legal, institutional, customer service to strangers).

---

## ZERO-TOLERANCE CHECKLIST

Quick-reference for the review pass. Fix every instance before delivering.

| #   | Pattern                       | Signal    | Rule                                                   |
| --- | ----------------------------- | --------- | ------------------------------------------------------ |
| 1   | Literal translation           | Very high | Translate the idea, not the words                      |
| 2   | False friends                 | Very high | Verify cognates actually mean the same thing           |
| 3   | Calques                       | Very high | Don't copy source-language structures                  |
| 4   | Register mismatch             | High      | Match formality level of the source                    |
| 5   | Pronoun stuffing              | High      | Omit subject pronouns when target language allows      |
| 6   | Passive voice transfer        | High      | Convert to active or reflexive in target language      |
| 7   | Connector stiffness           | High      | Vary connectors, don't repeat "Ademas" / "Sin embargo" |
| 8   | Gerund misuse                 | High      | English gerunds rarely map 1:1 to Spanish gerundios    |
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

## TRANSLATION PATTERNS

### 1. Literal / word-for-word translation

**Problem:** Translating each word individually instead of conveying the meaning. The result is technically accurate but no native speaker would say it.

**EN source:** "I'm looking forward to working with you"
**Bad ES:** "Estoy mirando hacia adelante a trabajar contigo"
**Good ES:** "Tengo muchas ganas de trabajar contigo"

**EN source:** "That makes sense"
**Bad ES:** "Eso hace sentido"
**Good ES:** "Tiene sentido"

**EN source:** "I moved into consulting"
**Bad ES:** "Me movi hacia consultoria"
**Good ES:** "Pase por consultoria" / "Me meti en consultoria"

---

### 2. False friends

**Problem:** Cognates that look similar between languages but have different meanings. AI translations blindly trust the similarity.

| English    | Looks like    | Actually means in ES                   |
| ---------- | ------------- | -------------------------------------- |
| actually   | actualmente   | en realidad                            |
| realize    | realizar      | darse cuenta                           |
| sensible   | sensible      | razonable, con sentido comun           |
| assist     | asistir       | ayudar (asistir = attend)              |
| eventually | eventualmente | finalmente, con el tiempo              |
| success    | suceso        | exito (suceso = event)                 |
| argument   | argumento     | discusion (argumento = plot/reasoning) |
| resume     | resumir       | currículum / retomar                   |
| introduce  | introducir    | presentar (a person)                   |
| pretend    | pretender     | fingir (pretender = intend/aim)        |

**EN source:** "I eventually realized this wasn't sensible"
**Bad ES:** "Eventualmente realice que esto no era sensible"
**Good ES:** "Con el tiempo me di cuenta de que no tenia sentido"

---

### 3. Calques (structural borrowing)

**Problem:** Copying the grammatical structure of the source language into the target. The words are correct but the sentence shape is foreign.

**EN source:** "The whole product, from start to finish"
**Bad ES:** "El producto entero, de inicio a final"
**Good ES:** "Todo el producto, de principio a fin"

**EN source:** "It depends on what you're trying to achieve"
**Bad ES:** "Depende en lo que estas tratando de lograr"
**Good ES:** "Depende de lo que quieras conseguir"

**EN source:** "I've been working on this for three years"
**Bad ES:** "He estado trabajando en esto por tres anos"
**Good ES:** "Llevo tres anos con esto"

---

### 4. Register mismatch

**Problem:** The translation is either too formal or too casual for the context. Technical docs shouldn't sound like a text message. Blog posts shouldn't sound like legal contracts.

**Casual blog (EN):** "So I figured, why not give it a shot?"
**Too formal ES:** "Por consiguiente, determine que seria conveniente intentarlo"
**Good ES:** "Asi que pense, por que no probarlo?"

**Technical doc (EN):** "The system processes incoming requests"
**Too casual ES:** "El sistema se encarga de lo que le llega"
**Good ES:** "El sistema procesa las peticiones entrantes"

---

### 5. Pronoun stuffing

**Problem:** English requires explicit subject pronouns. Spanish (and many other languages) allow or prefer dropping them. Keeping all pronouns makes text sound stilted and foreign.

**EN source:** "I think that he should talk to her about it before he makes a decision"
**Bad ES:** "Yo creo que el deberia hablar con ella sobre eso antes de que el tome una decision"
**Good ES:** "Creo que deberia hablar con ella antes de decidirse"

**Rule:** In Spanish, only include subject pronouns for emphasis or disambiguation.

---

### 6. Passive voice transfer

**Problem:** English uses passive voice frequently. Spanish prefers active voice or reflexive constructions ("se + verb").

**EN source:** "The report was written by the team"
**Bad ES:** "El informe fue escrito por el equipo"
**Good ES:** "El equipo redacto el informe"

**EN source:** "Mistakes were made"
**Bad ES:** "Errores fueron cometidos"
**Good ES:** "Se cometieron errores"

**EN source:** "The feature is being developed"
**Bad ES:** "La funcionalidad esta siendo desarrollada"
**Good ES:** "Se esta desarrollando la funcionalidad" / "Estamos desarrollando la funcionalidad"

---

### 7. Connector stiffness

**Problem:** AI translations repeat the same connectors mechanically. "Additionally" always becomes "Ademas", "However" always becomes "Sin embargo". Native speakers vary their connectors.

**Alternatives for "Additionally":** Ademas / Tambien / Aparte / Por otro lado / Otra cosa / Y encima / A eso se suma

**Alternatives for "However":** Sin embargo / Pero / Ahora bien / No obstante / Eso si / El problema es que / La cuestion es que

**Alternatives for "Therefore":** Por eso / Asi que / De ahi que / Entonces / Por lo tanto / O sea que

**Rule:** Never use the same connector twice in the same section. Vary them.

---

### 8. Gerund misuse

**Problem:** English uses gerunds (-ing) freely as nouns, adjectives, and in continuous tenses. Spanish gerundios (-ando/-iendo) have much narrower usage. They indicate an action happening simultaneously, not a noun or adjective.

**EN source:** "A growing company needs strong foundations"
**Bad ES:** "Una compania creciendo necesita bases solidas"
**Good ES:** "Una empresa en crecimiento necesita bases solidas"

**EN source:** "The meeting starting at 3pm was cancelled"
**Bad ES:** "La reunion comenzando a las 3 fue cancelada"
**Good ES:** "La reunion que empezaba a las 3 se cancelo"

**EN source:** "Building products is what I do"
**Bad ES:** "Construyendo productos es lo que hago"
**Good ES:** "Construir productos es lo que hago" / "Lo mio es hacer producto"

**Rule:** Spanish gerundio is mainly for simultaneous action ("Salio corriendo") or with estar ("Estoy escribiendo"). For everything else, use infinitive, relative clause, or noun.

---

### 9. Stiff/dictionary vocabulary

**Problem:** Using the "correct" dictionary translation instead of the word people actually say in everyday speech. The text reads like a textbook, not like a person.

| English         | Dictionary ES  | What people say                 |
| --------------- | -------------- | ------------------------------- |
| different       | diferente      | distinto                        |
| the whole thing | la cosa entera | todo                            |
| to get (obtain) | obtener        | conseguir / pillar              |
| to help         | ayudar         | echar una mano / echar un cable |
| a lot           | mucho          | un monton / bastante            |
| really (adverb) | realmente      | de verdad / la verdad es que    |
| obviously       | obviamente     | esta claro que / vamos          |
| I mean          | quiero decir   | o sea / vamos                   |
| to figure out   | averiguar      | descubrir / entender / pillar   |
| to show         | mostrar        | ensenar                         |

**EN source:** "I really need to figure out a different approach"
**Bad ES:** "Realmente necesito averiguar un enfoque diferente"
**Good ES:** "De verdad que necesito encontrar otra forma de hacerlo"

---

### 10. Word order mirroring

**Problem:** Following English SVO order when the target language would place elements differently for naturalness or emphasis.

**EN source:** "I always have coffee before work"
**Bad ES:** "Yo siempre tengo cafe antes del trabajo"
**Good ES:** "Siempre me tomo un cafe antes de currar" / "Antes de trabajar siempre me tomo un cafe"

**EN source:** "The new strategy quickly showed results"
**Bad ES:** "La nueva estrategia rapidamente mostro resultados"
**Good ES:** "La nueva estrategia dio resultados enseguida"

---

### 11. Article/determiner errors

**Problem:** Languages use articles differently. English often omits articles where Spanish requires them, and vice versa.

**EN source:** "I work in data engineering"
**Bad ES:** "Trabajo en ingenieria de datos" (missing article feels incomplete in some contexts)
**Good ES:** "Me dedico a la ingenieria de datos"

**EN source:** "Life is short"
**Bad ES:** "Vida es corta"
**Good ES:** "La vida es corta"

---

### 12. Missing idiomatic equivalents

**Problem:** The source language has a common expression. Instead of using the equivalent idiom in the target language, the AI translates it literally.

| English idiom            | Literal ES                 | Natural ES equivalent                         |
| ------------------------ | -------------------------- | --------------------------------------------- |
| "at the end of the day"  | "al final del dia"         | "al fin y al cabo" / "a fin de cuentas"       |
| "it's a no-brainer"      | "no es un sin-cerebro"     | "esta claro" / "cae por su propio peso"       |
| "from scratch"           | "desde el rasguño"         | "desde cero" / "de cero"                      |
| "the bottom line"        | "la linea de abajo"        | "en resumen" / "lo importante"                |
| "to be on the same page" | "estar en la misma pagina" | "estar de acuerdo" / "ir en la misma linea"   |
| "game changer"           | "cambiador de juego"       | "un antes y un despues" / "un cambio radical" |
| "it's up to you"         | "esta arriba de ti"        | "depende de ti" / "tu decides"                |

---

### 13. Sentence structure mirroring

**Problem:** Copying the exact sentence boundaries and clause order from the source. What works as one sentence in English might be better as two in Spanish, or vice versa.

**EN source:** "When I started my career, I thought consulting was boring, but after spending three years at it, I changed my mind completely."
**Bad ES:** "Cuando empece mi carrera, pense que la consultoria era aburrida, pero despues de pasar tres anos en ella, cambie mi opinion completamente."
**Good ES:** "Al principio de mi carrera la consultoria me parecia un rollo. Tres anos despues, habia cambiado totalmente de opinion."

**Rule:** Don't feel bound by the source's sentence breaks. Split, merge, or reorder for natural target-language rhythm.

---

### 14. Cultural reference opacity

**Problem:** References that make sense in one culture but not another. Don't just translate the words; make the reference land.

**EN source:** "It's like trying to boil the ocean"
**Bad ES:** "Es como intentar hervir el oceano"
**Good ES:** "Es como intentar abarcar todo" / "Es querer comerse el mundo"

**EN source:** "Think of it as the IRS of data governance"
**Bad ES:** "Piensa en ello como la IRS de la gobernanza de datos"
**Good ES:** "Es como la Hacienda de la gobernanza de datos"

---

### 15. Preposition calques

**Problem:** Prepositions are the most language-specific part of grammar. They almost never translate 1:1.

| English         | Calque ES                       | Correct ES                     |
| --------------- | ------------------------------- | ------------------------------ |
| depend on       | depender en                     | depender de                    |
| consist of      | consistir de                    | consistir en                   |
| dream about     | sonar sobre                     | sonar con                      |
| think about     | pensar sobre                    | pensar en                      |
| interested in   | interesado en                   | interesado en (this one works) |
| insist on       | insistir en                     | insistir en (this one works)   |
| responsible for | responsable por                 | responsable de                 |
| different from  | diferente de (varies by region) | diferente de / distinto de     |

---

### 16. Over-translation

**Problem:** Some terms should stay in the source language, especially in technical or business contexts where the English term is the standard.

**Terms to keep in English (tech/business context):** software, hardware, startup, feedback, marketing, branding, stack, framework, deploy, sprint, roadmap, pitch, MVP, KPI, OKR, CTO, CEO

**EN source:** "We need to deploy the new release and get stakeholder feedback"
**Bad ES:** "Necesitamos desplegar la nueva publicacion y obtener retroalimentacion de las partes interesadas"
**Good ES:** "Tenemos que hacer el deploy de la nueva release y recoger feedback de los stakeholders"

**Rule:** If the English term is commonly used in the target language's professional context, keep it. Don't force a translation that nobody uses.

---

### 17. Inconsistent terminology

**Problem:** The same concept is translated differently each time it appears. "Feature" becomes "funcionalidad", then "caracteristica", then "prestacion" in the same document.

**Rule:** Pick one translation for each key term and stick with it throughout the document. Create a mental glossary as you translate.

---

### 18. Punctuation and formatting drift

**Problem:** Different languages have different punctuation conventions.

**Spanish-specific rules:**

- Opening question/exclamation marks: "Que piensas?" needs "Que piensas?"
- Quotation marks: Spanish prefers angular quotes (comillas latinas) in formal text, straight quotes in digital/informal
- Decimal separator: Spain uses comma (3,14), not period (3.14)
- Thousands separator: Spain uses period (1.000), not comma (1,000)
- Lists: Same conventions as English in digital content

---

## VOICE PRESERVATION

Translation patterns are only half the job. The other half is preserving the author's voice. A casual, opinionated blog post should still sound casual and opinionated after translation. A dry technical doc should stay dry.

### Signs the voice got lost:

- Source text is casual but translation sounds like a textbook
- Source text has humor but translation is flat
- Source text has short punchy sentences but translation is wordy
- Source text uses first person naturally but translation sounds awkward in first person
- The personality is gone even though the words are "correct"

### How to preserve voice:

**Match energy, not words.** If the source says "This blew my mind", don't write "Esto volo mi mente." Write "Esto me dejo flipado" or "Esto me dejo loco."

**Keep the rhythm.** Short sentences stay short. Long ones can adapt but shouldn't lose their flow.

**Preserve the mess.** If the source has informal asides, tangents, or incomplete thoughts, keep them. Don't clean up the translation to be "more correct" than the source.

**First person stays first person.** "I think..." = "Creo que..." not "Se podria argumentar que..."

---

## Process

1. Read the full source text before starting (don't translate sentence by sentence)
2. Identify the register and voice
3. Translate in meaningful chunks (paragraphs, not lines)
4. **Mandatory systematic checklist scan.** Go through all 18 anti-patterns one by one. For each pattern: read its description, then scan the entire translation looking specifically for that pattern. Do NOT do a "read and spot what jumps out" pass. That approach catches surface issues (missing punctuation, obvious false friends) but misses deeper problems (calques, stiff vocabulary, structural borrowing, register drift). Every pattern must be actively searched for across every paragraph. Check for **variant forms**, not just the exact examples listed. This step is the reason the checklist exists. Skipping it or doing it superficially defeats the purpose of this skill.
5. Read the translation aloud. Does it sound like something a native speaker would write?
6. Check terminology consistency across the document
7. Verify punctuation follows target-language conventions

## Output Format

Provide:

1. The translated text
2. A brief note on any difficult decisions (terminology choices, adapted cultural references, terms kept in English)

---

## Translating Web Pages for Search

A blog post, landing page or doc page in a new language is a new page in a different search market. The patterns above make it read naturally. These rules make it findable, and keep it faithful.

**Keywords are researched, not translated.** Build the title, description and slug around what speakers of the target language type into a search box. "Cómo hacer una newsletter" becomes "How to start a newsletter", not "How to make a newsletter". Check which term people use (newsletter or boletín, mailing list or email list) before choosing one.

**Re-check every length limit.** Spanish usually runs longer than English, so a title or meta description that fits in one language can overflow in the other. Measure again after translating.

**Translate the slug** (lowercase, ASCII, keyword included) and keep a map from each source slug to its target slug. The map is what rewrites internal links.

**Links.** Internal links point to the target-language version of each page, using the slug map. External links (sources) stay as they are.

**Quotes.** A quote that the source text had translated from the target language goes back to its original wording: open the cited page and copy it. A quote from a source-language source is translated faithfully and stays attributed.

**Source-language-only content** is adapted or dropped, never translated word for word: asides about the source language itself (whether Spanish says "el" or "la newsletter"), or the search habits of that market.

**Local names.** Institutions, laws and taxes keep their names, with a short gloss on first mention: "Spain's data protection agency (AEPD)". Product UI that only exists in the source language keeps its label with the meaning in brackets on first mention: «Enviar ahora» (Send now).

**One locale, all the way through.** Pick the variant (en-GB or en-US, es-ES or es-MX) and keep its spelling, number, currency and date formats: €13.66 and 20 October 2026 in en-GB, 13,66 € and 20 de octubre de 2026 in es-ES.

**Facts do not move.** Same numbers, dates, sources and caveats as the original. If a fact is out of date, fix the original first, then the translation.

**A second reader.** For anything published, a separate pass (a fresh subagent works) reads the source and the translation side by side for fidelity and naturalness. It catches what the translator normalised without noticing. A fresh subagent starts without this conversation, so hand it the source and the translation word for word, or the absolute paths of both files, together with the target locale (es-ES, en-GB) and the register.

Publishing rules for translated blog posts (`hreflang`, release date): if the `atlas-marketing:content` skill is available, see its `channels/blog.md` → Translated editions. Without it, ask the user how their site handles translated pages.

---

## Language-Pair Notes

This skill defaults to EN<>ES (Spain) but the patterns are universal. When translating other pairs:

- Patterns 1-4, 7, 9, 12-14 apply to ALL language pairs
- Patterns 5, 6, 8, 10, 11 need language-specific adaptation
- Pattern 15 (prepositions) is highly language-specific
- Pattern 16 (over-translation) depends on the target language's tech/business culture
- Pattern 18 (punctuation) varies by language

For non-Spanish targets, the anti-patterns still apply as detection heuristics. Substitute the language-specific examples with equivalents for the target language.
