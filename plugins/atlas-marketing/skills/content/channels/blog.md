# Blog writing guidelines

## Blog structure

### Standard blog post

```
1. Hero image (schema or diagram)

2. Answer capsule (40-80 words)
   - Answers the article's core question completely, on its own
   - No "TL;DR:" label, this is just the opening paragraph

3. Table of contents (only if the site does not generate one)
   - Many blog templates build the table of contents from the H2s
     automatically. Check before writing one: look at a published post on
     the project's site or the blog template in its repo, or the project's
     context/brand docs. If the page already renders one, leave it out of
     the draft, otherwise readers see it twice

4. Introduction (150-200 words)
   - Hook: Grab attention immediately
   - Context: Why this matters to the reader
   - Promise: What they'll learn/gain
   - Transition: Lead into first section

5. Main Sections (3-5 sections, 300-500 words each)
   - One main idea per section
   - Opens by answering that section's own question, then expands
   - Subheadings for scannability
   - Examples and data to support claims
   - Citations with inline links

6. Conclusion (150-200 words)
   - Summary of key takeaways
   - Clear call-to-action
   - Secondary CTA (optional)

7. FAQ (4-8 real questions, one H3 each, 40-60 word answers)

8. Sources
```

The answer capsule, per-section leads, and FAQ are GEO requirements. See the GEO section below for the rules behind each.

### Word count targets

| Content Type   | Word Count  | Reading Time |
| -------------- | ----------- | ------------ |
| Short post     | 800-1,200   | 3-5 min      |
| Standard post  | 1,500-2,000 | 6-8 min      |
| Pillar content | 2,500-4,000 | 10-15 min    |
| Ultimate guide | 5,000+      | 20+ min      |

## SEO requirements

### Title optimization

- Include primary keyword
- Keep under 60 characters (Google truncates after 60)
- Front-load the keyword when possible
- Use power words: "Ultimate", "Complete", "Essential", numbers
- If the H1 needs more room, give the page a separate SEO title (the `<title>` and the social title) under 60 characters and let the H1 run longer

### Meta description

- 150-160 characters
- Include primary keyword naturally
- Include a call-to-action or benefit
- Make it compelling to click

### Heading structure

```
H1: Title (only one per post)
  H2: Main section heading
    H3: Subsection heading
      H4: Detail heading (rare)
```

**Rules:**

- Never skip levels (H2 → H4 is wrong)
- Primary keyword in at least one H2
- Use descriptive headings (not "Part 1", "Section A")

### Keyword placement

| Location         | Requirement                |
| ---------------- | -------------------------- |
| Title (H1)       | Required - primary keyword |
| First 100 words  | Required - primary keyword |
| URL/slug         | Required - primary keyword |
| Meta description | Required - primary keyword |
| H2 headings      | At least one with primary  |
| Image alt text   | Where relevant             |
| Throughout body  | Natural usage, no stuffing |

## GEO (Generative engine optimization)

SEO targets ranked pages. GEO targets cited passages, in ChatGPT, Claude, Perplexity, Google AI Mode and AI Overviews, and Copilot.

GEO does not replace the SEO rules above. It targets a different retrieval mechanic and mostly changes **structure and information order**, not keywords.

### Why the structure rules exist

Answer engines do not rank pages, they retrieve passages. A page is split into chunks, each chunk is scored independently against the query, and the strongest individual passages get cited.

The consequence drives every rule below: **a page with strong average quality but weak passage structure loses to a page with clear, self-contained sections.** Every section has to survive being read alone, lifted out of the page, with none of the paragraphs above it for context.

Two tests to apply while writing:

| Test            | Question                                                                     |
| --------------- | ---------------------------------------------------------------------------- |
| Extraction test | If this section is quoted alone, does it still answer something?              |
| Antecedent test | Does this section resolve its own pronouns, or does it lean on the one above? |

### Answer capsule

The first paragraph after the title. It answers the article's core question completely and on its own.

| Rule           | Detail                                                             |
| -------------- | ------------------------------------------------------------------ |
| Length         | 40-80 words                                                        |
| Position       | Directly after H1/hero, before the table of contents (if any)      |
| Self-contained | Names the subject explicitly. No "it", "this approach", "the tool" |
| Concrete       | At least one number, version, date, or named entity                |
| Unlabeled      | No "TL;DR:" prefix. Write it as the opening paragraph              |
| Resolves       | Answers the question, does not tease it                            |

