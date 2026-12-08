# Style

Typographic and formatting patterns. `tools/lint.sh` catches the em dash, the emoji and the curly quotes every time, and warns on inline-header lists: run it.

### 13. Em dashes
**Rule:** no em dashes (`—`). Replace every one with a comma, period, colon or parentheses.

LLMs use em dashes far more than people do, mimicking "punchy" sales writing, and AI detectors flag their frequency.

> Before: The term is primarily promoted by Dutch institutions—not by the people themselves. You don't say "Netherlands, Europe" as an address—yet this mislabeling continues—even in official documents.
>
> After: The term is primarily promoted by Dutch institutions, not by the people themselves. You don't say "Netherlands, Europe" as an address, yet this mislabeling continues in official documents.

### 14. Overuse of boldface
Phrases set in bold mechanically. Remove the emphasis.

> Before: It blends **OKRs (Objectives and Key Results)**, **KPIs (Key Performance Indicators)**, and visual strategy tools such as the **Business Model Canvas (BMC)** and **Balanced Scorecard (BSC)**.
>
> After: It blends OKRs, KPIs, and visual strategy tools like the Business Model Canvas and Balanced Scorecard.

### 15. Inline-header vertical lists
Lists whose items start with a bold header and a colon. Convert them to prose.

> Before:
>
> - **User Experience:** The user experience has been significantly improved with a new interface.
> - **Performance:** Performance has been enhanced through optimized algorithms.
> - **Security:** Security has been strengthened with end-to-end encryption.
>
> After: The update improves the interface, speeds up load times through optimized algorithms, and adds end-to-end encryption.

### 16. Title case in headings
Every main word of a heading capitalized. Use sentence case.

> Before: ## Strategic Negotiations And Global Partnerships
>
> After: ## Strategic negotiations and global partnerships

### 17. Emojis
Decorative emojis, most often on headings and bullet points. Remove every one, wherever it sits.

> Before:
>
> 🚀 **Launch Phase:** The product launches in Q3
> 💡 **Key Insight:** Users prefer simplicity
> ✅ **Next Steps:** Schedule follow-up meeting
>
> After: The product launches in Q3. User research showed a preference for simplicity. Next step: schedule a follow-up meeting.

### 18. Curly quotation marks and apostrophes
Curly quotes ("“...”") and curly apostrophes (’) where straight quotes ("...") and straight apostrophes (') belong.

> Before: He said “the project is on track” but others disagreed. It’s a known issue that doesn’t affect users.
>
> After: He said "the project is on track" but others disagreed. It's a known issue that doesn't affect users.
