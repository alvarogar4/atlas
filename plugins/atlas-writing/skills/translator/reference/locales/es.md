# Spanish (es)

Language file for every Spanish target. Read it first, then the region file if there is one (`es-ES.md`). Patterns are cited by number and name, as in the pattern files.

## 1. Locale and default register

Spanish marks informal and formal address: tú and vosotros, or usted and ustedes (vos in some regions). The region file sets the default. Without one, use tú in the singular unless the context is clearly formal (legal, institutional, customer service to strangers), and keep one form through the whole text.

## 2. Locale conventions

- Opening question/exclamation marks: "Qué piensas?" needs "¿Qué piensas?"
- Quotation marks: Spanish prefers angular quotes (comillas latinas) in formal text, straight quotes in digital/informal
- Quotation order (RAE): angular quotes first, then curly double quotes, then single quotes for a quote inside a quote: «El cliente dijo “no lo veo” y colgó».
- Thousands: the RAE recommends a space between groups of three (1 000 000) and no separator in four-digit numbers (1000) or in years (2026). The region file says what is common in practice.
- Percentages: a space between the number and the sign, `20 %`, ideally a non-breaking one.
- Months and days are lowercase: "el lunes 3 de diciembre".
- Titles and headings capitalize only the first word and proper nouns.
- Lists: Same conventions as English in digital content

## 3. Interference traps by source language

### Any source language

#### 5. Pronoun and subject use

**Rule:** In Spanish, only include subject pronouns for emphasis or disambiguation.

#### 6. Passive voice transfer

Spanish prefers active voice or reflexive constructions ("se + verb").

#### 7. Connector stiffness

Options to vary with, not fixed mappings. Pick the one that fits the sentence:

**Alternatives for "Additionally":** Además / También / Aparte / Por otro lado / Otra cosa / Y encima / A eso se suma

**Alternatives for "However":** Sin embargo / Pero / Ahora bien / No obstante / Eso sí / El problema es que / La cuestión es que

**Alternatives for "Therefore":** Por eso / Así que / De ahí que / Entonces / Por lo tanto / O sea que

#### 8. Verb form mapping

**Rule:** Spanish gerundio is mainly for simultaneous action ("Salió corriendo") or with estar ("Estoy escribiendo"). For everything else, use infinitive, relative clause, or noun.

### From English

#### 1. Literal / word-for-word translation

**EN source:** "I'm looking forward to working with you"
**Bad ES:** "Estoy mirando hacia adelante a trabajar contigo"
**Good ES:** "Tengo muchas ganas de trabajar contigo"

**EN source:** "That makes sense"
**Bad ES:** "Eso hace sentido"
**Good ES:** "Tiene sentido"

**EN source:** "I moved into consulting"
**Bad ES:** "Me moví hacia consultoría"
**Good ES:** "Pasé por consultoría" / "Me metí en consultoría"

#### 4. Register mismatch

**Casual blog (EN):** "So I figured, why not give it a shot?"
**Too formal ES:** "Por consiguiente, determiné que sería conveniente intentarlo"
**Good ES:** "Así que pensé, ¿por qué no probarlo?"

**Technical doc (EN):** "The system processes incoming requests"
**Too casual ES:** "El sistema se encarga de lo que le llega"
**Good ES:** "El sistema procesa las peticiones entrantes"

#### 5. Pronoun and subject use

English requires explicit subject pronouns. Spanish (and many other languages) allow or prefer dropping them.

**EN source:** "I think that he should talk to her about it before he makes a decision"
**Bad ES:** "Yo creo que él debería hablar con ella sobre eso antes de que él tome una decisión"
**Good ES:** "Creo que debería hablar con ella antes de decidirse"

#### 6. Passive voice transfer

English uses passive voice frequently.

**EN source:** "The report was written by the team"
**Bad ES:** "El informe fue escrito por el equipo"
**Good ES:** "El equipo redactó el informe"

**EN source:** "Mistakes were made"
**Bad ES:** "Errores fueron cometidos"
**Good ES:** "Se cometieron errores"

**EN source:** "The feature is being developed"
**Bad ES:** "La funcionalidad está siendo desarrollada"
**Good ES:** "Se está desarrollando la funcionalidad" / "Estamos desarrollando la funcionalidad"

#### 7. Connector stiffness

The mechanical repetition to catch: "Additionally" always becomes "Además", "However" always becomes "Sin embargo".

#### 8. Verb form mapping

English uses gerunds (-ing) freely as nouns, adjectives, and in continuous tenses. Spanish gerundios (-ando/-iendo) have much narrower usage. They indicate an action happening simultaneously, not a noun or adjective.

**EN source:** "A growing company needs strong foundations"
**Bad ES:** "Una compañía creciendo necesita bases sólidas"
**Good ES:** "Una empresa en crecimiento necesita bases sólidas"

**EN source:** "The meeting starting at 3pm was cancelled"
**Bad ES:** "La reunión comenzando a las 3 fue cancelada"
**Good ES:** "La reunión que empezaba a las 3 se canceló"

**EN source:** "Building products is what I do"
**Bad ES:** "Construyendo productos es lo que hago"
**Good ES:** "Construir productos es lo que hago" / "Lo mío es hacer producto"

#### 11. Articles and determiners

English often omits articles where Spanish requires them, and vice versa.

**EN source:** "I work in data engineering"
**Bad ES:** "Trabajo en ingeniería de datos" (missing article feels incomplete in some contexts)
**Good ES:** "Me dedico a la ingeniería de datos"

**EN source:** "Life is short"
**Bad ES:** "Vida es corta"
**Good ES:** "La vida es corta"

#### 12. Missing idiomatic equivalents

