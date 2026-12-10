# Content review checklist

The checks the `atlas-marketing:content_reviewer` agent runs on the inputs its caller passes, their severities and the one report it returns. Run every check, in order, on the whole draft. Each finding carries its line number and the exact text.

## Checks

### 0. Context compliance (blocking)

The draft respects every constraint, angle, terminology choice and framing decision in the Context file. Any violation is a BLOCKER. With Context 'none', N/A.

### 1. Typos and grammar

Spelling, grammar, inconsistent capitalization (headers, proper nouns), broken Markdown (unclosed tags, bad links), placeholder text ({TODO}, [REPLACE], TBD), repeated words, missing end punctuation. Obsidian callouts (`> [!type]`) are intentional: check that the callout type fits its content, never flag the syntax.

BLOCKER: a wrong name, number, date or company name. WARNING: a typo in body text. SUGGESTION: style and word choice.

### 2. Factual accuracy

List every factual claim (statistics, dates, quotes, technical specifications, company information) with its line. A claim with a cited source: fetch the source and check that the claim matches it exactly. With none: check the Research file, then search the web for the exact claim, and note the source you find. Unverifiable: WARNING (needs a source), or BLOCKER when the claim is critical to the piece. Log every claim in the Factual verification log of the report; every factual challenge cites the source, what it says and where the claim differs.

### 3. Legal risks and trademarks

High risk, BLOCKER:

| Issue                              | Search for / example                         | Fix                                     |
| ---------------------------------- | -------------------------------------------- | --------------------------------------- |
| Competitor claims without citation | "than [Company]", "unlike [Company]", "X is slower than us" | Add benchmark source or remove |
| Medical advice                     | "cure", "treat", "heal", "diagnose"          | Add "Consult a healthcare professional" |
| Financial advice                   | "invest", "buy", "profit", "returns"         | Add "Not financial advice" disclaimer   |
| Defamatory statements              | "fraud", "scam", "dishonest", "illegal"      | Remove or cite legal proceedings        |
| Copyright                          | Quotes over 50 words without attribution, unlicensed images | Add source or shorten quote |
| Privacy/PII                        | Email addresses, phone numbers               | Remove or redact                        |
| Identifiable person without consent | A name, or a role plus a date or event that points to one person | Get consent, or describe it as a pattern |
| Missing or wrong trademark symbol  | A third-party product name without the ® or ™ its owner requires | Apply the symbol the brand's guidelines require |

**Trademarks (blocking).** List every third-party product, technology or brand name in the draft. For each, check the project's `context.md` under the Project root for trademark rules (skip with Project root 'none'); when it does not cover the name, check the product's official website for its trademark usage guidelines. The draft uses the right symbol (®, ™) with the frequency and placement that brand requires. A missing or wrong symbol is a BLOCKER.

**Statistics (every channel).** Every statistic carries a source cited in the draft itself. One with no cited source is a WARNING, even when you verified it in check 2.

Medium risk, WARNING:

| Issue        | Example                                   | Fix                    |
| ------------ | ----------------------------------------- | ---------------------- |
| Superlatives | "best", "only", "#1", "leading"           | Add evidence or soften |
| Comparatives | "better than", "faster", "more", without data | Add data source    |
| Guarantees   | "will definitely", "guaranteed", "always" | Soften language        |

### 4. Brand voice

Compare the draft with `marketing/brand-voice.md` under the Project root: tone, key messages, what to say and what to avoid. A departure is a WARNING. No brand voice file: N/A.

### 5. Channel compliance (blocking)

Check every measurable rule in the Channel guidelines file: character limits, keyword placement, word counts, structure, image requirements and every item of its quality checklist. Any violation is a BLOCKER.

### 6. CTA

Judge the close against the channel guidelines and the brand voice: some channels accept a closing thought or a question instead of a CTA. A missing CTA is a WARNING only when the channel requires one.

### 7. SEO (blog only)

