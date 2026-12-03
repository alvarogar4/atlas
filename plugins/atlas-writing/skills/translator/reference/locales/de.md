# German (de)

Language file for every German target. Read it first, then the region file if there is one (`de-DE.md`). Patterns are cited by number and name, as in the pattern files. Lines marked "(native check)" still need a native reader.

## 1. Locale and default register

German marks informal and formal address: du and ihr, or Sie. The choice is a brand and audience decision, so follow the client's style guide or earlier German texts first. Without either, use Sie for business, legal, finance, public bodies and customer service to strangers, and du where the source talks to the reader as a peer (consumer apps, communities, casual marketing) (native check). Never mix the two in one text.

- Sie and its forms are capitalized: Sie, Ihnen, Ihr.
- du and its forms are lowercase in running text; in letters and emails they may be capitalized (Du, Dein) (native check).

## 2. Locale conventions

- Quotation marks: „low-high“ in everyday and business text; »inward guillemets« in typeset books. Nested quotes: ‚single‘ low-high.
- Nouns are capitalized, and so are nominalized verbs and adjectives: „das Lesen“, „im Allgemeinen“.
- Headings and titles: the first word plus the normal capitalization rules (nouns, proper names, the formal Sie and Ihr): „So ändern Sie Ihr Passwort“. Other adjectives and verbs stay lowercase: English title case is wrong.
- Compounds are one word or hyphenated, never split by a space: „Softwareentwickler“ or „Software-Entwickler“, not „Software Entwickler“.
- Decimal comma: 3,14. Thousands: see the region file.
- Dates: 3. Dezember 2026, or 03.12.2026 in tables. Months are capitalized nouns.
- Times: 24-hour clock with a colon, „14:30 Uhr“.
- Currency and percentages: a space between number and sign, „13,66 €“, „20 %“.
- Gender-inclusive forms: follow the client's guide. Without one, prefer neutral forms (Mitarbeitende) or pairs (Kundinnen und Kunden); the Rat für deutsche Rechtschreibung has not added the gender star or colon (Kund*innen, Kund:innen) to the official orthography.

## 3. Interference traps by source language

### Any source language

#### 10. Word order mirroring

The finite verb comes second in a declarative main clause and last in a subordinate clause: „Wir bieten außerdem …“, „…, weil wir das Problem kennen.“ Yes/no questions and commands put it first: „Haben Sie bezahlt?“, „Öffnen Sie die App.“ A sentence that keeps the source's order around the verb reads as translated.

#### 13. Sentence structure mirroring

Watch for noun style (Nominalstil): chains of nouns ending in -ung where a verb reads better. „Die Durchführung der Implementierung erfolgt durch das Team“ becomes „Das Team setzt es um“.

### From English

#### 5. Pronoun and subject use

German needs its subject pronouns, so the trap is the other way round: English generic "you" becomes the reader's address form only when the text speaks to the reader; a general statement takes „man“: "You can't plan everything" → „Man kann nicht alles planen“ (native check).

#### 6. Passive voice transfer

German has a passive (werden + participle) and uses it in technical and legal text. In marketing and UI copy, chains of „wird … werden“ read stiff: prefer an active verb or „man“ (native check).

#### 7. Connector stiffness

Options to vary with, not fixed mappings: außerdem / zudem / dazu / darüber hinaus for "additionally"; aber / allerdings / jedoch / doch for "however"; deshalb / daher / darum / also for "therefore" (native check). „Also“ means "so" or "therefore", never "also".

#### 8. Verb form mapping

German has no progressive form. "I'm working on it" is „Ich arbeite daran“; „Ich bin am Arbeiten“ is colloquial. English -ing nouns become an infinitive noun or an -ung noun („das Testen“, „die Planung“), and long participle chains before a noun („die von unserem Team im letzten Jahr entwickelte Lösung“) are better split into a relative clause.

#### 11. Articles and determiners

German keeps the article with abstract nouns more often than English: "Life is short" → „Das Leben ist kurz“. Product and brand names follow their own article (die App, das Tool), which has to be checked per term (native check).

## 4. False friends and calques by source language

### From English

#### 2. False friends