| English idiom            | Literal ES                 | Natural ES equivalent                         |
| ------------------------ | -------------------------- | --------------------------------------------- |
| "at the end of the day"  | "al final del día"         | "al fin y al cabo" / "a fin de cuentas"       |
| "it's a no-brainer"      | "no es un sin-cerebro"     | "está claro" / "cae por su propio peso"       |
| "from scratch"           | "desde el rasguño"         | "desde cero" / "de cero"                      |
| "the bottom line"        | "la línea de abajo"        | "en resumen" / "lo importante"                |
| "to be on the same page" | "estar en la misma página" | "estar de acuerdo" / "ir en la misma línea"   |
| "game changer"           | "cambiador de juego"       | "un antes y un después" / "un cambio radical" |
| "it's up to you"         | "está arriba de ti"        | "depende de ti" / "tú decides"                |

#### 16. Over-translation

**Terms to keep in English (tech/business context):** software, hardware, startup, feedback, marketing, branding, stack, framework, deploy, sprint, roadmap, pitch, MVP, KPI, OKR, CTO, CEO

**EN source:** "We need to deploy the new release and get stakeholder feedback"
**Bad ES:** "Necesitamos desplegar la nueva publicación y obtener retroalimentación de las partes interesadas"
**Good ES:** "Tenemos que hacer el deploy de la nueva release y recoger feedback de los stakeholders"

#### 17. Inconsistent terminology

"Feature" becomes "funcionalidad", then "característica", then "prestación" in the same document.

## 4. False friends and calques by source language

### From English

#### 2. False friends

| English    | Looks like    | Actually means in ES                   |
| ---------- | ------------- | -------------------------------------- |
| actually   | actualmente   | en realidad                            |
| realize    | realizar      | darse cuenta                           |
| sensible   | sensible      | razonable, con sentido común           |
| assist     | asistir       | ayudar (asistir = attend)              |
| eventually | eventualmente | finalmente, con el tiempo              |
| success    | suceso        | éxito (suceso = event)                 |
| argument   | argumento     | discusión (argumento = plot/reasoning) |
| resume     | resumir       | currículum / retomar                   |
| introduce  | introducir    | presentar (a person)                   |
| pretend    | pretender     | fingir (pretender = intend/aim)        |

**EN source:** "I eventually realized this wasn't sensible"
**Bad ES:** "Eventualmente realicé que esto no era sensible"
**Good ES:** "Con el tiempo me di cuenta de que no tenía sentido"

#### 3. Calques (structural borrowing)

**EN source:** "The whole product, from start to finish"
**Bad ES:** "El producto entero, de inicio a final"
**Good ES:** "Todo el producto, de principio a fin"

**EN source:** "It depends on what you're trying to achieve"
**Bad ES:** "Depende en lo que estás tratando de lograr"
**Good ES:** "Depende de lo que quieras conseguir"

**EN source:** "I've been working on this for three years"
**Bad ES:** "He estado trabajando en esto por tres años"
**Good ES:** "Llevo tres años con esto"

#### 15. Preposition calques

| English         | Calque ES                       | Correct ES                     |
| --------------- | ------------------------------- | ------------------------------ |
| depend on       | depender en                     | depender de                    |
| consist of      | consistir de                    | consistir en                   |
| dream about     | soñar sobre                     | soñar con                      |
| think about     | pensar sobre                    | pensar en                      |
| interested in   | interesado en                   | interesado en (this one works) |
| insist on       | insistir en                     | insistir en (this one works)   |
| responsible for | responsable por                 | responsable de                 |
| different from  | diferente de (varies by region) | diferente de / distinto de     |

## 5. How this variant differs from sister variants

Region files: `es-ES.md` (Spain). Other variants (es-MX, es-AR, es-US and the rest) have no file yet: keep the requested variant and use this file as a starting point, verify its regional conventions (decimal separator, currency, address, vocabulary) and name the ones you could not verify. Ask for the region only when the request omits it and vocabulary, address or number format would change the result.

## 6. Terminology policy and authorities

- The Real Academia Española (RAE) and its Diccionario panhispánico de dudas settle spelling, grammar and number format. FundéuRAE answers current usage and new terms.
- Anglicisms: in tech and business, keep the terms professionals use (pattern 16, list in section 3). In formal text, prefer an established Spanish equivalent when one exists, and set unadapted foreign words in italics (native check).
- A client's glossary or style guide wins over all of this.

## 7. Examples

Pattern 22, a placeholder translated:

**EN source:** "Save {count} files?"
**Bad ES:** "¿Guardar {cuenta} archivos?"
**Good ES:** "¿Guardar {count} archivos?"

Pattern 21, formats left in English:

**EN source:** "Signups grew 12.5% to 1,250"
**Bad ES:** "Los registros crecieron 12.5% a 1,250"
**Good ES:** "Los registros crecieron un 12,5 % hasta 1250"

Pattern 19, a qualifier dropped:

**EN source:** "The beta, free for now, ships in March"
**Bad ES:** "La beta sale en marzo"
**Good ES:** "La beta, gratuita por ahora, sale en marzo"

## 8. Sources

Checked 2026-12-03:

- RAE, Diccionario panhispánico de dudas, "números" (grouping digits with a space, not a period or comma): https://www.rae.es/dpd/números
- RAE, Diccionario panhispánico de dudas, "punto" (decimal comma and point both valid): https://www.rae.es/dpd/punto
- RAE, Libro de estilo, "porcentajes" (space before %): https://www.rae.es/libro-estilo-lengua-española/porcentajes
- FundéuRAE on writing thousands, via EFE: https://www.swissinfo.ch/spa/fund%C3%A9urae-miles-y-millones-claves-de-escritura/48566582

Native check: the quotation order and the italics rule for loanwords were taken from secondary summaries of the RAE, not from its text.