A capsule is not a hook. If the paragraph opens a loop instead of closing one, it is a hook. Both can exist in the same article: capsule first, hook paragraph second, then the article proper.

**Weak** (teases, needs the page around it):

> Choosing a database is one of the hardest calls a data team makes. In this guide we break down what actually matters.

**Strong** (answers, survives extraction):

> ClickHouse handles analytical queries over billions of rows in under a second, but it has no transactional guarantees and updates are asynchronous. Pick it for dashboards, event analytics, and log search. Do not pick it as a primary application database. Postgres with a columnar extension covers the middle ground up to roughly 100GB.

### Section leads

Every H2 opens by resolving that section's question, then expands into detail. Inverted pyramid, applied per section rather than once per article.

> [!warning] This is information order, not a template
> A literal "every section starts with a summary paragraph" collides with humanizer patterns **6** (formulaic sections), **25** (uniform paragraph lengths), and **27** (parallel section structures). Answer-first governs *what information comes first*. It says nothing about the shape, length, or rhetorical device of the lead, and those must vary.

Vary the lead form across sections:

| Form         | Example                                                                    |
| ------------ | -------------------------------------------------------------------------- |
| Direct claim | "Columnar storage cuts scan cost because a query reads 3 columns, not 200." |
| Number first | "340ms. That is the same query on a 12-node cluster."                       |
| Definition   | "A materialized view here is an insert trigger, not a cached result."       |
| Verdict      | "Skip this one unless you are already running Kafka."                       |
| Contrast     | "Postgres solves this with an index. ClickHouse has no index to reach for." |
| Concession   | "This is the part we got wrong for eight months."                           |

Never do:

- A literal `TL;DR:` label on each section
- The same lead form in consecutive sections
- Leads of near-identical length throughout
- One summary sentence template with the nouns swapped

### Self-containment

Each section names its own subject. Pronouns that reach back across an H2 boundary break the chunk.

> Before: "It handles this differently, and that has consequences for merges."
> After: "ClickHouse deduplicates asynchronously during background merges."

### FAQ

Placed after the article body, before sources.

| Rule       | Detail                                                                  |
| ---------- | ----------------------------------------------------------------------- |
| Count      | 4-8 questions                                                           |
| Format     | One H3 per question, phrased as a full spoken question                  |
| Answer     | 40-60 words, self-contained, answer in the first sentence               |
| Source     | Real questions: search suggestions, sales calls, support tickets, forums |
| Uniqueness | Cover adjacent questions the body does not already answer verbatim      |

Invented questions read as filler and get skipped. If there is no real question list, the FAQ waits for the first refresh pass rather than getting padded.

### Structured data

Two blocks in the page head.

**`Article` / `BlogPosting`**: `headline`, `description`, `datePublished`, `dateModified`, `author`, `publisher`.

**`FAQPage`**: mirrors the visible FAQ exactly. Never mark up questions that are not on the page.

Set expectations honestly. Google retired FAQ rich results on 7 May 2026, and the schema.org type remains valid. On AI citations, Ahrefs tracked 1,885 pages that added JSON-LD against 4,000 control pages and measured +2.4% on Google AI Mode, +2.2% on ChatGPT (both indistinguishable from zero) and -4.6% on AI Overviews (significant, and in the wrong direction). That study only covered pages already heavily cited, so it does not rule out a benefit for pages starting from zero, and Microsoft states schema helps Copilot parse content. Add the markup because it cleanly bounds each Q&A pair for extraction. Do not add it expecting a citation lift.

`dateModified` carries the freshness signal, so it has to stay in sync with the visible "Last updated" date on the page. A `dateModified` newer than the visible date is a mismatch worth avoiding.

**Skip `llms.txt`.** A 300,000-domain study found 10.13% adoption and no correlation with citation frequency, only 1 of the 50 most AI-cited domains had the file, and Google documented in June 2026 that it ignores it entirely. It is maintenance with no measured return.

### GEO-native formats

Two different numbers matter, and they point in different directions.

**Share of all citations** (Peec AI / Wix AI Search Lab, March 2026: 75,000 AI answers, 1,056,727 citations across ChatGPT, Google AI Mode, Perplexity):

| Format                         | Share of citations |
| ------------------------------ | ------------------ |
| Listicles                      | 21.9%              |
| Articles                       | 16.7%              |
| Product pages                  | 13.7%              |
| Comparison / alternative pages | under 3%           |

