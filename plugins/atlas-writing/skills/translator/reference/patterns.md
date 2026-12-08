# Translation patterns

The 22 patterns the review scans for. Scan for variant forms, not only the case described. The target's locale files hold the language-specific cases.

### 1. Literal / word-for-word translation
Each word translated on its own: accurate, and nothing a native speaker would say. Translate the idea, not the words.

### 2. False friends
Cognates that look alike and mean different things. Check that a cognate means the same before you trust it.

### 3. Calques (structural borrowing)
The source language's grammatical structure copied into the target: correct words in a foreign sentence shape. Rebuild the sentence the way the target builds it.

### 4. Register mismatch
Too formal or too casual for the context: technical docs that sound like a text message, a blog post that sounds like a contract. Match the source's level of formality.

### 5. Pronoun and subject use
Languages differ on when a subject or pronoun has to be explicit. Some need one in every clause; others drop it because the verb already carries the person; others use a generic subject ("one", an impersonal form) where the source says "you". Copied pronouns sound stilted and foreign.

**Rule:** include a subject pronoun only where the target needs it: for emphasis, for disambiguation, or because its grammar requires one. Use the target's own generic subject.

### 6. Passive voice transfer
Languages use the passive at different rates and in different forms. Every source passive copied into a language that prefers an active verb, a reflexive or an impersonal form reads as translated.

**Rule:** use the construction the target uses for that meaning: an active verb, its own impersonal or reflexive form, or a passive where natives would use one.

### 7. Connector stiffness
Each source connector mapped to one fixed target connector and repeated mechanically. Never use the same connector twice in a section: vary them, as native speakers do.

### 8. Verb form mapping
Gerunds, participles, progressive and continuous forms do different jobs in different languages. A source form mapped onto the look-alike target form, where the target uses it more narrowly, gives sentences that are wrong or stiff.

**Rule:** keep the target's own gerund, participle or progressive where it uses one naturally for that meaning. Elsewhere use the form that does the same job: an infinitive, a relative clause, a noun or a finite verb.

### 9. Stiff/dictionary vocabulary
The "correct" dictionary word where people say another one. The text reads like a textbook, not like a person. Use the word people say.

### 10. Word order mirroring
The source's word order kept where the target would place elements differently for naturalness or emphasis. Follow the target's natural order.

### 11. Articles and determiners
Languages use articles and determiners differently: one omits an article where another requires it, some mark definiteness another way, some have no articles. Use them as the target does.

### 12. Missing idiomatic equivalents
A common source expression translated literally where the target has its own idiom. Use the native idiom.

### 13. Sentence structure mirroring
The source's sentence boundaries and clause order copied exactly. One sentence in the source may read better as two in the target, or the reverse: split, merge or reorder for the target's rhythm.

### 14. Cultural reference opacity
A reference that works in one culture and not in the other. Adapt it or explain it, so that it lands.

### 15. Preposition calques
Prepositions are the most language-specific part of grammar and almost never translate 1:1. Use the one the target's verb or adjective takes.

### 16. Over-translation
A term translated that should stay in the source language, as in technical or business contexts where the source term, often English, is the standard. If professionals in the target language use the source term, keep it. Never force a translation nobody uses.

### 17. Inconsistent terminology
The same concept translated differently each time it appears. Pick one translation per key term and keep it through the document: build a glossary as you go. A glossary the user gives wins over your choice.

### 18. Punctuation and formatting drift
The source's punctuation carried over. Follow the target's conventions for question and exclamation marks, commas, colons, spacing around punctuation, capitalization and lists.

### 19. Omission or addition
A sentence, clause, qualifier, number or caveat of the source is missing, or the translation adds a claim, an example or an emphasis the source does not have. Fluent output hides both.

**Rule:** every unit of meaning in the source has a counterpart in the translation, and nothing else is added. Restructuring is fine; losing or inventing content is not. One exception: on a web page, `web-pages.md` adapts or drops asides that only concern the source language or market.

### 20. Untranslated text
Source-language words, sentences, alt text, captions or UI strings left in by accident, as opposed to terms kept on purpose (pattern 16). Translate everything the reader sees unless it is a name, a quoted original, a deliberate loanword or code (pattern 22).

### 21. Locale formats
Numbers, dates, times, currency, percentages, quotation marks and units kept in the source locale's format. In the wrong format a value can change: 1.000 is a thousand in one locale and one in another.

**Rule:** write each the way the target locale writes it: from its locale file when there is one, otherwise from the target's conventions, verified, with the ones you could not verify named in the note. Convert units only when the user asks or the audience cannot read the original ones, and never change the value.

### 22. Markup, placeholders and code
What software reads gets translated or broken: HTML or Markdown tags, link targets, placeholders such as `{name}` or `%s`, variables, code, file names, keys and IDs. The page or the app breaks, or shows the wrong thing.

**Rule:** keep markup, placeholders, code and identifiers exactly as they are, and translate only the human text around and inside them (link text, alt text). Never drop or rename a placeholder. Sequential placeholders (`%s`, `%d`, `{}` without an index) bind by position, so keep their order even when the target grammar would put them the other way round: rephrase the sentence. Reorder only named or indexed placeholders (`{name}`, `{0}`, `%1$s`) that the formatter supports, and check the binding by filling them with distinct sample values. One exception: on a web page, internal links are rewritten through the slug map (`web-pages.md`), so a changed internal link target is intended. Check it against the map.
