# Spanish (es)

Language file for every Spanish target, read before the region file (`es-ES.md`).

## 1. Locale and default register

Spanish marks informal and formal address: tú and vosotros, or usted and ustedes (vos in some regions). The region file sets the default. Without one, use tú in the singular unless the context is clearly formal (legal, institutional, customer service to strangers), and keep one form through the whole text.

## 2. Locale conventions

- Opening question and exclamation marks: "¿Qué piensas?"
- Quotation marks: angular quotes (comillas latinas) in formal text, straight quotes in digital and informal text. A quote inside a quote goes angular, then double, then single, with straight marks inside the angular ones: «El cliente dijo "no lo veo" y colgó». The RAE prints the inner ones curly, but the humanizer's linter blocks curly quotes.
- Thousands: the RAE recommends a space between groups of three (1 000 000) and no separator in four-digit numbers (1000) or in years (2026). The region file says what is common in practice.
- Percentages: a space between the number and the sign, `20 %`, ideally a non-breaking one.
- Months and days are lowercase: "el lunes 3 de diciembre".
- Titles and headings capitalize only the first word and proper nouns.

## 3. Interference traps by source language

### Any source language

#### 7. Connector stiffness

Options to vary with, never fixed mappings:

- "Additionally": Además / También / Aparte / Por otro lado / A eso se suma
- "However": Sin embargo / Pero / Ahora bien / No obstante / Eso sí / El problema es que
- "Therefore": Por eso / Así que / De ahí que / Entonces / Por lo tanto

#### 8. Verb form mapping

The gerundio marks an action happening at the same time ("Salió corriendo") or goes with estar ("Estoy escribiendo"), never a noun or an adjective. Elsewhere use an infinitive, a relative clause or a noun.

### From English

#### 1. Literal / word-for-word translation

| EN source | Bad ES | Good ES |
| --- | --- | --- |
| "I'm looking forward to working with you" | "Estoy mirando hacia adelante a trabajar contigo" | "Tengo muchas ganas de trabajar contigo" |
| "I moved into consulting" | "Me moví hacia consultoría" | "Me metí en consultoría" |

#### 4. Register mismatch

| EN source | Bad ES | Good ES |
| --- | --- | --- |
| Casual blog: "So I figured, why not give it a shot?" | Too formal: "Por consiguiente, determiné que sería conveniente intentarlo" | "Así que pensé, ¿por qué no probarlo?" |
| Technical doc: "The system processes incoming requests" | Too casual: "El sistema se encarga de lo que le llega" | "El sistema procesa las peticiones entrantes" |

#### 5. Pronoun and subject use

English requires subject pronouns; Spanish drops them except for emphasis or disambiguation: "I think he should talk to her before he decides" is "Creo que debería hablar con ella antes de decidirse", not "Yo creo que él debería...".

#### 6. Passive voice transfer

Spanish prefers the active voice or `se` + verb: "The report was written by the team" is "El equipo redactó el informe", "Mistakes were made" is "Se cometieron errores", "The feature is being developed" is "Estamos desarrollando la funcionalidad".

#### 8. Verb form mapping

| EN source | Bad ES | Good ES |
| --- | --- | --- |
| "A growing company needs strong foundations" | "Una compañía creciendo necesita bases sólidas" | "Una empresa en crecimiento necesita bases sólidas" |
| "The meeting starting at 3pm was cancelled" | "La reunión comenzando a las 3 fue cancelada" | "La reunión que empezaba a las 3 se canceló" |
| "Building products is what I do" | "Construyendo productos es lo que hago" | "Construir productos es lo que hago" |

#### 11. Articles and determiners

Spanish takes an article with abstract and generic nouns where English has none: "Life is short" is "La vida es corta".

#### 12. Missing idiomatic equivalents

