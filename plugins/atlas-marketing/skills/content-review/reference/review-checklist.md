# Content review checklist

The checks the `atlas-marketing:content_reviewer` agent runs, their severities and the one report it returns. Run every check, in order, on the whole draft. Each finding carries its line number and the exact text.

## Checks

### 0. Context compliance

The draft respects every constraint, angle, terminology choice and framing decision in the Context file. Any violation is a BLOCKER. With Context 'none', N/A.

### 1. Typos and grammar

Spelling, grammar, inconsistent capitalization, broken Markdown or links, placeholder text ({TODO}, [REPLACE], TBD), repeated words, missing end punctuation. Obsidian callouts (`> [!type]`) are intentional: check only that the type fits the content.

BLOCKER: a wrong name, number, date or company name, or a placeholder. WARNING: a typo in body text. SUGGESTION: style and word choice.

### 2. Factual accuracy

Check every factual claim (statistics, dates, quotes, specifications, company information). A claim with a cited source: fetch the source and check the claim matches it exactly. With none: check the Research file, then search the web for the exact claim and note what you find. Unverifiable: WARNING, or BLOCKER when the piece depends on it. Log every claim in the Factual verification log, with the source checked and what it says.

### 3. Legal risks and trademarks

BLOCKER:

| Issue | Look for | Fix |
| --- | --- | --- |
| Competitor claims without citation | "than [Company]", "unlike [Company]" | Add a source or remove |
| Medical advice | "cure", "treat", "heal", "diagnose" | Add "Consult a healthcare professional" |
| Financial advice | "invest", "buy", "profit", "returns" | Add a "Not financial advice" disclaimer |
| Defamatory statements | "fraud", "scam", "dishonest", "illegal" | Remove or cite legal proceedings |
| Copyright | Quotes over 50 words without attribution, unlicensed images | Add the source or shorten |
| Privacy | Email addresses, phone numbers | Remove or redact |
| Identifiable person without consent | A name, or a role plus a date or event that points to one person | Get consent, or describe it as a pattern |
| Trademarks | A third-party product name without the ® or ™ its owner requires | Apply the symbol its guidelines require |

For trademarks, list every third-party product or brand name. Check the project's `context.md` for rules on it (skip with Project root 'none'), and the owner's official usage guidelines for the names it does not cover: symbol, frequency and placement.

WARNING: a statistic with no source cited in the draft itself, even one you verified; superlatives ("best", "only", "#1") without evidence; comparatives ("faster", "better than") without data; guarantees ("guaranteed", "always").

### 4. Brand voice

Compare the draft with `marketing/brand-voice.md` under the Project root: tone, key messages, what to say and avoid. A departure is a WARNING. No brand voice file: N/A.

### 5. Channel compliance

Check every rule in the Channel guidelines file, its quality checklist included. A broken measurable rule (a limit, a count, a required element) is a BLOCKER. An item another check rates (CTA, brand voice, GEO) takes that check's severity, and a judgment call (a hook that grabs attention) is a WARNING.

### 6. CTA

Judge the close against the channel guidelines and the brand voice: some channels accept a closing thought or a question instead. A missing CTA is a WARNING only where the channel requires one.

### 7. SEO (blog only)

The keyword from the frontmatter in the title, the first 100 words and at least one H2; a meta description of 150-160 characters with the keyword; no skipped heading level; internal links (all public on the release day) and external links to authoritative sources, with both counts; alt text on images; the required image exists as a file (a prompt or a brief alone is pending). A link to a competitor domain or its subdomains, `nofollow` or not, is a BLOCKER unless the project's `context.md` allows it (the domains are in each profile's `domains` field in `competitors/` under the Project root).

### 8. GEO (blog only)

Check every item of the GEO checklist in the Channel guidelines.

BLOCKER: the capsule missing or teasing, sections that don't answer first, repeated lead forms (also humanizer 27), `FAQPage` markup for questions not on the page. WARNING: 1 to 3 FAQ questions (no FAQ is fine when the draft has no real questions yet: it waits for the first refresh), invented FAQ questions, a missing `dateModified`, or one moved without a substantive change. SUGGESTION: a comparison page or a listicle would fit better.

