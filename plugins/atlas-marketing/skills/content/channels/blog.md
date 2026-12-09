# Blog writing guidelines

The rules for a blog post: structure, SEO, GEO (getting cited by answer engines), links, images, frontmatter and the quality checklist.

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

### Word count targets

| Content Type | Word Count | Reading Time |
| --- | --- | --- |
| Short post | 800-1,200 | 3-5 min |
| Standard post | 1,500-2,000 | 6-8 min |
| Pillar content | 2,500-4,000 | 10-15 min |
| Ultimate guide | 5,000+ | 20+ min |

## SEO requirements

- **Title**: under 60 characters (Google truncates after 60), keyword front-loaded. If the H1 needs more room, give the page a separate SEO title (the `<title>` and the social title) under 60 characters and let the H1 run longer.
- **Meta description**: 150-160 characters, with the keyword and a benefit or a call to action.
- **Headings**: one H1, then H2, H3, rarely H4, never skipping a level (H2 → H4), each describing its section.

| Location | Requirement |
| --- | --- |
| Title (H1) | Required - primary keyword |
| First 100 words | Required - primary keyword |
| URL/slug | Required - primary keyword |
| Meta description | Required - primary keyword |
| H2 headings | At least one with primary |
| Image alt text | Where relevant |
| Throughout body | Natural usage, no stuffing |

## GEO (Generative engine optimization)

GEO gets passages cited by ChatGPT, Claude, Perplexity, Google AI Mode and AI Overviews, and Copilot; it keeps the SEO rules and changes structure and the order of information. Answer engines score each chunk of a page alone and cite the strongest, so every section has to survive being quoted with nothing around it.

| Test | Question |
| --- | --- |
| Extraction test | If this section is quoted alone, does it still answer something? |
| Antecedent test | Does this section resolve its own pronouns, or does it lean on the one above? |

### Answer capsule

| Rule | Detail |
| --- | --- |
| Length | 40-80 words |
| Position | Directly after H1/hero, before the table of contents (if any) |
| Self-contained | Names the subject explicitly. No "it", "this approach", "the tool" |
| Concrete | At least one number, version, date, or named entity |
| Unlabeled | No "TL;DR:" prefix. Write it as the opening paragraph |
| Resolves | Answers the question, does not tease it |

A capsule closes a loop, a hook opens one. Both can exist: capsule first, then the hook paragraph.

### Section leads

Every H2 opens by answering that section's question, then expands. This is the order of information, not a template: a literal summary paragraph on every section collides with humanizer patterns 6 (formulaic sections), 25 (uniform paragraph lengths) and 27 (parallel section structures), so the shape and length of the lead vary. Lead forms: direct claim, number first, definition, verdict, contrast, concession. No `TL;DR:` label on a section, no lead form twice in a row, no leads of near-identical length.

### Self-containment

Each section names its own subject: a pronoun that reaches back across an H2 breaks the chunk ("It handles this differently" → "ClickHouse deduplicates asynchronously during background merges").

### FAQ

After the body, before the sources.

| Rule | Detail |
| --- | --- |
| Count | 4-8 questions |
| Format | One H3 per question, phrased as a full spoken question |
| Answer | 40-60 words, self-contained, answer in the first sentence |
| Source | Real questions: search suggestions, sales calls, support tickets, forums |
| Uniqueness | Cover adjacent questions the body does not already answer verbatim |

With no real questions, the FAQ waits for the first refresh pass instead of being padded.

### Structured data

Two blocks in the page head: **`Article` / `BlogPosting`** (`headline`, `description`, `datePublished`, `dateModified`, `author`, `publisher`) and **`FAQPage`**, which mirrors the visible FAQ exactly. Never mark up questions that are not on the page.

Add the markup because it bounds each Q&A pair for extraction, not for a citation lift. Google retired FAQ rich results on 7 May 2026 (the schema.org type remains valid). Ahrefs tracked 1,885 pages that added JSON-LD against 4,000 control pages: +2.4% on Google AI Mode and +2.2% on ChatGPT (both indistinguishable from zero), -4.6% on AI Overviews (significant). That study covered only pages already heavily cited, and Microsoft states schema helps Copilot parse content.

`dateModified` carries the freshness signal and stays in sync with the visible "Last updated" date.

**Skip `llms.txt`.** A 300,000-domain study found 10.13% adoption and no correlation with citation frequency, only 1 of the 50 most AI-cited domains had the file, and Google documented in June 2026 that it ignores it.

### GEO-native formats

**Share of all citations** (Peec AI / Wix AI Search Lab, March 2026: 75,000 AI answers, 1,056,727 citations across ChatGPT, Google AI Mode, Perplexity):

| Format | Share of citations |
| --- | --- |
| Listicles | 21.9% |
| Articles | 16.7% |
| Product pages | 13.7% |
| Comparison / alternative pages | under 3% |

**Per-page citation rate** (MaxAEO, 61,400 citations over 8 weeks, 9,200 B2B/SaaS queries; vendor research, directional, not independently replicated):

| Format | Citation rate |
| --- | --- |
| Original-data study | 71% |
| Comparison page | 64% |
| Ranked listicle | 61% |

Publish both: listicles for volume (40.86% of citations on commercial queries in the Peec study), comparison pages for rate.

#### Comparison pages

```
1. Verdict capsule        <- who should pick which, in 40-80 words
2. Feature comparison table
3. One section per dimension that actually differs
4. Where the competitor wins
5. Who should not pick us
```

