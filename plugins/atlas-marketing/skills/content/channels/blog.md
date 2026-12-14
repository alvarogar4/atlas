# Blog writing guidelines

The rules for a blog post: structure, SEO, GEO (getting cited by answer engines), links, images, frontmatter and the checklists.

## Structure

```
1. Hero image (schema or diagram)
2. Answer capsule (40-80 words): answers the article's core question on its
   own, as the plain opening paragraph, no "TL;DR:" label
3. Table of contents, only if the site does not build one from the H2s
   (check a published post or the blog template; otherwise readers see two)
4. Introduction (150-200 words): hook, why it matters, what they'll get
5. Main sections (3-5, 300-500 words each): one idea each, opening with the
   answer to the section's question, then examples, data and inline citations
6. Conclusion (150-200 words): key takeaways and one clear CTA
7. FAQ (4-8 real questions, one H3 each, 40-60 word answers)
8. Sources
```

| Content type | Word count | Reading time |
| --- | --- | --- |
| Short post | 800-1,200 | 3-5 min |
| Standard post | 1,500-2,000 | 6-8 min |
| Pillar content | 2,500-4,000 | 10-15 min |
| Ultimate guide | 5,000+ | 20+ min |

At most 3-4 sentences per paragraph, and a visual break (subheading, image, quote, list) every 300-400 words. Hook techniques are in `reference/writing.md` → Hooks; close every loop a hook opens.

## SEO

- **Title**: under 60 characters (Google truncates after 60), keyword first. If the H1 needs more room, give the page a separate SEO title under 60 characters.
- **Meta description**: 150-160 characters, with the keyword and a benefit or a call to action.
- **Keyword**: in the title, the first 100 words, the slug, the meta description and at least one H2; in alt text where relevant; natural elsewhere, no stuffing.
- **Headings**: one H1, then H2 and H3, rarely H4, never skipping a level.

## GEO

Answer engines (ChatGPT, Claude, Perplexity, Google AI Mode and AI Overviews, Copilot) score each chunk of a page alone and cite the strongest, so every section has to survive being quoted with nothing around it. GEO keeps the SEO rules and changes the structure and order of information.

- **Answer capsule**: 40-80 words, right after the H1 or hero and before any table of contents. It names its subject (no "it", "this approach"), holds at least one number, version, date or named entity, and answers the question instead of teasing it. A capsule closes a loop and a hook opens one: capsule first, then the hook.
- **Section leads**: every H2 opens by answering its own question, then expands. Vary the form (direct claim, number first, definition, verdict, contrast, concession) and the length: a summary paragraph on every section trips humanizer patterns 6, 25 and 27. No `TL;DR:` on a section, no lead form twice in a row.
- **Self-contained sections**: each names its own subject; no pronoun reaches back across an H2 ("It handles this differently" → "ClickHouse deduplicates asynchronously during background merges").
- **FAQ**: after the body, before the sources. 4-8 real questions (search suggestions, sales calls, support tickets, forums), each a full spoken question as an H3, answered in 40-60 self-contained words that lead with the answer and don't repeat the body verbatim. With no real questions, the FAQ waits for the first refresh pass instead of being padded.
- **Structured data**: `Article` or `BlogPosting` (`headline`, `description`, `datePublished`, `dateModified`, `author`, `publisher`) and `FAQPage`, mirroring only the questions visible on the page. The markup bounds each Q&A pair for extraction; it gives no measurable citation lift (Ahrefs, 1,885 pages against 4,000 controls), and Google retired FAQ rich results on 7 May 2026. `dateModified` matches the visible "Last updated" date.
- **Skip `llms.txt`**: no correlation with citations across 300,000 domains, and Google ignores it.

### Formats

Listicles take the largest share of AI citations (21.9%, against 16.7% for articles and under 3% for comparison pages, Peec AI and Wix, March 2026), while per page, original-data studies (71%), comparison pages (64%) and ranked listicles (61%) get cited most often (MaxAEO, vendor research). Publish both: listicles for volume, comparison pages for rate.

- **Comparison page**: a verdict capsule (who should pick which), a feature table with one concrete claim per cell and no empty cells ("Not supported"), one section per dimension that differs, where the competitor wins, and who should not pick us. Balanced pages get cited over one-sided ones. Check `${PROJECT_PATH}/context.md` for naming rules on the competitor, and give every comparative claim a dated source or a benchmark you own: the review blocks unsourced ones.
- **Pain-led page**: start from the pain the reader types ("Queries keep OOM-ing on large joins"), taken from support tickets, sales objections and competitor forums; each pain is an H2 answered before any positioning.
- **Original data**: benchmarks, usage statistics, surveys and cost breakdowns are the strongest asset, since no other site has them. Statistics, quotations and cited sources raised visibility 30-40% (Aggarwal et al., KDD 2024). Cite inline.

### Refresh cadence

Content under 30 days old draws about 3.2 times the AI citations, about half of AI-cited content is under 13 weeks old, and comparison and category pages hold their citations for 60-90 days. Plan three refresh passes at publish time and put them on the calendar with this post's angle (`../editorial/workflows/plan-calendar.md`, step 5):

| Pass | When | What changes |
| --- | --- | --- |
| Publish | Day 0 | Complete article: capsule, sections, FAQ, hero, schema |
| Pass 1 | +2 weeks | Add diagrams, expand the thinnest section with data |
| Pass 2 | +4-6 weeks | Add FAQ entries from questions actually received, refresh any stat that moved |
| Pass 3 | +8-12 weeks | Add proprietary data, or a section for a query the page started surfacing for |

