# Translation patterns

The 22 patterns the review scans for, variant forms included. The target's locale files hold the language-specific cases.

### 1. Literal / word-for-word translation
Each word translated on its own: accurate, and nothing a native would say. Translate the idea.

### 2. False friends
Cognates that look alike and mean different things. Check the meaning before you trust one.

### 3. Calques (structural borrowing)
Correct words in the source's sentence shape. Rebuild the sentence the way the target builds it.

### 4. Register mismatch
Too formal or too casual for the context. Match the source's level of formality.

### 5. Pronoun and subject use
Languages differ on when a subject must be explicit: some need one in every clause, some drop it because the verb carries the person, some use a generic subject ("one", an impersonal form) where the source says "you". Use a subject pronoun only where the target needs it (emphasis, disambiguation, grammar), and its own generic subject.

### 6. Passive voice transfer
Every source passive copied into a language that prefers an active verb, a reflexive or an impersonal form. Use the construction the target uses for that meaning, and a passive only where natives would.

### 7. Connector stiffness
Each source connector mapped to one fixed target connector. Vary them as natives do: never the same connector twice in a section.

### 8. Verb form mapping
A gerund, participle or progressive mapped onto the look-alike target form, where the target uses it more narrowly. Keep the target's form where it is natural for that meaning; elsewhere use the form that does the job: an infinitive, a relative clause, a noun or a finite verb.

### 9. Stiff/dictionary vocabulary
The dictionary word where people say another one. Use the word people say.

### 10. Word order mirroring
The source's word order kept where the target orders elements differently for naturalness or emphasis. Follow the target's order.

### 11. Articles and determiners
Languages differ on when an article is required, how definiteness is marked, or whether articles exist. Use them as the target does.

### 12. Missing idiomatic equivalents
A source expression translated literally where the target has its own idiom. Use the native idiom.

### 13. Sentence structure mirroring
The source's sentence boundaries and clause order copied. Split, merge or reorder for the target's rhythm.

### 14. Cultural reference opacity
A reference that does not land in the target culture. Adapt it or explain it.

### 15. Preposition calques
Prepositions almost never translate 1:1. Use the one the target's verb or adjective takes.

### 16. Over-translation
A term translated where professionals in the target language use the source term, often English in tech and business. Keep it; never force a translation nobody uses.

### 17. Inconsistent terminology
One concept, several translations. Pick one per key term and keep it, building a glossary as you go. The user's glossary wins.

### 18. Punctuation and formatting drift
The source's punctuation carried over. Follow the target's conventions for question and exclamation marks, commas, colons, spacing, capitalization and lists.

### 19. Omission or addition
A sentence, clause, qualifier, number or caveat lost, or a claim, example or emphasis added. Fluent output hides both. Every unit of meaning has a counterpart and nothing is added; restructuring is fine. One exception: on a web page, `web-pages.md` adapts or drops asides that only concern the source language or market.

### 20. Untranslated text
Source words, sentences, alt text, captions or UI strings left in by accident, unlike terms kept on purpose (pattern 16). Translate everything the reader sees except names, quoted originals, deliberate loanwords and code (pattern 22).

### 21. Locale formats
Numbers, dates, times, currency, percentages, quotation marks and units left in the source format, where a value can change meaning (1.000 is a thousand in one locale and one in another). Write each as the target locale does: from its locale file, otherwise from its conventions, verified, naming in the note the ones you could not verify. Convert units only when the user asks or the audience cannot read the original ones, and never change the value.

### 22. Markup, placeholders and code
HTML or Markdown tags, link targets, placeholders (`{name}`, `%s`), variables, code, file names, keys and IDs translated or broken. Keep them exactly, and translate only the human text around and inside them (link text, alt text). Never drop or rename a placeholder. Sequential placeholders (`%s`, `%d`, `{}` without an index) bind by position: keep their order and rephrase the sentence instead. Reorder only named or indexed ones (`{name}`, `{0}`, `%1$s`) the formatter supports, and check the binding by filling them with distinct sample values. On a web page, internal links are rewritten through the slug map (`web-pages.md`): check each changed target against it.
