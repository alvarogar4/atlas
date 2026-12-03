# Content review checklist

Patterns and checklists for content quality control. Used by the `atlas-marketing:content_reviewer` agent.

## Review categories

### 1. typos & grammar

**Check for:**

- Spelling errors
- Grammar mistakes
- Inconsistent capitalization (headers, proper nouns)
- Broken markdown formatting (unclosed tags, bad links)
- Placeholder text ({TODO}, [REPLACE], TBD, etc.)
- Repeated words/phrases ("the the", "and and")
- Missing punctuation at end of sentences

**Severity:**

- BLOCKER: Wrong names, numbers, dates, company names
- WARNING: Typos in body text
- SUGGESTION: Style improvements, word choice

### 2. legal risks

**HIGH RISK - Mark as BLOCKER:**

| Issue                              | Example                         | Fix                                     |
| ---------------------------------- | ------------------------------- | --------------------------------------- |
| Competitor claims without citation | "X is slower than us"           | Add benchmark source or remove          |
| Medical advice                     | "This cures headaches"          | Add "Consult a healthcare professional" |
| Financial advice                   | "Invest in X"                   | Add "Not financial advice" disclaimer   |
| Defamatory statements              | "Company X is fraudulent"       | Remove or cite legal proceedings        |
| Copyright                          | Long quotes without attribution | Add source or shorten quote             |
| Privacy/PII                        | Email addresses, phone numbers  | Remove or redact                        |
| Identifiable person without consent | A name, or a role plus a date or event that points to one person | Get consent, or describe it as a pattern |

**MEDIUM RISK - Mark as WARNING:**

| Issue        | Example                         | Fix                    |
| ------------ | ------------------------------- | ---------------------- |
| Superlatives | "best", "only", "#1"            | Add evidence or soften |
| Comparatives | "better than", "faster than"    | Add data source        |
| Guarantees   | "will definitely", "guaranteed" | Soften language        |

### 3. factual accuracy

**Process:**

1. Extract all factual claims (statistics, dates, quotes, company info)
2. For each claim:
   - Is source cited? If yes, verify claim matches source
   - If no source, search web to verify
   - Flag unverifiable claims

**Common claims to verify:**

- Statistics and percentages ("40% faster", "10x improvement")
- Historical facts and dates
- Technical specifications
- Company information (founding date, employee count)
- Quotes attributed to people

### 4. SEO compliance (Blog only)

**Checklist:**

- [ ] Target keyword in title
- [ ] Target keyword in first 100 words
- [ ] Target keyword in at least one H2
- [ ] Meta description present (150-160 chars)
- [ ] Meta description includes keyword
- [ ] Headers properly structured (H1 > H2 > H3, no skipping)
- [ ] Internal links to related content, all public on the release day
- [ ] External links to authoritative sources
- [ ] No links to competitor domains or their subdomains, `nofollow` or not (`../content/channels/blog.md` → Never link to competitors)
- [ ] Images have alt text (if applicable)
- [ ] The image the channel requires exists as a file; a prompt or brief alone is reported as pending, not as fixed

**Severity:**

- BLOCKER: A link to a competitor domain, unless the project's `context.md` allows it

### 5. GEO compliance (Blog only)

Read the GEO section of `../content/channels/blog.md` and verify against its checklist. This is a systematic pass, not a spot check.

**Checklist:**

- [ ] Answer capsule present, 40-80 words, positioned before the table of contents (if any)
- [ ] No hand-written table of contents when the site already generates one
- [ ] Capsule is self-contained (names its subject, no unresolved "it" or "this")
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

**Severity:**

- BLOCKER: Capsule missing or teasing, sections that do not answer first, repeated lead forms (also a humanizer 27 violation), `FAQPage` markup for questions not on the page
- WARNING: Fewer than 4 FAQ questions, invented FAQ questions, missing `dateModified`, `dateModified` moved without a substantive change
- SUGGESTION: Format could be a comparison page or listicle instead of a standard article

### 6. flow & structure

**Check for:**

