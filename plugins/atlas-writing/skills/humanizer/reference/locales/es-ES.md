# Spanish (Spain)

## When to load

Load this file for any text in Spanish for readers in Spain, written, edited or translated. For Latin American Spanish the patterns and tells still hold, but register and number formats differ: say so once.

## How the patterns apply

Patterns not listed apply as written. The linter's phrase rules are English only: in Spanish it sees dashes, curly quotes and emoji, so scan for the local tells by hand.

| # | In Spanish |
| --- | --- |
| 3 | Only a trailing clause of vague commentary, often a gerund (`..., consolidando así su apuesta por la innovación`): cut it or say the concrete result. A gerund with a clear temporal or causal link to the main verb is valid Spanish (RAE): keep it |
| 8 | `se erige como`, `se posiciona como`, `constituye` become `es` |
| 9 | `no es X, sino Y`, `no solo X, sino también Y`, `más que X, se trata de Y` |
| 10 | Triads, often with `más`: `más rápido, más claro, más eficaz` |
| 13 | The raya is the em dash character (U+2014), so the linter blocks it in every use. Put incisos between commas or parentheses. Standard rayas in dialogue and in a transcriber's interruption inside a quotation (RAE) are an intentional exception the lint still blocks: report each such line to the user as one, and keep it only with the user's explicit OK; otherwise rewrite it. The horizontal bar U+2015 is a different character, which the linter does not block |
| 16 | Spanish headings take sentence case by rule, so English title case reads as a calque |
| 18 | `«»` (the RAE's first choice) and straight `"` pass. Curly `“”` and `‘’` are blocked |
| 32 | The colon as a drum roll (`La razón es sencilla: ...`): one per text at most |
| 35 | The confessional adverbs end in `-mente`: `realmente`, `sinceramente`, `literalmente`, `fundamentalmente` |
| 39 | The periphrastic passive (`fue lanzado por`) is rarer than in English. With an actor, go active; without one, use `se` |
| 41 | The cleft `Lo que necesitas es...`. Lead with the subject |

## Local AI tells

| Tell | Write instead |
| --- | --- |
| `En el panorama actual`, `En la era digital`, `En un mundo cada vez más...` | Cut, or name the year and the fact |
| `Cabe destacar que`, `Es importante señalar que` | State the fact |
| `Sin lugar a dudas`, `Sin duda alguna` | Cut, or give the evidence |
| `En este sentido`, `Por lo tanto`, `Además` opening every paragraph | A connector only where the logic turns |
| `a la hora de`, `de cara a`, `en lo que respecta a` | `al`, `para`, `sobre` |
| `¡Claro! Aquí tienes...`, `Esto es lo que tienes que saber` | Start with the content |
| `Espero que te sea útil`, `¡Excelente pregunta!`, a generic `Avísame si necesitas algo más` closing standalone copy | Cut. A real request in correspondence stays: `Avísame si el importe no cuadra` |
| `escalable`, `sostenible`, `impacto`, `fomentar`, `potenciar`, `un entramado complejo` | The concrete noun or number |
| `un puente entre`, `un nuevo horizonte`, `el faro que guíe` | What the thing does |
| `mini-guía`, `mini-tabla`, `suave` to promise little effort | The plain noun |
| Calques from English: `jugar un rol`, `hacer sentido`, `aplicar para` | `tener un papel`, `tener sentido`, `solicitar` |

## Typography and punctuation

- Open every question and exclamation: `¿Vienes?`, `¡Por fin!`. No space before `?`, `!`, `:`, `;` or the ellipsis.
- Quotes: `«...»`, then `"..."` inside, then `'...'`.
- Decimal comma (`3,5`). Thousands: a space from five digits (`12 500`), none in four (`2458`), never mixed signs (`1,000.000`).
- A space before `%` and `€`: `25 %`, `30 €`.
- Dates day first: `3 de diciembre de 2026`, `03/12/2026`. Times in 24 hours: `17:30`.
- Lowercase months, weekdays, languages and nationality adjectives: `marzo`, `lunes`, `inglés`.
- Headings and captions: a capital on the first word and proper nouns only.

## Register

- `tú` by default for marketing, social posts, product copy and most tech or startup email, as Microsoft's Spain guide recommends.
- `usted` for a first formal contact, legal or financial text, public administration, a senior reader, and anyone who writes to you in `usted`.
- Plural informal is `vosotros` in most of Spain. In the Canary Islands and western Andalusia `ustedes` is also informal: keep it for those readers. Never switch within one text.

## Examples

The examples are invented.

> Antes: En el panorama actual, la automatización de facturas se erige como una herramienta clave — no solo para ahorrar unas seis horas al mes, sino también para potenciar el impacto.
> Después: Automatizar las facturas ahorra unas seis horas al mes.

Fixes patterns 8, 9 and 13, the opener and the inflated vocabulary.

> Antes: El equipo lanzó la versión en marzo, consolidando así su apuesta por la innovación.
> Después: El equipo lanzó la versión en marzo.

Fixes pattern 3.

> Antes: Cabe destacar que el informe fue elaborado por el departamento de finanzas.
> Después: Finanzas preparó el informe.

Fixes patterns 22 and 39.

## Sources

Checked 2026-12-03.

Opened:
- Prodigioso Volcán, "Diez claves de estilo para escribir con IA", January 2026: https://www.prodigiosovolcan.com/wp-content/uploads/2026/01/Decalogo_claves-de-estilo-para-escribir-con-IA.pdf
- Pangram, common AI phrases in Spanish, updated November 2026: https://www.pangram.com/es/resources/most-common-ai-phrases. Weak evidence: much of the list reads as translated from English.
- Microsoft, Spanish (Spain) Localization Style Guide, 2024: https://download.microsoft.com/download/9/a/1/9a19beca-597c-417b-a2c2-0f1ea5a1e6c3/spa-esp-StyleGuide.pdf

Search results only (the pages refused to load, again on 2026-12-03): RAE, Diccionario panhispánico de dudas, `raya`, `gerundio` and `usted` (https://www.rae.es/dpd/raya, https://www.rae.es/dpd/gerundio, https://www.rae.es/dpd/usted), which the rayas that stay, the valid gerunds and the informal `ustedes` rest on; FundéuRAE on thousands and decimals, via swissinfo (https://www.swissinfo.ch/spa/fund%C3%A9urae-miles-y-millones-claves-de-escritura/48566582); Noticias de Navarra, 1 April 2025, on `en este sentido` and `es importante destacar`.

Sourced: rows 9, 10, 13 and 32, the inflated vocabulary, the metaphors and `mini` (Prodigioso Volcán); the chatbot openers and closers and `un entramado complejo` (Pangram); the connectors row and `Es importante señalar` (Noticias de Navarra). Every other entry is the English pattern carried into Spanish, or common style advice, and no source confirms it as an AI tell. The percent space and the four-digit rule come from secondary summaries of the RAE.