The table carries the citation weight: one claim per cell, concrete values over ticks ("8,192-row granules"), no empty cells ("Not supported", "Manual only"). Sections 4 and 5 stay: balanced sources get cited over one-sided ones. Check `${PROJECT_PATH}/context.md` for trademark and naming rules on the competitor first. The review (the `content-review` skill) blocks unsourced competitor claims, so every comparative claim needs a dated source or a reproducible benchmark you own.

#### Pain-led pages

Start from the pain the reader types ("Queries keep OOM-ing on large joins"), not the capability sold. Take pains from support tickets, sales objections and competitor forums; each becomes an H2 that answers it before positioning anything.

#### Proprietary data

Benchmarks, usage statistics, surveys, cost breakdowns and migration timings are the strongest asset: no other site has them. Adding statistics, quotations and cited sources gave 30-40% relative improvement in visibility, statistics and quotations the strongest (Aggarwal et al., KDD 2024, ~10,000 queries across 9 datasets). Cite inline.

### Publishing and refresh cadence

Content under 30 days old draws roughly 3.2x the AI citations, about half of all AI-cited content is under 13 weeks old, and comparison and category pages hold their citation frequency for 60-90 days before measurable decay.

Plan three substantive refresh passes at publish time and put them on the calendar, each entry with this post's angle (refresh passes in `../editorial/workflows/plan-calendar.md`, step 5):

| Pass | When | What changes |
| --- | --- | --- |
| Publish | Day 0 | Complete article: capsule, sections, FAQ, hero, schema |
| Pass 1 | +2 weeks | Add diagrams, expand the thinnest section with data |
| Pass 2 | +4-6 weeks | Add FAQ entries from questions actually received, refresh any stat that moved |
| Pass 3 | +8-12 weeks | Add proprietary data, or a section covering a query the page started surfacing for |

- A pass that changes substance updates `dateModified` and the visible "Last updated" date, and records what changed in `5_results-blog.md`. A pass that only touches the date is worthless.
- A pass that finds nothing to change touches neither date and records a `reviewed` date in frontmatter, so the post leaves the refresh queue without faking freshness.
- A fact with a known expiry (a law entering into force, an annual price review, a "beta until" date) gets a `recheck` entry in frontmatter: the day and what to check. On that day the post goes back into the refresh queue, whatever its age.
- Publish complete, then improve. Never ship a raw version to add the capsule, images and FAQ later as freshness events: the first crawl indexes the weak version.

### Writing ahead, releasing on a schedule

A batch released over weeks behaves as if each post was written on its day:

- `datePublished` is the release instant in the site's time zone, with its offset (`2026-10-24T00:00:00+02:00`), not the day the post was written.
- A post that is not out yet stays off the sitemap, the RSS feed, listing and topic pages, related-post blocks, and other posts' links (see Internal linking).
- Release on fixed weekdays, and let the build enforce the calendar (one post per release day, nothing public before its date).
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

## Hooks

Hook techniques are in `reference/writing.md` → Hooks. Close every open loop: an unresolved one is clickbait.

## Internal linking

- Link to 2-5 related posts per article, with descriptive anchor text.
- Link only to posts that are public on this post's release day. When a batch is released on a schedule, links to later posts stay plain text until those posts go live (a build that publishes by date can unwrap them automatically), or get added in a refresh pass.

## External linking

Link to authoritative sources (research, statistics, expert quotes): 2-5 external links per 1000 words, each one checked to open before publishing.

### Never link to competitors

Do not link to any competitor domain, not even with `nofollow`. That covers the competitor's home and pricing pages, help center, reports and blog, and the newsletters, blogs and shops their customers host on the competitor's subdomains (`someone.substack.com`, `name.ghost.io`). Check the link's domain, not the brand named in the text. `rel="nofollow"` stops PageRank, not the click: a reader comparing tools leaves mid-decision, and the link reads as an endorsement.

| The text needs | Write instead |
| --- | --- |
| The competitor as a product | A link to your own comparison page with it, if there is one. Otherwise its name, unlinked |
| A fact from their pricing page, docs, report | The fact, cited in Sources as text with the address unlinked: `Competitor pricing (competitor.com/pricing)`, so it stays checkable |
| An example site hosted on their platform | Its name, unlinked |

The domains come from each competitor's `domains` field (`atlas-core:second-brain` → `entities/competitor.md`, when that plugin is installed; otherwise the `domains` field of each profile in `{PROJECT_PATH}/competitors/`). When the site is built from code, enforce the rule with a build check that fails on any `<a>` pointing at one of those domains or their subdomains: a review misses links in old posts, translations and landing pages. A project that wants to allow some of these links says so in its `context.md`.

## Formatting for readability

At most 3-4 sentences per paragraph, and a visual break every 300-400 words (subheading, image, blockquote, list).

### Image requirements

Images are part of the draft. Prefer schemas and diagrams to AI images, above all in technical articles.

- **Social card**: always 1, a schema or diagram of the article's core concept.
- **In-content images**: where an architecture diagram, flowchart, comparison chart or process flow would strengthen the piece, even if the plan names none. Make them with `atlas-media:diagrams`.
- **AI-generated images** (`atlas-media:images`, which also crops and removes backgrounds): only when no diagram fits (non-technical articles, abstract concepts, mood pieces).

Without `atlas-media`, write an image brief (`reference/writing.md` → Visual assets). Prompts and assets go in `${CONTENT_FOLDER}/resources/` and are referenced as `./resources/{image}.png`.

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