### 9. Flow and structure

Every problem, question or promise a section raises is resolved or left open on purpose, and the sections progress without unrelated jumps. Opinion and lessons-learned pieces state their 2 or 3 ideas plainly, each example a short line of proof after its idea. A technical piece uses the correct terms and gets its readability from short sentences and concrete numbers, never from analogies an expert would object to.

BLOCKER: a key promise or problem raised and never resolved. WARNING: a jump that may confuse the reader. SUGGESTION: a better order.

### 10. AI writing patterns

Read `phrases.md`, `structures.md` and `style.md` in the Humanizer reference folder (`examples.md` when a call is close), and `locales/es-ES.md` or `locales/de-DE.md` for a draft in that language. Skip the lint report's hits. Scan for what the linter cannot see, the structural patterns (25 to 29) and the agency ones (38 to 43) first, and report each hit with its pattern number and line. With no readable reference folder, this check is NOT CHECKED with the reason.

## Status

- **BLOCKED**: any blocker.
- **NEEDS REVISION**: no blockers, but warnings.
- **PASS**: no blockers and no warnings (suggestions are fine).

A check you could not run is NOT CHECKED, never a pass: no humanizer reference folder, an unreadable Channel guidelines file, or a linked local file that exists but cannot be read. Name it at the top; the status is then NEEDS REVISION at best. A linked file marked missing is a finding of the check that needs it.

## Report

Return the review as text in this one format, and nothing else. Order findings within each severity by risk: legal, factual, typos, SEO, style.

```markdown
# Content review: {Title}

**Draft**: `{the Draft path}`
**Channel**: {channel}
**Status**: {PASS | NEEDS REVISION | BLOCKED}
**Not checked**: {each check that could not run, with the reason; or 'none'}

## Checks

| Check | Status | Blockers | Warnings | Suggestions |
| --- | --- | --- | --- | --- |
| Context compliance | {PASS / ISSUES FOUND / N/A} | {n} | {n} | {n} |
| Typos and grammar | {PASS / ISSUES FOUND} | {n} | {n} | {n} |
| Factual accuracy | {PASS / ISSUES FOUND} | {n} | {n} | {n} |
| Legal and trademarks | {PASS / ISSUES FOUND} | {n} | {n} | {n} |
| Brand voice | {PASS / ISSUES FOUND / N/A} | {n} | {n} | {n} |
| Channel compliance | {PASS / ISSUES FOUND / NOT CHECKED} | {n} | {n} | {n} |
| CTA | {PASS / ISSUES FOUND} | {n} | {n} | {n} |
| SEO (blog) | {PASS / ISSUES FOUND / N/A} | {n} | {n} | {n} |
| GEO (blog) | {PASS / ISSUES FOUND / N/A / NOT CHECKED} | {n} | {n} | {n} |
| Flow and structure | {PASS / ISSUES FOUND} | {n} | {n} | {n} |
| AI writing patterns | {PASS / ISSUES FOUND / NOT CHECKED} | {n} | {n} | {n} |
| **Total** | | **{n}** | **{n}** | **{n}** |

GEO, for a blog: capsule {extractable | teasing | missing}; section leads {n} of {n} answer-first, {n} distinct lead forms; FAQ {n} questions, {n} flagged as invented.

## Blockers

1. **Line {X}**, "{exact text}". Check: {check}. Issue: {the problem}. Risk: {consequence}. Fix: {specific fix}

## Warnings

1. **Line {X}**, "{exact text}". Check: {check}. Issue: {the problem}. Fix: {fix}

## Suggestions

1. **Line {X}**: {idea}

## AI writing patterns

{Each hit with its pattern number and line; or, for NOT CHECKED, the reason}

## Factual verification log

| Claim | Line | Source cited | Verified | Evidence |
| --- | --- | --- | --- | --- |
| "{claim}" | {n} | {yes/no} | {yes/no/unable} | {the source checked and what it says} |
```
