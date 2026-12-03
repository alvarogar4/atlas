# Spanish (es-ES)

Region file for Spain. Read `es.md` first: this file only adds what differs.

## 1. Locale and default register

When translating to Spanish, default to informal tú unless the context is clearly formal (legal, institutional, customer service to strangers).

The informal plural is vosotros ("¿Os ha llegado el correo?") in most of Spain, where ustedes is formal. In the Canary Islands and western Andalusia ustedes is also the informal plural: keep it for copy aimed at those readers.

## 2. Locale conventions

- Decimal separator: Spain uses comma (3,14), not period (3.14)
- Thousands separator: the period (1.000) is still common in Spain, but the RAE advises a space (1 000 000) and nothing in four-digit numbers (see `es.md`). Follow the client's style guide when it sets one.
- Currency: amount, space, sign: 13,66 €.
- Dates: 20 de octubre de 2026, or 20/10/2026 in tables.
- Times: 24-hour clock in writing, 14:30 (native check for marketing copy, where "a las 2 de la tarde" also appears).

## 3. Interference traps by source language

### From English

#### 9. Stiff/dictionary vocabulary

| English         | Dictionary ES  | What people say                 |
| --------------- | -------------- | ------------------------------- |
| different       | diferente      | distinto                        |
| the whole thing | la cosa entera | todo                            |
| to get (obtain) | obtener        | conseguir / pillar              |
| to help         | ayudar         | echar una mano / echar un cable |
| a lot           | mucho          | un montón / bastante            |
| really (adverb) | realmente      | de verdad / la verdad es que    |
| obviously       | obviamente     | está claro que / vamos          |
| I mean          | quiero decir   | o sea / vamos                   |
| to figure out   | averiguar      | descubrir / entender / pillar   |
| to show         | mostrar        | enseñar                         |

**EN source:** "I really need to figure out a different approach"
**Bad ES:** "Realmente necesito averiguar un enfoque diferente"
**Good ES:** "De verdad que necesito encontrar otra forma de hacerlo"

#### 10. Word order mirroring

English keeps a strict SVO order; Spanish moves elements more freely for naturalness or emphasis.

**EN source:** "I always have coffee before work"
**Bad ES:** "Yo siempre tengo café antes del trabajo"
**Good ES:** "Siempre me tomo un café antes de currar" / "Antes de trabajar siempre me tomo un café"

**EN source:** "The new strategy quickly showed results"
**Bad ES:** "La nueva estrategia rápidamente mostró resultados"
**Good ES:** "La nueva estrategia dio resultados enseguida"

#### 13. Sentence structure mirroring

What works as one sentence in English might be better as two in Spanish, or vice versa.

**EN source:** "When I started my career, I thought consulting was boring, but after spending three years at it, I changed my mind completely."
**Bad ES:** "Cuando empecé mi carrera, pensé que la consultoría era aburrida, pero después de pasar tres años en ella, cambié mi opinión completamente."
**Good ES:** "Al principio de mi carrera la consultoría me parecía un rollo. Tres años después, había cambiado totalmente de opinión."

#### 14. Cultural reference opacity

**EN source:** "It's like trying to boil the ocean"
**Bad ES:** "Es como intentar hervir el océano"
**Good ES:** "Es como intentar abarcar todo" / "Es querer comerse el mundo"

**EN source:** "Think of it as the IRS of data governance"
**Bad ES:** "Piensa en ello como la IRS de la gobernanza de datos"
**Good ES:** "Es como la Hacienda de la gobernanza de datos"

## 4. False friends and calques by source language

Nothing beyond `es.md`.

## 5. How this variant differs from sister variants

- Address: vosotros for the informal plural in most of Spain; the Canary Islands, western Andalusia and Latin America use ustedes for both.
- Vocabulary: ordenador (computadora in most of Latin America), móvil (celular), coche (carro or auto), vale for "okay". Colloquial words in the examples (currar, pillar, flipar, un rollo) are from Spain.
- Numbers: decimal comma (3,14), where Mexico and some other countries use a point (native check per country).
- Institutions: Hacienda or the Agencia Tributaria for taxes, the AEPD for data protection.

## 6. Terminology policy and authorities

Nothing beyond `es.md`.

## 7. Examples

Voice preservation:

**Match energy, not words.** If the source says "This blew my mind", don't write "Esto voló mi mente." Write "Esto me dejó flipado" or "Esto me dejó loco."

**First person stays first person.** "I think..." = "Creo que..." not "Se podría argumentar que..."

Pattern 4, the informal plural for readers in most of Spain:

**EN source:** "Did you all get the invite?"
**Bad ES:** "¿Ustedes recibieron la invitación?"
**Good ES:** "¿Os ha llegado la invitación?"

## 8. Sources

Checked 2026-12-03:

- RAE, Diccionario panhispánico de dudas, "punto" (Spain uses the decimal comma): https://www.rae.es/dpd/punto
- RAE, Diccionario panhispánico de dudas, "números": https://www.rae.es/dpd/números

Native check: the decimal point by country and the time format in marketing copy.