| English  | Looks like | Actually means in DE                         |
| -------- | ---------- | -------------------------------------------- |
| become   | bekommen   | werden (bekommen = to get)                   |
| actual   | aktuell    | tatsächlich (aktuell = current)              |
| eventually | eventuell | schließlich (eventuell = possibly)         |
| sensible | sensibel   | vernünftig (sensibel = sensitive)            |
| gift     | Gift       | Geschenk (Gift = poison)                     |
| also     | also       | auch (also = so, therefore)                  |
| chef     | Chef       | Koch (Chef = boss)                           |

#### 3. Calques (structural borrowing)

| English pattern     | Calque DE               | Natural DE                                   |
| ------------------- | ----------------------- | -------------------------------------------- |
| it makes sense      | es macht Sinn           | es ergibt Sinn / es ist sinnvoll             |
| in 2026             | in 2026                 | 2026 / im Jahr 2026 (native check)           |
| I remember that     | ich erinnere das        | ich erinnere mich daran (native check)       |

The Duden lists „Sinn machen“ as colloquial and modeled on English; in business text use „Sinn ergeben“.

#### 15. Preposition calques

| English        | Calque DE             | Correct DE                  |
| -------------- | --------------------- | --------------------------- |
| depend on      | abhängen auf          | abhängen von                |
| interested in  | interessiert in       | interessiert an             |
| wait for       | warten für            | warten auf                  |
| proud of       | stolz von             | stolz auf                   |

(native check for the whole table)

## 5. How this variant differs from sister variants

Region files: `de-DE.md` (Germany). Austria (de-AT) and Switzerland (de-CH) have no file yet; `de-DE.md` lists the main differences. For those readers keep the requested variant and use this file as a starting point: verify its regional conventions (number and currency format, quotation marks, ß) and name the ones you could not verify.

## 6. Terminology policy and authorities

- The Duden and the official rules of the Rat für deutsche Rechtschreibung settle spelling and grammar.
- Anglicisms: tech and business German uses many English terms (Software, Feedback, Meeting, Deadline, Team). Keep the ones the audience uses; translate where an everyday German word exists and the English reads as jargon („Herunterladen“ next to „Download“ in consumer copy) (native check).
- A client's glossary or style guide wins over all of this.

## 7. Examples

Pattern 3, a calque:

**EN source:** "That makes a lot of sense"
**Bad DE:** „Das macht viel Sinn“
**Good DE:** „Das ist sehr sinnvoll“

Patterns 18 and 21, English formats and a split compound:

**EN source:** "Download the 2.5 MB User Guide"
**Bad DE:** „Laden Sie den 2.5 MB User Guide herunter“
**Good DE:** „Laden Sie das Benutzerhandbuch herunter (2,5 MB)“

Pattern 8, an English progressive:

**EN source:** "We're currently testing the new release"
**Bad DE:** „Wir sind aktuell am Testen der neuen Version“
**Good DE:** „Wir testen gerade die neue Version“

## 8. Sources

Checked 2026-12-03:

- Duden, „Sinn“ (Sinn machen: colloquial, after English "make sense"): https://www.duden.de/rechtschreibung/Sinn
- Rat für deutsche Rechtschreibung, press release of 15 December 2023 on gender-inclusive spelling: https://www.rechtschreibrat.com/DOX/rfdr_PM_2023-12-15_Geschlechtergerechte_Schreibung.pdf
- Official rules (Amtliches Regelwerk), on quotation marks and capitalization: https://www.rechtschreibrat.com/DOX/regelwerk2004.pdf
- University of Passau, DIN 5008 summary (number grouping, dates, times): https://www.uni-passau.de/fileadmin/dokumente/beschaeftigte/kommunikation_marketing/webredaktion/DIN_5008.pdf
- Learn German Online, English-German false friends: https://learngermanonline.org/german-english-false-friends
- The Local, top false friends: https://www.thelocal.de/20180312/the-top-10-false-friends-between-german-and-english

Native check: every line marked (native check), the default between du and Sie for each kind of text, and the connector, calque and preposition tables. The DIN 5008 details come from a university summary, not the standard itself.