**Per-page citation rate** (MaxAEO, 61,400 citations over 8 weeks, 9,200 B2B/SaaS queries; vendor research, directional, not independently replicated):

| Format              | Citation rate |
| ------------------- | ------------- |
| Original-data study | 71%           |
| Comparison page     | 64%           |
| Ranked listicle     | 61%           |

Read together: listicles win on **volume** because they match how people prompt ("best X for Y", "top tools for Z"). Comparison pages win on **rate** because far fewer exist and the ones that do get pulled in when someone is already choosing. Publish both. The listicle catches the broad prompt, the comparison page catches the buyer mid-decision.

Commercial intent skews harder still: listicles took 40.86% of citations on commercial queries in the Peec study.

#### Comparison pages

```
1. Verdict capsule        <- who should pick which, in 40-80 words
2. Feature comparison table
3. One section per dimension that actually differs
4. Where the competitor wins
5. Who should not pick us
```

The table is the extractable unit. Engines lift tables whole, so it carries most of the citation weight:

- One claim per cell
- Concrete values over checkmarks. "8,192-row granules" beats a tick
- No empty cells. Write "Not supported" or "Manual only"
- A grid of tick and cross marks carries no meaning once separated from the page

Sections 4 and 5 are not humility exercises. A page that concedes nothing reads as marketing to both the reader and the engine, and balanced sources get cited over one-sided ones.

**Before writing one**, check `${PROJECT_PATH}/context.md` for trademark and naming rules on the competitor. The pre-publish review (the `content-review` skill) treats unsourced competitor claims as a BLOCKER, so every comparative claim needs a dated source or a link to a reproducible benchmark you own.

#### Pain-led pages

Start from the pain the reader types, not the capability being sold. "Queries keep OOM-ing on large joins" is a query someone runs. "Introducing our new memory manager" is not.

Pull pains from support tickets, sales objections, and competitor forum threads. Each pain becomes an H2, and the section answers it before positioning anything.

#### Proprietary data

The strongest asset available, because it is the one thing an engine cannot find on another site. Benchmarks you ran, usage statistics, survey results, cost breakdowns, migration timings.

The original GEO research (Aggarwal et al., KDD 2024, ~10,000 queries across 9 datasets) found that adding statistics, quotations, and cited sources to source content produced 30-40% relative improvement in visibility, with statistics and quotation addition the two strongest single interventions. Cite inline. The same claim with a source outperforms the claim without one.

### Publishing and refresh cadence

Freshness is a real ranking input for answer engines. Content under 30 days old draws roughly 3.2x the AI citations, about half of all AI-cited content is under 13 weeks old, and comparison and category pages hold their citation frequency for 60-90 days before measurable decay.

Plan three substantive refresh passes at publish time and put them on the calendar, each entry with this post's angle from the Angle section of its `0_context.md`, or the user's answer when there is none (`../editorial/entities/calendar.md`):

| Pass    | When        | What changes                                                                      |
| ------- | ----------- | --------------------------------------------------------------------------------- |
| Publish | Day 0       | Complete article: capsule, sections, FAQ, hero, schema                            |
| Pass 1  | +2 weeks    | Add diagrams, expand the thinnest section with data                               |
| Pass 2  | +4-6 weeks  | Add FAQ entries from questions actually received, refresh any stat that moved     |
| Pass 3  | +8-12 weeks | Add proprietary data, or a section covering a query the page started surfacing for |

A pass that changes substance updates `dateModified`, updates the visible "Last updated" date, and records what changed in `5_results-blog.md`. A pass that checks the post and finds nothing worth changing touches neither date. Record it separately (a `reviewed` date in frontmatter), so the post leaves the refresh queue without faking freshness.

Facts with a known expiry (a law entering into force, an annual price review, a "beta until" date) get a `recheck` entry in frontmatter: the day and what to check. On that day the post goes back into the refresh queue, whatever its age.

> [!warning] Publish complete, then improve
> A tempting variant of this is to ship a deliberately raw version and add the capsule, images, and FAQ later, manufacturing three freshness events. Do not. The first crawl indexes the weak version, and the page can be cited in that state for weeks before anything gets added. The staged schedule earns the same freshness signal without betting on the first version going unread.

A pass that only touches the date is detectable and worthless. Each one adds substance.

### Writing ahead, releasing on a schedule

A batch written in one go and released over weeks needs the site to behave as if each post had been written on its day:

- `datePublished` is the release instant in the site's time zone, with its offset (`2026-10-24T00:00:00+02:00`), not the day the post was written.
- A post that is not out yet stays off the sitemap, the RSS feed, listing and topic pages, related-post blocks, and other posts' links (see Internal linking).
- Release on fixed weekdays, and let the build enforce the calendar (one post per release day, nothing public before its date) instead of someone remembering it.
- On each release day: rebuild, deploy, and send the new URLs to IndexNow (Bing, Yandex and the engines that read from them).

### Translated editions

A post in a second language is a separate page in a separate search market:

- Its own slug, title, description and keywords, researched in that language. See `atlas-writing:translator` → Translating web pages for search.
- `hreflang` links in both directions between the two versions, plus `x-default`, and a visible link to the other language.
- It goes live on the same day as the original, never before it.
- Its internal links point to the same-language edition of each post.

### GEO sources

- [GEO: Generative Engine Optimization](https://arxiv.org/abs/2311.09735) - Aggarwal et al., KDD 2024
- [The content types most cited by LLMs](https://www.wix.com/studio/ai-search-lab/research/content-types-most-cited-by-llms) - Wix AI Search Lab / Peec AI, March 2026
- [Content formats for AI citations](https://maxaeo.ai/blog/content-formats-ai-citations/) - MaxAEO, 2026 (vendor research)
- [We tracked 1,885 pages adding schema](https://ahrefs.com/blog/schema-ai-citations/) - Ahrefs, 2026
- [Content chunking and AI extractability](https://www.lumar.io/blog/best-practice/content-chunking-ai-extractability-geo-aeo-explainer/) - Lumar
- [How content freshness affects AI citations](https://writesonic.com/blog/how-content-freshness-affects-ai-citations) - Writesonic, 2026

## Hook techniques (Blog-Specific)

1. **Speak directly**: "You're about to make a mistake..."
2. **Shocking stat**: "67% of blog posts get zero shares."
3. **Yes-trigger question**: "Ever felt like you're shouting into the void?"
4. **Personal story**: "Last Tuesday, I almost quit..."
5. **Analogy**: "Writing without structure is like driving without GPS"
6. **Contrarian**: "Everything you've heard about SEO is wrong."
7. **Newsjack**: "After Google's latest update..."
8. **Paint a picture**: "Imagine waking up to 10,000 new subscribers..."

### Open loops

Create "mental gaps" that compel continued reading:

- "In a moment, I'll show you the exact formula..."
- "But first, you need to understand why this matters..."

**Close every loop.** Unresolved open loops = clickbait that destroys trust.

## Bucket brigades

Short phrases that keep readers scrolling:

- "Here's the thing:"
- "But wait..."
- "Truth is:"
- "You might be wondering:"
- "Let me explain:"

**Usage:** 1-2 per 500 words.

## Internal linking

- Link to 2-5 related posts per article
- Use descriptive anchor text (not "click here")
- Link early in the post for important pages
- Create content clusters around pillar topics
- Link only to posts that are public on this post's release day. When a batch is released on a schedule, links to later posts stay as plain text until those posts go live (a build that publishes by date can unwrap them automatically), or get added in a refresh pass

## External linking

- Link to authoritative sources (research, stats, expert quotes)
- 2-5 external links per 1000 words
- Verify links work before publishing

### Never link to competitors

Do not link to any competitor domain, not even with `nofollow`. That covers the competitor's home and pricing pages, help center, reports and blog. It also covers the newsletters, blogs and shops their customers host on the competitor's subdomains (`someone.substack.com`, `name.ghost.io`). Check the link's domain, not the brand named in the text.

The reason is commercial more than technical. `rel="nofollow"` already stops PageRank from flowing, but it does not stop the click. A reader comparing tools leaves mid-decision for the competitor's site, the competitor gets the referral traffic, and the link reads as an endorsement.

| The text needs                                | Write instead                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| The competitor as a product                   | A link to your own comparison page with it, if there is one. Otherwise its name, unlinked                                |
| A fact from their pricing page, docs, report  | The fact, cited in Sources as text with the address unlinked: `Competitor pricing (competitor.com/pricing)`, so it stays checkable |
| An example site hosted on their platform      | Its name, unlinked                                                                                                       |

The domains come from each competitor's `domains` field (`atlas-core:second-brain` → `entities/competitor.md`, when that plugin is installed; otherwise the `domains` field of each profile in `{PROJECT_PATH}/competitors/`). When the site is built from code, enforce the rule with a build check that fails on any `<a>` pointing at one of those domains or their subdomains. A review pass misses links in old posts, translations and landing pages, and a check does not. A project that wants to allow some of these links says so in its `context.md`.

## Formatting for readability

- Max 3-4 sentences per paragraph
- One idea per paragraph
- Use single-sentence paragraphs for emphasis
- Visual break every 300-400 words (subheading, image, blockquote, bullet list)

### Image requirements

Blog posts require visual assets as part of the draft. Prefer schemas and technical diagrams over AI-generated images: they carry more value, especially in technical articles where architecture diagrams, flowcharts, and data flows are essential.

- **Social card**: Always 1 (schema or diagram that captures the article's core concept)
- **In-content images**: Schemas and diagrams as needed. If the plan doesn't specify images, evaluate where architecture diagrams, flowcharts, comparison charts, or process flows would strengthen the piece
- **AI-generated images**: Use sparingly, only when no schema/diagram fits (e.g., non-tech articles, abstract concepts, mood/tone pieces)

All image prompts and assets go in `${CONTENT_FOLDER}/resources/`.

### Images and diagrams

| Image Type                         | Tool                                       |
| ---------------------------------- | ------------------------------------------ |
| Architecture diagrams              | `atlas-media:diagrams` (schema-generation) |
| Flowcharts, process flows          | `atlas-media:diagrams` (schema-generation) |
| Comparison charts                  | `atlas-media:diagrams` (schema-generation) |
| Conceptual/artistic illustrations  | `atlas-media:images` (ai-prompting)        |
| Photo cropping, background removal | `atlas-media:images` (processing)          |

Without `atlas-media`, write an image brief instead (`reference/writing.md` → Visual assets).

All images go in `${CONTENT_FOLDER}/resources/` and are referenced as `./resources/{image}.png`.

## Blog post frontmatter

```yaml
---
channel: "blog"
title: "{Title from outline}"
slug: { url-slug }
meta_description: "{150-160 chars, includes primary keyword}"
keywords: [{ primary }, { secondary keywords }]
author: { from project context or "Author" }
status: draft
created: { ISO timestamp }
updated: { ISO date, maps to dateModified in schema }
reviewed: { ISO date of the last refresh pass that changed nothing, optional }
recheck: [{ on: ISO date, what: "fact with an expiry to check" }]
project: { project }
word_count: { actual count }
target_word_count: { from outline }
geo_format: { standard | comparison | listicle | original-data }
refresh_passes: { scheduled dates for passes 1-3, or "unscheduled" }
---
```

## Blog quality checklist

- [ ] Hook grabs attention in first 2 sentences
- [ ] Primary keyword in title, first 100 words, and at least one H2
- [ ] Meta description is 150-160 chars with keyword
- [ ] Word count hits target (within 10%)
- [ ] All sections from outline are included
- [ ] Sources are cited with inline links
- [ ] Internal links to 2-5 related posts, all public on the release day
- [ ] No links to competitor domains or their subdomains, `nofollow` or not
- [ ] Images have alt text
- [ ] No orphan headings (single H3 under H2)
- [ ] Conclusion has clear CTA
- [ ] Read out loud - flows naturally

### GEO

- [ ] Answer capsule present, 40-80 words, self-contained, unlabeled
- [ ] Capsule answers the core question rather than teasing it
- [ ] Table of contents after the capsule, unless the site generates one (then none in the draft)
- [ ] Every H2 leads with that section's answer
- [ ] Lead forms vary across sections (humanizer 6, 25, 27 verified)
- [ ] No section opener depends on a pronoun from the previous section
- [ ] FAQ with 4-8 real questions, 40-60 word self-contained answers
- [ ] `Article` and `FAQPage` JSON-LD specified, `dateModified` set
- [ ] Visible "Last updated" date matches `dateModified`, and both move only with a substantive change
- [ ] Statistics and quotes carry inline sources
- [ ] Comparison content: table has no empty cells, competitor strengths section present
- [ ] Refresh passes scheduled on the calendar

## Content upgrades (Optional)

| Content Type   | Best Upgrade           |
| -------------- | ---------------------- |
| How-to guide   | Checklist/Cheatsheet   |
| Listicle       | Downloadable list      |
| Strategy guide | Template/Workbook      |
| Data post      | Spreadsheet/Calculator |

**Placement:** After the most valuable section, not at the end.
