# Email writing guidelines

## Email anatomy

```
FROM: Name <email@domain.com>
SUBJECT: 30-50 characters
PREHEADER: 40-90 characters
OPENING: Hook in first line
BODY: One main message
CTA: Clear, single action
P.S.: Optional reinforcement
```

## Subject line formulas

Visible characters: 60 on desktop, 30-40 on mobile. Optimal: 30-50 characters.

Formulas that work: question ("What's holding your business back?"), number + benefit ("3 ways to double your conversion rate"), how-to ("How I grew to 10K subscribers in 90 days"), curiosity gap ("The mistake everyone makes (and how to fix it)"), urgency ("Last chance: Offer ends tonight"), personalization ("[Name], your weekly growth tips"), story tease ("I almost quit yesterday..."), direct benefit ("Get more done in less time").

- **Increase opens**: "Free" (+10%), numbers (+57%), personalized names (+29%), "You/Your".
- **Decrease opens**: "Newsletter" (-18.7%), all caps, excessive punctuation, spam triggers.

## Preheader text

40-90 characters. Never repeat the subject line: complement it with curiosity or a benefit. Add blank spaces after it so body text does not bleed in.

## Email types

| Type | Format | Length |
| --- | --- | --- |
| Newsletter | Consistent format, 1-3 sections, value-first | 200-500 words |
| Promotional | Clear offer, benefit-focused, single CTA | 50-150 words |
| Nurture/Welcome | Personal intro, set expectations, soft CTA | 150-250 words |
| Transactional | Clear purpose, essential info only | Brief |
| Sales | Benefit-focused, social proof | 150-300 words |

## Email structure (AIDA)

```
ATTENTION: Subject + First line hooks
INTEREST: Why should they care?
DESIRE: Paint the benefit/outcome
ACTION: Clear CTA
```

Open with a direct statement ("I have something important to share..."), a question, a story, a personalized line ("I noticed you downloaded our guide...") or a benefit. Never start with "I hope this email finds you well", "Just checking in", "It's been a while since..." or a generic greeting.

## CTA best practices

- One primary action per email: the primary CTA above the fold, repeated at the end.
- Button copy names the action and its benefit: "Get my free checklist" not "Click here", "Start my trial" not "Submit", "See how it works" not "Learn more", "Download the playbook" not "Download".
- Data: a single CTA gets 371% more clicks, personalized CTAs convert 202% better, and "Get Started" beats "Book a Demo" by 111%.

## The P.S. line

One of the most-read parts of an email. Use it to reinforce the main offer, add urgency, carry a secondary CTA or add a personal touch.

## 5-day launch sequence

| Day | Purpose | Hook |
| --- | --- | --- |
| 1 | Agitate the problem | Make them feel the pain |
| 2 | Tease the solution | Paint the "after" picture |
| 3 | Show proof | Case studies, testimonials |
| 4 | Details | Pricing, what's included, risk reversal |
| 5 | Close | Deadline, recap benefits, final CTA |

Each email: 150-200 words, one idea, a curiosity-driven subject line.

## Email frontmatter

```yaml
---
channel: "email"
topic: "{topic}"
project: { project }
status: draft
created: { ISO timestamp }
email_type: { newsletter|promotional|nurture|transactional }
subject_line: "{subject}"
preheader: "{preheader}"
cta_primary: "{cta text}"
---
```

## Image requirements

No images required unless the content brief explicitly specifies visual assets.

## Email quality checklist

- [ ] Subject line is 30-50 characters
- [ ] Preheader complements (not repeats) subject
- [ ] First line hooks attention
- [ ] One main message per email
- [ ] Single primary CTA
- [ ] CTA copy is action-oriented
- [ ] Conversational tone (read aloud test)
- [ ] Paragraphs are short (1-3 sentences)
- [ ] No spam trigger words
- [ ] Mobile-friendly formatting
- [ ] P.S. line adds value (if included)

## What to avoid

- No unsubscribe link (required by law)
- Images without alt text
- Subject lines that don't match content
- A corporate or formal tone, and walls of text without line breaks