- A pass that changes substance moves `dateModified` and the visible date and records what changed in `5_results-blog.md`. One that finds nothing to change moves neither and records a `reviewed` date in frontmatter.
- A fact with a known expiry (a law entering into force, a "beta until" date) gets a `recheck` entry in frontmatter, the day and what to check; on that day the post goes back into the refresh queue.
- Publish complete, then improve: the first crawl indexes the version it finds.

### Releasing on a schedule

- `datePublished` is the release instant in the site's time zone, with its offset (`2026-10-24T00:00:00+02:00`).
- A post not out yet stays off the sitemap, the feed, listing and topic pages, related-post blocks and other posts' links.
- Release on fixed weekdays and let the build enforce the calendar. On each release day, rebuild, deploy and send the new URLs to IndexNow.

### Translated editions

A post in a second language is a separate page in a separate search market: its own slug, title, description and keywords researched in that language (`atlas-writing:translator` → Translating web pages for search), `hreflang` links both ways plus `x-default`, a visible link to the other language, the same release day as the original, and internal links to same-language editions.

### GEO sources

- [GEO: Generative Engine Optimization](https://arxiv.org/abs/2311.09735) - Aggarwal et al., KDD 2024
- [The content types most cited by LLMs](https://www.wix.com/studio/ai-search-lab/research/content-types-most-cited-by-llms) - Wix AI Search Lab / Peec AI, March 2026
- [Content formats for AI citations](https://maxaeo.ai/blog/content-formats-ai-citations/) - MaxAEO, 2026 (vendor research)
- [We tracked 1,885 pages adding schema](https://ahrefs.com/blog/schema-ai-citations/) - Ahrefs, 2026
- [Content chunking and AI extractability](https://www.lumar.io/blog/best-practice/content-chunking-ai-extractability-geo-aeo-explainer/) - Lumar
- [How content freshness affects AI citations](https://writesonic.com/blog/how-content-freshness-affects-ai-citations) - Writesonic, 2026

## Links

- **Internal**: 2-5 related posts per article, with descriptive anchor text, only to posts public on this post's release day. Links to later posts in a scheduled batch stay plain text until they go live.
- **External**: 2-5 authoritative sources per 1,000 words, each checked to open.

### Never link to competitors

No link to a competitor domain or its subdomains, not even with `nofollow`: that stops PageRank, not the click, so a reader comparing tools leaves mid-decision, and the link reads as an endorsement. It covers their home, pricing, help, reports and blog, and sites their customers host on their subdomains (`someone.substack.com`). Check the link's domain, not the brand in the text.

| The text needs | Write instead |
| --- | --- |
| The competitor as a product | A link to your own comparison page with it, if there is one; otherwise its name, unlinked |
| A fact from their pricing page, docs or report | The fact, cited in Sources as plain text with the address unlinked: `Competitor pricing (competitor.com/pricing)` |
| An example site on their platform | Its name, unlinked |

The domains come from each competitor profile's `domains` field in `{PROJECT_PATH}/competitors/` (`atlas-core:second-brain` → `entities/competitor.md`). On a site built from code, a build check that fails on any link to those domains catches old posts and translations a review misses. A project that allows some of these links says so in its `context.md`; a request in the conversation does not: keep the name unlinked, say why, and point to `context.md`.

## Image requirements

Prefer schemas and diagrams to AI images, above all in technical articles.

- **Social card**: always 1, a schema or diagram of the core concept.
- **In-content images**: wherever an architecture diagram, flowchart or comparison chart would help, even if the plan names none (`atlas-media:diagrams`).
- **AI-generated images** (`atlas-media:images`): only when no diagram fits.

Without `atlas-media`, write an image brief (`reference/writing.md` → Visual assets). Assets go in `${CONTENT_FOLDER}/resources/`, referenced as `./resources/{image}.png`.

## Frontmatter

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

## Quality checklist

- [ ] Hook grabs attention in the first 2 sentences after the capsule
- [ ] Keyword placement, title length and meta description as SEO says
- [ ] Word count within 10% of the target, every section of the outline present
- [ ] Sources cited with inline links; internal and external links as Links says, none to a competitor domain
- [ ] Images have alt text; no orphan heading (a single H3 under an H2)
- [ ] Conclusion has a clear CTA

### GEO checklist

- [ ] Answer capsule: 40-80 words, before any table of contents, self-contained, unlabeled, with a concrete number, date, version or named entity, answering rather than teasing
- [ ] No hand-written table of contents when the site builds one
- [ ] Every H2 leads with its answer; lead forms vary, none twice in a row; no `TL;DR:` labels
- [ ] No section opener depends on a pronoun from the previous section
- [ ] FAQ with 4-8 real questions and 40-60 word self-contained answers that don't repeat the body verbatim
- [ ] `Article` and `FAQPage` JSON-LD specified, `FAQPage` mirrors only visible questions, `dateModified` set
- [ ] Visible "Last updated" matches `dateModified`, and both move only with a substantive change
- [ ] Statistics and quotes carry inline sources
- [ ] Comparison content: no empty table cells, a section on where the competitor wins
- [ ] Refresh passes scheduled on the calendar