- Ideas introduced in one section that are never resolved or addressed in a later section (orphaned concepts)
- Problems listed in one section that aren't matched by solutions in a corresponding section
- Non-linear jumps between unrelated ideas without transitions
- Sections that don't build on each other logically
- Repetitive back-and-forth between the same ideas
- Examples stacked with no stated idea, so the reader has nothing to take away. Opinion, lessons-learned and founder-journey pieces state their 2 or 3 ideas plainly, and each example follows its idea as one short line of proof
- Technical terms replaced by simplified analogies an expert would object to, or terms left unexplained by their sentence. A technical piece uses the correct terms, makes each one clear from the sentence it is in, and gets its readability from short sentences and concrete numbers

**Process:**

1. List all concepts, problems, or promises introduced in each section
2. Verify each is resolved, addressed, or intentionally left open by the end
3. Check that sections follow a logical progression (setup → development → resolution)
4. Flag any structural gaps where the reader would be left wondering "what happened to X?"

**Severity:**

- BLOCKER: Key promises or problems introduced but never resolved (e.g., 4 problems listed, only 2 addressed)
- WARNING: Minor structural jumps that may confuse the reader
- SUGGESTION: Reordering that would improve readability

## Review output template

```yaml
---
reviewed: {ISO timestamp}
content_file: {relative path}
channel: {blog|email|linkedin|twitter|hackernews|social}
status: {pass|needs_revision|blocked}
reviewer: {atlas-marketing:content_reviewer | fresh subagent given its file | self-review}
---

# Content Review: {Title}

## Summary

| Category | Blockers | Warnings | Suggestions |
|----------|----------|----------|-------------|
| Typos/Grammar | {n} | {n} | {n} |
| Legal | {n} | {n} | {n} |
| Factual | {n} | {n} | {n} |
| SEO | {n} | {n} | {n} |
| GEO | {n} | {n} | {n} |
| AI patterns | {n} | {n} | {n} |
| **Total** | **{n}** | **{n}** | **{n}** |

**Status**: {PASS / NEEDS REVISION / BLOCKED}
**Not checked**: {each check that could not run, with the reason; or 'none'. Anything listed here makes the status NEEDS REVISION at best}

## Blockers (MUST FIX before publishing)

### 1. {Issue title}
- **Location**: Line {X}, "{exact text}"
- **Category**: {legal|factual|typo|seo|geo|ai-pattern}
- **Issue**: {description of the problem}
- **Risk**: {potential consequence if not fixed}
- **Fix**: {specific recommendation}

## Warnings (SHOULD FIX)

### 1. {Issue title}
- **Location**: Line {X}
- **Category**: {category}
- **Issue**: {description}
- **Fix**: {recommendation}

## Suggestions (CONSIDER for quality)

### 1. {Suggestion}
- **Location**: Line {X}
- **Suggestion**: {improvement idea}

## AI Writing Patterns

**Status**: {PASS | ISSUES FOUND | NOT CHECKED}
{Each hit with its pattern number and line. For NOT CHECKED, the reason: no humanizer reference folder, or one that could not be read}

## Legal Checklist

- [ ] No unverified claims about competitors
- [ ] No medical/financial advice without disclaimers
- [ ] All statistics have sources cited
- [ ] No potentially defamatory statements
- [ ] Copyright compliance (quotes attributed, images licensed)
- [ ] No PII exposure

## Factual Verification Log

| Claim | Line | Source Cited | Verified | Notes |
|-------|------|--------------|----------|-------|
| "{claim text}" | {n} | {yes/no} | {yes/no/unable} | {verification details} |

---
*Reviewed: {timestamp} by {the reviewer named in the frontmatter}*
```

## Severity definitions

**BLOCKER** - Content CANNOT be published:

- Legal liability risk
- Factual errors that damage credibility
- Critical typos (wrong numbers, names, dates, company names)

**WARNING** - Content SHOULD be fixed:

- Minor inaccuracies that don't affect core message
- Style inconsistencies
- Non-critical typos in body text

**SUGGESTION** - Optional improvements:

- Better word choices
- Structural improvements
- Enhanced clarity
- SEO optimizations