| English idiom | Literal ES | Natural ES |
| --- | --- | --- |
| "at the end of the day" | "al final del día" | "al fin y al cabo" / "a fin de cuentas" |
| "it's a no-brainer" | "no es un sin-cerebro" | "está claro" / "cae por su propio peso" |
| "the bottom line" | "la línea de abajo" | "en resumen" / "lo importante" |
| "to be on the same page" | "estar en la misma página" | "estar de acuerdo" / "ir en la misma línea" |
| "game changer" | "cambiador de juego" | "un antes y un después" |

#### 16. Over-translation

Terms to keep in English in tech and business: software, hardware, startup, feedback, marketing, branding, stack, framework, deploy, sprint, roadmap, pitch, MVP, KPI, OKR, CTO, CEO. "Get stakeholder feedback" is "recoger feedback de los stakeholders", not "obtener retroalimentación de las partes interesadas".

## 4. False friends and calques by source language

### From English

#### 2. False friends

| English | Looks like | Means in ES |
| --- | --- | --- |
| actually | actualmente | en realidad |
| realize | realizar | darse cuenta |
| sensible | sensible | razonable, con sentido común |
| assist | asistir | ayudar (asistir = attend) |
| eventually | eventualmente | finalmente, con el tiempo |
| success | suceso | éxito (suceso = event) |
| argument | argumento | discusión (argumento = plot/reasoning) |
| resume | resumir | currículum / retomar |
| introduce | introducir | presentar (a person) |
| pretend | pretender | fingir (pretender = intend/aim) |

#### 3. Calques (structural borrowing)

| EN source | Bad ES | Good ES |
| --- | --- | --- |
| "The whole product, from start to finish" | "El producto entero, de inicio a final" | "Todo el producto, de principio a fin" |
| "I've been working on this for three years" | "He estado trabajando en esto por tres años" | "Llevo tres años con esto" |

#### 15. Preposition calques

| English | Calque ES | Correct ES |
| --- | --- | --- |
| depend on | depender en | depender de |
| consist of | consistir de | consistir en |
| dream about | soñar sobre | soñar con |
| think about | pensar sobre | pensar en |
| responsible for | responsable por | responsable de |

## 5. How this variant differs from sister variants

Region files: `es-ES.md` (Spain). Other variants (es-MX, es-AR, es-US and the rest) have no file yet: keep the requested variant, use this file as a starting point, and verify its regional conventions (decimal separator, currency, address, vocabulary).

## 6. Terminology policy and authorities

- The RAE and its Diccionario panhispánico de dudas settle spelling, grammar and number format; FundéuRAE answers current usage and new terms.
- Anglicisms: in tech and business, keep the terms professionals use (pattern 16). In formal text, prefer an established Spanish equivalent when one exists, and set unadapted foreign words in italics (native check).
- A client's glossary or style guide wins over all of this.

## 7. Examples

| Pattern | EN source | Bad ES | Good ES |
| --- | --- | --- | --- |
| 22, a placeholder translated | "Save {count} files?" | "¿Guardar {cuenta} archivos?" | "¿Guardar {count} archivos?" |
| 21, formats left in English | "Signups grew 12.5% to 1,250" | "Los registros crecieron 12.5% a 1,250" | "Los registros crecieron un 12,5 % hasta 1250" |
| 19, a qualifier dropped | "The beta, free for now, ships in March" | "La beta sale en marzo" | "La beta, gratuita por ahora, sale en marzo" |

## 8. Sources

Checked 2026-12-03:

- RAE, Diccionario panhispánico de dudas, "números" (grouping digits with a space): https://www.rae.es/dpd/números
- RAE, Diccionario panhispánico de dudas, "punto" (decimal comma and point both valid): https://www.rae.es/dpd/punto
- RAE, Libro de estilo, "porcentajes" (space before %): https://www.rae.es/libro-estilo-lengua-española/porcentajes
- FundéuRAE on writing thousands, via EFE: https://www.swissinfo.ch/spa/fund%C3%A9urae-miles-y-millones-claves-de-escritura/48566582

Native check: the quotation order and the italics rule for loanwords come from secondary summaries of the RAE.
