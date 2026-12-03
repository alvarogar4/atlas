# Style

Register, flow and formatting patterns: the tone, the joins between sentences, and the conventions and markup of the page.

| # | Pattern |
| --- | --- |
| 4 | Register mismatch |
| 7 | Connector stiffness |
| 18 | Punctuation and formatting drift |
| 21 | Locale formats |
| 22 | Markup, placeholders and code |

---

### 4. Register mismatch
**Problem:** The translation is either too formal or too casual for the context. Technical docs shouldn't sound like a text message. Blog posts shouldn't sound like legal contracts.

---

### 7. Connector stiffness
**Problem:** AI translations map each source connector to one fixed target connector and repeat it mechanically. Native speakers vary their connectors.

**Rule:** Never use the same connector twice in the same section. Vary them.

---

### 18. Punctuation and formatting drift
**Problem:** Different languages have different punctuation conventions.

**Rule:** Follow the target language's conventions for question and exclamation marks, commas, colons, spacing around punctuation, capitalization, and lists.

---

### 21. Locale formats
**Problem:** Numbers, dates, times, currency, percentages, quotation marks and units keep the source locale's format. In the wrong format a value can change: 1.000 is a thousand in one locale and one in another.

**Rule:** Write every number, date, time, amount, percentage, quotation mark and unit the way the target locale writes it, from its locale file. Convert units only when the user asks or the audience cannot read the original ones, and never change the value.

---

### 22. Markup, placeholders and code
**Problem:** Translating or breaking what software reads: HTML or Markdown tags, link targets, placeholders such as `{name}` or `%s`, variables, code, file names, keys and IDs. The page or the app breaks, or shows the wrong thing.

**Rule:** Keep markup, placeholders, code and identifiers exactly as they are; translate only the human text around and inside them (link text, alt text). Move a placeholder within the sentence when the target grammar needs it, never drop or rename it.
