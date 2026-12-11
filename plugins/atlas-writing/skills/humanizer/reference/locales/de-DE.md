# German (Germany)

## When to load

Load this file for any text in German for readers in Germany, written, edited or translated. For Austria or Switzerland, borrow this file but keep that audience's conventions where they differ (Swiss German keeps `«»` and writes `ss` for `ß`), and say so once.

## How the patterns apply

Patterns not listed apply as written. The linter's phrase rules are English only: in German it sees dashes, curly quotes and emoji, so scan for the local tells by hand.

| # | In German |
| --- | --- |
| 3 | Trailing clauses that add a vague result: `..., wodurch Teams Zeit sparen`, `..., was die Bedeutung unterstreicht`. Make it its own sentence with an actor |
| 8 | `stellt ... dar`, `fungiert als`, `dient als` become `ist` |
| 9 | `nicht nur ..., sondern auch`, `Es geht nicht um X, sondern um Y` |
| 13 | The Gedankenstrich is a spaced en dash (U+2013): correct German, and the linter allows it. Chatbots overuse it, so prefer a comma, colon or parentheses, use one dash or pair per text at most, never as a bullet. The em dash (U+2014) is not German typography; the linter blocks it and the double hyphen. Ranges take an unspaced en dash (`9–17 Uhr`) |
| 16 | Nouns always take a capital, headings included. Otherwise headings take sentence case: capitalized adjectives and verbs (`Die Besten Tipps Für Teams`) are English title case |
| 18 | Use the standard `„…“`, nested `‚…‘`: the linter passes the pair when it opens and closes on one source line, the opener before a word and the closer before a space, punctuation or the line end. A quotation split by a line wrap fails. `»…«` is the accepted alternative, and straight `"` passes. A lone `“` or `‘`, English `“…”` and the curly apostrophe still fail, though German typesetting uses it (`Max’ Bericht`): write the straight `'` |
| 35 | `wirklich`, `tatsächlich`, `ehrlich gesagt`, `grundsätzlich`, `letztendlich`, `durchaus` |
| 39 | Passive and Nominalstil hide the actor together: `Die Durchführung der Umstellung wurde beschlossen`. Name who decided, with a verb |
| 41 | The cleft `Was wir brauchen, ist...`. Lead with the subject |

## Local AI tells

| Tell | Write instead |
| --- | --- |
| `In der heutigen Zeit`, `In der heutigen schnelllebigen Welt`, `Im digitalen Zeitalter` | Cut, or name the year and the fact |
| `Es ist wichtig zu beachten, dass`, `Es ist bemerkenswert, dass`, `Es lässt sich nicht leugnen, dass` | State the fact |
| `Vor diesem Hintergrund`, `Darüber hinaus`, `Zusammenfassend lässt sich sagen` opening paragraph after paragraph | A connector only where the logic turns, no summary paragraph |
| `revolutionieren`, `umfassend`, `optimiert`, `integraler Bestandteil`, `vielfältige Möglichkeiten`, `nahtlos`, `ganzheitlich` | The concrete noun or number |
| `auf das nächste Level heben` | Say what improves, by how much |
| `Wenn X, dann Y` as a template for every point | Vary it, or say Y |
| `Gerne! Hier ist...`, `Ich hoffe, das hilft`, `Tolle Frage!`, a generic `Lass mich wissen, ob du noch Fragen hast` closing standalone copy | Cut. A real request in correspondence stays: `Lass mich wissen, ob der Betrag stimmt` |
| Denglisch where German has a plain word: `Learnings`, `committen`, `Impact` | `Erkenntnisse`, `zusagen`, `Wirkung` |
| Split compounds from English: `Kunden Service`, `Marketing Team` | `Kundenservice`, `Marketing-Team` |

## Typography and punctuation

