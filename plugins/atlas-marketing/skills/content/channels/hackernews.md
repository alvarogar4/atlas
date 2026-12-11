# Hacker News Show HN writing guidelines

The rules for a Show HN post: the title, the first comment, the link, the voice, the engagement and the quality checklist. HN favors open-source, privacy-first projects whose creators talk as fellow builders.

## No marketing language

Marketing language loses HN at once. Write as a fellow developer: first person ("I built"), your backstory, modest and factual, honest about challenges, trade-offs and limitations. Never hide your affiliation or have friends or employees post fake enthusiasm.

## Title

```
Show HN: [Product Name] - [clear use-case description]
```

| Rule | Details |
| --- | --- |
| Start exactly with | "Show HN: " (places you on the less-competitive Show tab) |
| Follow with | Product name, then dash or comma |
| Describe | Specific use-case in active voice |
| Keep tagline | 50 characters or less |
| State if open-source | "Show HN: [Name] - Open-source alternative to X" |

No vague descriptions ("A new database tool"), superlatives ("fastest", "revolutionary"), passive voice or clickbait.

## First comment

The author's first comment seeds the discussion. It has seven parts: who you are, what the tool does in one sentence, the pain you felt, why you built it, how it works and the key decisions, what is honestly different, and a request for feedback on something specific. It is 100-200 words, factual and technical, promotes nothing more, and ends with the GitHub line.

```
Hey HN, I'm [name]. I've been working on [project] for [time period].

[One sentence: what it does]

The problem: [Specific pain point you experienced]

I built this because [personal motivation/backstory].

Technically, it [brief architecture/approach]. Key decisions:
- [Decision 1 and why]
- [Decision 2 and why]

What's different from [alternatives]: [honest differentiation]

I'd love feedback on [specific aspect]. What would make this useful for you?

GitHub: [link]
```

## Link

Link to GitHub, not a marketing page: the README is the landing page, and HN expects code. Make it trivial to try: no signup if possible, a free tier or a demo.

## Complete draft format

```markdown
# Show HN Post

## Title

Show HN: {Product Name} - {clear use-case in under 50 chars}

## Link

{GitHub URL}

---

## First Comment

Hey HN, I'm {name}. I've been working on {project} for {time period}.

{One sentence definition}

**The problem:** {Specific pain point}

I built this because {personal motivation}.

**How it works:** {Brief technical approach}

- {Key design decision 1}
- {Key design decision 2}

**What's different from {alternatives}:** {honest differentiation}

I'd love feedback on {specific aspect}. What would make this useful for you?

---

**Prepared responses for likely questions:**

- Q: {anticipated question 1}
- Q: {anticipated question 2}
- Q: {anticipated question 3}
```

## Engagement

Comments rank a post more than upvotes. Before posting, prepare answers to likely technical questions and criticisms, benchmarks and architecture diagrams, and block 2-3 hours to answer. Answer every comment in technical depth; when criticized, agree with something first and stay factual. Never ask for upvotes (manipulated votes don't count and the post is penalized), argue with critics, add promotional top-level comments or repost the same link (flagged as a duplicate).

## HN post frontmatter

```yaml
---
channel: "hackernews"
topic: "{topic}"
project: { project }
status: draft
created: { ISO timestamp }
title: "Show HN: {name} - {tagline}"
link_type: github | website
github_url: "{url}"
---
```

## Image requirements

None. Hacker News is text-only.

## HN quality checklist

- [ ] Title starts with "Show HN: " exactly
- [ ] Title tagline is under 50 characters
- [ ] No superlatives or marketing language in title
- [ ] First comment follows the 7-part structure
- [ ] First comment is 100-200 words
- [ ] Technical details included
- [ ] Limitations/trade-offs honestly stated
- [ ] Specific feedback question included
- [ ] Links to GitHub (not landing page)
- [ ] Easy to try: no signup or email gate where possible
- [ ] Voice is personal ("I built") not corporate
- [ ] No asks for upvotes anywhere
