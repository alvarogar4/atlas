# Email writing guidelines

The rules for an email: the subject line and preheader, the types and their lengths, the CTA and the checklist.

## Anatomy

- **Subject**: 30-50 characters (desktop shows about 60, mobile 30-40), delivering what the content does.
- **Preheader**: 40-90 characters. It adds to the subject and never repeats it; blank spaces after it keep the body from bleeding in.
- **Opening**: the hook in the first line.
- **Body**: one main message, in short paragraphs (1-3 sentences) and a conversational tone.
- **CTA**: one primary action, above the fold and repeated at the end, usable in the plain-text version. The button names what the reader gets ("Get my free checklist", not "Click here").
- **P.S.**: optional, only when it adds value.
- **Unsubscribe link**: always, as the law requires.

## Types

| Type | Format | Length |
| --- | --- | --- |
| Newsletter | Consistent format, 1-3 sections, value-first | 200-500 words |
| Promotional | Clear offer, benefit-focused, single CTA | 50-150 words |
| Nurture/Welcome | Personal intro, set expectations, soft CTA | 150-250 words |
| Transactional | Clear purpose, essential info only | Brief |
| Sales | Benefit-focused, social proof | 150-300 words |

A launch sequence runs five days: day 1 the problem, 2 a tease of the solution, 3 proof, 4 the details (pricing, what's included, risk reversal), 5 the close (deadline, recap, final CTA). Each email is 150-200 words with one idea.

## Image requirements

None, unless the brief asks for visual assets; images always carry alt text.

## Frontmatter

```yaml
---
channel: "email"
topic: "{topic}"
project: { project }
status: draft
created: { ISO timestamp }
email_type: { newsletter|promotional|nurture|transactional|sales }
subject_line: "{subject}"
preheader: "{preheader}"
cta_primary: "{cta text}"
---
```

## Quality checklist

- [ ] Subject 30-50 characters, preheader 40-90 that complements it
- [ ] First line hooks
- [ ] One main message and a single primary CTA with action copy
- [ ] Word count within its type's range
- [ ] No spam trigger words; reads well on a phone
- [ ] Unsubscribe link present
