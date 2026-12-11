# Email writing guidelines

The rules for an email: its anatomy, the subject line and preheader, the types and their lengths, the CTA and the quality checklist.

## Email anatomy

```
┌─────────────────────────────────────┐
│ FROM: Name <email@domain.com>       │
│ SUBJECT: 30-50 characters           │
│ PREHEADER: 40-90 characters         │
├─────────────────────────────────────┤
│ OPENING: Hook in first line         │
│                                     │
│ BODY: One main message              │
│                                     │
│ CTA: Clear, single action           │
│                                     │
│ P.S.: Optional reinforcement        │
└─────────────────────────────────────┘
```

- **Subject**: 30-50 characters (desktop shows about 60, mobile 30-40).
- **Preheader**: 40-90 characters. It never repeats the subject, it adds to it. Blank spaces after it keep the body text from bleeding in.
- **CTA**: one primary action, above the fold and repeated at the end, and usable in the plain-text version. The button names what the reader gets ("Get my free checklist", not "Click here").

## Email types

| Type | Format | Length |
| --- | --- | --- |
| Newsletter | Consistent format, 1-3 sections, value-first | 200-500 words |
| Promotional | Clear offer, benefit-focused, single CTA | 50-150 words |
| Nurture/Welcome | Personal intro, set expectations, soft CTA | 150-250 words |
| Transactional | Clear purpose, essential info only | Brief |
| Sales | Benefit-focused, social proof | 150-300 words |

A launch sequence runs five days: day 1 the problem, 2 a tease of the solution, 3 proof, 4 the details (pricing, what's included, risk reversal), 5 the close (deadline, recap, final CTA). Each email is 150-200 words with one idea.

## Email frontmatter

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

## Image requirements

None, unless the content brief asks for visual assets.

## Email quality checklist

- [ ] Subject line is 30-50 characters
- [ ] Preheader complements (not repeats) subject
- [ ] First line hooks attention
- [ ] One main message per email
- [ ] Single primary CTA
- [ ] CTA copy is action-oriented
- [ ] Conversational tone
- [ ] Paragraphs are short (1-3 sentences)
- [ ] No spam trigger words
- [ ] Mobile-friendly formatting
- [ ] P.S. line adds value (if included)

## What to avoid

Competing CTAs, walls of text, a corporate tone, images without alt text, a subject the content doesn't deliver, and no unsubscribe link (required by law).
