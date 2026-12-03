# Phrases

Word and phrase patterns: what the translation says, and which word or expression the target language uses for it.

| # | Pattern |
| --- | --- |
| 1 | Literal / word-for-word translation |
| 2 | False friends |
| 9 | Stiff/dictionary vocabulary |
| 12 | Missing idiomatic equivalents |
| 14 | Cultural reference opacity |
| 16 | Over-translation |
| 17 | Inconsistent terminology |
| 19 | Omission or addition |
| 20 | Untranslated text |

---

### 1. Literal / word-for-word translation
**Problem:** Translating each word individually instead of conveying the meaning. The result is technically accurate but no native speaker would say it.

---

### 2. False friends
**Problem:** Cognates that look similar between languages but have different meanings. AI translations blindly trust the similarity.

---

### 9. Stiff/dictionary vocabulary
**Problem:** Using the "correct" dictionary translation instead of the word people actually say in everyday speech. The text reads like a textbook, not like a person.

---

### 12. Missing idiomatic equivalents
**Problem:** The source language has a common expression. Instead of using the equivalent idiom in the target language, the AI translates it literally.

---

### 14. Cultural reference opacity
**Problem:** References that make sense in one culture but not another. Don't just translate the words; make the reference land.

---

### 16. Over-translation
**Problem:** Some terms should stay in the source language, especially in technical or business contexts where the source term, often English, is the standard.

**Rule:** If the source term is commonly used in the target language's professional context, keep it. Don't force a translation that nobody uses.

---

### 17. Inconsistent terminology
**Problem:** The same concept is translated differently each time it appears in the same document.

**Rule:** Pick one translation for each key term and stick with it throughout the document. Create a mental glossary as you translate. A glossary the user gives wins over your choice.

---

### 19. Omission or addition
**Problem:** A sentence, clause, qualifier, number or caveat of the source is missing from the translation, or the translation adds a claim, an example or an emphasis the source does not have. Fluent output hides both.

**Rule:** Every unit of meaning in the source has a counterpart in the translation, and nothing else is added. Restructuring is fine; losing or inventing content is not. One exception: on a web page, the web rules (`web-pages.md`) adapt or drop asides that only concern the source language or market. That is not an omission.

---

### 20. Untranslated text
**Problem:** Source-language words, sentences, alt text, captions or UI strings left in the translation by accident, as opposed to terms kept on purpose (pattern 16).

**Rule:** Translate everything the reader sees unless it is a name, a quoted original, a deliberate loanword or code (pattern 22).