- Quotes: `„…“`, nested `‚…‘`, with the opening and closing mark on the same line. `»…«` nested `›…‹` is the accepted alternative.
- Gedankenstrich spaced (`Er kam – zu spät.`); ranges unspaced (`2020–2024`, `3–4 €`).
- Decimal comma (`3,5`). Thousands: a space from five digits (`12 500`, DIN 5008), none in four (`2500`). The point (`12.500`) is also common: follow the client's style guide when it sets one.
- A space before `%` and `€`: `25 %`, `30 €`.
- Dates: `3. Dezember 2026` or `03.12.2026`. Times: `17:30 Uhr`. Ordinals take a point: `der 3. Platz`.
- Capitalize every noun, including nominalized verbs and adjectives (`das Schreiben`, `im Allgemeinen`). Adjectives of nationality stay lowercase (`deutsche Kunden`).

## Register

- `Sie` by default for business email, B2B, customer service, legal or financial text, and any first contact.
- `du` for social media, consumer brands that already use it, startup and developer audiences, and anyone who writes to you in `du`.
- Once a relationship uses `du`, stay with it. Never mix `du` and `Sie` in one text.

## Examples

The examples are invented.

> Vorher: In der heutigen schnelllebigen Welt stellt die automatische Rechnungserstellung einen integralen Bestandteil dar — nicht nur zur Zeitersparnis von rund sechs Stunden im Monat, sondern auch zur Steigerung der Effizienz.
> Nachher: Die automatische Rechnungserstellung spart rund sechs Stunden im Monat.

Fixes patterns 8, 9 and 13, the opener and the inflated vocabulary.

> Vorher: Es ist wichtig zu beachten, dass die Durchführung der Migration durch das IT-Team erfolgt.
> Nachher: Das IT-Team migriert die Daten.

Fixes patterns 22 and 39.

> Vorher: Mit unserem neuen Tool heben Sie Ihr Reporting auf das nächste Level – schnell, einfach und umfassend: Der Monatsbericht dauert zehn Minuten statt eines halben Tages.
> Nachher: Mit dem neuen Tool dauert der Monatsbericht zehn Minuten statt eines halben Tages.

Fixes pattern 10, the Gedankenstrich used for punch and the inflated vocabulary.

## Sources

Checked 2026-12-03.

Opened:
- Rat für deutsche Rechtschreibung, Amtliches Regelwerk 2024, § 77 (Gedankenstrich) and section 8 (Anführungszeichen `„…“`): https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf
- Marvin Fuhrmann, t3n, 2 June 2026, updated 14 August 2026, on stock phrases, buzzwords and Gedankenstriche: https://t3n.de/news/ki-texte-erkennen-floskeln-buzzwords-gedankenstriche-chatgpt-1745388/
- Stella-Sophie Wojtczak, t3n, 1 April 2026, on `nicht ..., sondern`, `Wenn-Dann` and dashes as bullets: https://t3n.de/news/ki-texte-erkennen-gedankenstrich-floskeln-struktur-1736947/
- GIGA, 12 March 2024, ChatGPT phrases including `Es ist wichtig zu beachten, dass`: https://www.giga.de/artikel/mit-diesen-floskeln-lassen-sich-chatgpt-ki-texte-erkennen/. Weak evidence: the list is AI-assisted and includes plain connectors such as `Zum Beispiel`, which this file does not ban.

Search results only: Duden on the range dash, through dewiki (https://dewiki.de/Lexikon/%e2%80%93); Nominalstil guides from Quillbot and studyflix. The Microsoft German style guide was not reachable.

Sourced: rows 9 and 13, `In der heutigen Zeit`, the buzzwords except `nahtlos` and `ganzheitlich`, `auf das nächste Level heben` and `Wenn-Dann` (t3n); the `Es ist wichtig zu beachten` row and the connectors row (GIGA); the typography of rows 13 and 18 (Regelwerk). Every other entry is the English pattern carried into German, or common style advice, and no source confirms it as an AI tell. The `du` and `Sie` defaults, the percent space and the date formats are common practice, not checked against DIN 5008. The thousands rule is DIN 5008 as the translator skill's German region file cites it. Not verified: the Swiss conventions (Swiss Federal Chancellery guidance, not opened) and the curly apostrophe in `Max’ Bericht` (Regelwerk § 80, not reopened).
