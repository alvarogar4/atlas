# Hacker News Show HN writing guidelines

The rules for a Show HN post: the title, the first comment, the link, the voice and the engagement. HN favors open-source, privacy-first projects whose creators talk as fellow builders.

## Voice

Marketing language loses HN at once. Write as a fellow developer: first person ("I built"), your backstory, modest and factual, honest about trade-offs and limitations. Never hide your affiliation or have friends or employees post enthusiasm.

## Title

`Show HN: [Product Name] - [clear use-case description]`

- Start exactly with "Show HN: ", which places the post on the Show tab.
- The product name, a dash or comma, then the use case in active voice, in a tagline of 50 characters or less.
- Say when it is open source: "Show HN: [Name] - Open-source alternative to X".
- No vague descriptions ("A new database tool"), superlatives ("fastest", "revolutionary") or clickbait.

## Link

Link to GitHub, not a marketing page: the README is the landing page, and HN expects code. Make it trivial to try, with no signup or email gate where possible, a free tier or a demo.

## First comment

The author's first comment seeds the discussion: 100-200 words, factual and technical, promoting nothing more. Its seven parts are in the draft format below: who you are, what it does in one sentence, the pain you felt, why you built it, how it works with the key decisions, what is honestly different, and a request for feedback on something specific.

## Draft format

```markdown
# Show HN Post

## Title

Show HN: {Product Name} - {clear use-case in 50 chars or less}

## Link

{GitHub URL}

---

## First Comment

Hey HN, I'm {name}. I've been working on {project} for {time period}.

{One sentence definition}

**The problem:** {Specific pain point}

I built this because {personal motivation}.

**How it works:** {Brief technical approach}

- {Key design decision 1 and why}
- {Key design decision 2 and why}

**What's different from {alternatives}:** {honest differentiation}

I'd love feedback on {specific aspect}. What would make this useful for you?

GitHub: {link}

---

**Prepared responses for likely questions:**

- Q: {anticipated question 1}
- Q: {anticipated question 2}
- Q: {anticipated question 3}
```

## Engagement

Comments rank a post more than upvotes. Before posting, prepare answers to likely technical questions and criticism, benchmarks and diagrams, and block 2-3 hours to answer every comment in technical depth; when criticized, agree with something first and stay factual. Never ask for upvotes (manipulated votes don't count and the post is penalized), argue with critics, add promotional top-level comments or repost the same link.

## Image requirements

None. Hacker News is text-only.

## Frontmatter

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

## Quality checklist

- [ ] Title starts with "Show HN: ", tagline of 50 characters or less, no superlatives
- [ ] First comment has the seven parts in 100-200 words, technical, limitations stated
- [ ] Links to GitHub, easy to try without signup where possible
- [ ] Personal voice ("I built"), no ask for upvotes anywhere