The target keyword (from the frontmatter) in the title, the first 100 words and at least one H2; a meta description of 150-160 characters with the keyword; headings that skip no level (H1 > H2 > H3); internal links to related content, all public on the release day, and external links to authoritative sources (give both counts); alt text on images; the image the channel requires exists as a file (a prompt or a brief alone is reported as pending, not as fixed). No link to a competitor domain or its subdomains, `nofollow` or not (the channel guidelines → Never link to competitors; the domains are in each profile's `domains` field in `competitors/` under the Project root): a BLOCKER, unless the project's `context.md` allows it.

### 8. GEO compliance (blog only, blocking)

Check the GEO section of the Channel guidelines file, item by item:

- [ ] Answer capsule present, 40-80 words, positioned before the table of contents (if any)
- [ ] No hand-written table of contents when the site already generates one
- [ ] Capsule is self-contained and survives extraction (names its subject, no unresolved "it" or "this")
- [ ] Capsule answers the core question rather than teasing it
- [ ] Capsule contains at least one concrete number, date, version, or named entity
- [ ] Every H2 section opens by answering that section's question
- [ ] Lead forms vary (no two consecutive sections use the same form or length)
- [ ] No `TL;DR:` labels on individual sections
- [ ] No section opener depends on a pronoun from the previous section
- [ ] FAQ present with 4-8 questions, each answered in 40-60 self-contained words
- [ ] FAQ questions are real, not invented to fill the section
- [ ] FAQ does not repeat answers already given verbatim in the body
- [ ] `Article`/`BlogPosting` and `FAQPage` JSON-LD specified with `dateModified`
- [ ] `FAQPage` markup mirrors only questions visible on the page
- [ ] Statistics and quotes carry inline sources
- [ ] Comparison content: table has no empty cells, competitor strengths section present

BLOCKER: capsule missing or teasing, sections that don't answer first, repeated lead forms (also humanizer 27), `FAQPage` markup for questions not on the page. WARNING: fewer than 4 FAQ questions, invented FAQ questions, missing `dateModified`, `dateModified` moved without a substantive change. SUGGESTION: the piece could be a comparison page or a listicle instead of a standard article.

### 9. Flow and structure

Every concept, problem or promise a section introduces is resolved, addressed or left open on purpose by the end (a question gets an answer, a claim its evidence), and the sections progress from setup to development to resolution without unrelated jumps or back-and-forth. Opinion, lessons-learned and founder-journey pieces state their 2 or 3 ideas plainly, each example following its idea as one short line of proof; stacked examples with no stated idea leave the reader nothing. A technical piece uses the correct terms, makes each clear from its sentence, and gets its readability from short sentences and concrete numbers, never from analogies an expert would object to.

BLOCKER: a key promise or problem introduced and never resolved (4 problems listed, 2 addressed). WARNING: a jump that may confuse the reader. SUGGESTION: a reordering that reads better.

### 10. AI writing patterns

Read the files in the Humanizer reference folder: `phrases.md`, `structures.md` and `style.md`, and `examples.md` when a call is close; for a draft in Spanish or German, also `locales/es-ES.md` or `locales/de-DE.md` there when it has them. The Humanizer lint report already covers the mechanical patterns: don't repeat its hits. Scan for the patterns the linter cannot see, the structural ones (25 to 29) and the agency ones (38 to 43) first, and report each hit with its pattern number and line. With no reference folder, or one you cannot read, this check is NOT CHECKED with the reason; carry on with the others.

## Severity

- **BLOCKER**, the content cannot be published: legal risk, a factual error that hurts credibility, a critical typo (wrong number, name, date or company), a violation of a blocking check (context, trademarks, channel, GEO).
- **WARNING**, it should be fixed: a minor inaccuracy that leaves the core message intact, a style inconsistency, a typo in body text.
- **SUGGESTION**, optional: better words, structure, clarity, SEO.

## Status

- **BLOCKED**: any blocker. Never approve content with a blocker.
- **NEEDS REVISION**: no blockers, but warnings.
- **PASS**: no blockers and no warnings (suggestions are fine).

A check you could not run is NOT CHECKED, never a pass: no humanizer reference folder, a Channel guidelines file that could not be read, or a linked local file that exists but that you could not read. Name it at the top of the report; the status is then NEEDS REVISION at best. A linked file marked missing is not a check you could not run: report it as the check that needs it says.

## Report

Return the review as text in this one format, and nothing else. Order findings within each severity by risk: legal, then factual, then typos, then SEO, then style.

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

## Blockers (fix before publishing)

1. **Line {X}**, "{exact text}". Check: {check}. Issue: {the problem}. Risk: {consequence if not fixed}. Fix: {specific recommendation}

## Warnings (should fix)

1. **Line {X}**, "{exact text}". Check: {check}. Issue: {the problem}. Fix: {recommendation}

## Suggestions (optional)

1. **Line {X}**: {improvement idea}

## AI writing patterns

{Each hit with its pattern number and line; or, for NOT CHECKED, the reason}

## Factual verification log

| Claim | Line | Source cited | Verified | Evidence |
| --- | --- | --- | --- | --- |
| "{claim text}" | {n} | {yes/no} | {yes/no/unable} | {the source checked and what it says} |

## Strengths

- {what works and should stay}
```
