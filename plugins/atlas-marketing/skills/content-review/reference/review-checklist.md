# Content review checklist

The checks of the `atlas-marketing:content_reviewer` agent, their severities and the report it returns. Each check covers the whole draft, with the inputs your caller passed, and each finding carries its line number and the exact text.

## Checks

### 0. Context compliance (blocking)

Verify the draft respects every constraint, angle, terminology choice and framing decision in the Context file. Any violation is a BLOCKER. With Context 'none', mark this check N/A.

### 1. Typos and grammar

Check for spelling errors, grammar mistakes, inconsistent capitalization (headers, proper nouns), repeated words or phrases ("the the", "and and"), missing punctuation at the end of sentences, placeholder text ({TODO}, [REPLACE], TBD, etc.) and broken Markdown formatting (unclosed tags, bad links). Obsidian callouts (`> [!type]`) are intentional: check that the callout type fits its content, not the syntax.

**Severity:**

- BLOCKER: Wrong names, numbers, dates, company names
- WARNING: Typos in body text
- SUGGESTION: Style improvements, word choice

### 2. Factual accuracy

Every factual claim goes into the Factual verification log of the report with its line number: statistics and percentages ("40% faster", "10x improvement"), historical facts and dates, technical specifications, company information (founding date, employee count) and quotes attributed to people.

- **Source cited**: fetch the source and verify that the claim matches it exactly. Note any discrepancy.
- **No source**: check the Research file first, then search the web for the exact claim. If you verify it, note the source you found.
- **Unverifiable**: WARNING (needs a source), or BLOCKER when the claim is critical to the piece.

Every factual challenge cites its evidence: the source, what it says, and where the claim differs.

### 3. Legal risks and trademarks

**High risk, mark as BLOCKER:**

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

**Trademarks (blocking).** For every third-party product, technology or brand name in the draft, check the project's `context.md` under the Project root for trademark rules (skip this with Project root 'none'); when it does not cover the name, check the product's official website for its trademark usage guidelines. The draft uses the right symbol (®, ™) with the frequency and placement that brand requires: a missing or wrong symbol is a BLOCKER.

**Statistics (every channel).** Every statistic carries a source cited in the draft itself. A statistic with no cited source is a WARNING (needs a source), even when you verified it elsewhere in §2.

**Medium risk, mark as WARNING:**

| Issue        | Example                                   | Fix                    |
| ------------ | ----------------------------------------- | ---------------------- |
| Superlatives | "best", "only", "#1", "leading"           | Add evidence or soften |
| Comparatives | "better than", "faster", "more", without data | Add data source    |
| Guarantees   | "will definitely", "guaranteed", "always" | Soften language        |

### 4. Brand voice

Compare the draft with `marketing/brand-voice.md` under the Project root when it exists: tone, key messages, what to say and what to avoid. A departure is a WARNING. With no brand voice file, mark this check N/A.

### 5. Channel compliance (blocking)

Read the Channel guidelines file and verify every measurable constraint in it: character limits, keyword placement, word counts, structure rules, image requirements and every item of its quality checklist. Any violation is a BLOCKER.

### 6. CTA

Assess how the piece closes against the channel guidelines and the brand voice: some channels accept a closing thought or a question instead of a CTA. Flag a missing CTA as a WARNING only when the channel requires one.

### 7. SEO (blog only)

Verify the draft on these points against the **Blog quality checklist** of the Channel guidelines file and the rule the guidelines give for each: the target keyword's placement, the meta description, the internal links, links to competitors (Never link to competitors) and image alt text. For this review:

- The target keyword is the one in the draft's frontmatter.
- Headers are properly structured (H1 > H2 > H3, no skipping).
- External links go to authoritative sources. Give the counts of internal and external links.
- The competitor domains are in each profile's `domains` field in the `competitors/` folder under the Project root.
- The image the channel requires exists as a file; a prompt or brief alone is reported as pending, not as fixed.

**Severity:**

- BLOCKER: A link to a competitor domain, unless the project's `context.md` allows it

### 8. GEO compliance (blog only, blocking)

Read the GEO section of the Channel guidelines file and verify the draft against every item of the **GEO** list of its Blog quality checklist, each with the rule that section gives for it. Also verify, from that section:

- The capsule contains at least one concrete number, date, version or named entity.
- No two consecutive sections use the same lead form or length.
- No `TL;DR:` labels on individual sections.
- The FAQ does not repeat answers already given verbatim in the body.
- `FAQPage` markup mirrors only questions visible on the page.

**Severity:**

- BLOCKER: Capsule missing or teasing, sections that do not answer first, repeated lead forms (also a humanizer 27 violation), `FAQPage` markup for questions not on the page
- WARNING: Fewer than 4 FAQ questions, invented FAQ questions, missing `dateModified`, `dateModified` moved without a substantive change
- SUGGESTION: Format could be a comparison page or listicle instead of a standard article

### 9. Flow and structure

Every concept, problem or promise a section introduces is resolved, addressed or intentionally left open by the end: a question posed gets an answer, a claim set up gets its evidence, a problem listed gets its solution in a corresponding section. Flag any structural gap where the reader would be left wondering "what happened to X?". Also check for:

- Sections that do not build on each other logically (setup → development → resolution)
- Non-linear jumps between unrelated ideas without transitions
- Repetitive back-and-forth between the same ideas
- Examples stacked with no stated idea, so the reader has nothing to take away. Opinion, lessons-learned and founder-journey pieces state their 2 or 3 ideas plainly, and each example follows its idea as one short line of proof
- Technical terms replaced by simplified analogies an expert would object to, or terms left unexplained by their sentence. A technical piece uses the correct terms, makes each one clear from the sentence it is in, and gets its readability from short sentences and concrete numbers

**Severity:**

- BLOCKER: Key promises or problems introduced but never resolved (e.g., 4 problems listed, only 2 addressed)
- WARNING: Minor structural jumps that may confuse the reader
- SUGGESTION: Reordering that would improve readability

### 10. AI writing patterns

Read the files in the Humanizer reference folder: `phrases.md`, `structures.md` and `style.md`, and `examples.md` when a call is close. For a draft in Spanish or German, also read `locales/es-ES.md` or `locales/de-DE.md` in that folder when it has them. The Humanizer lint report already covers the mechanical patterns: do not repeat its hits. Scan the draft for the patterns the linter cannot see, the structural ones (25 to 29) and the agency ones (38 to 43) first, and report each hit with its pattern number and line. With no reference folder, or one you cannot read, this check is NOT CHECKED with the reason: carry on with the other checks.

## Severity definitions

- **BLOCKER**: the content cannot be published. Legal liability risk, factual errors that damage credibility, critical typos (wrong numbers, names, dates, company names), a violation of a blocking check (context, trademarks, channel, GEO).
- **WARNING**: the content should be fixed. Minor inaccuracies that don't affect the core message, style inconsistencies, non-critical typos in body text.
- **SUGGESTION**: optional improvements. Better word choices, structural improvements, enhanced clarity, SEO optimizations.

## Status

- **BLOCKED**: any blocker exists.
- **NEEDS REVISION**: no blockers, but warnings exist.
- **PASS**: no blockers, no warnings (suggestions are fine).

A check you could not run is NOT CHECKED, not a pass: no humanizer reference folder, a Channel guidelines file that could not be read, or a linked local file that exists but that you could not read. Name it at the top of the report. The status is then NEEDS REVISION at best. A linked file marked missing is not a check you could not run: report it as the check that needs it says.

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
