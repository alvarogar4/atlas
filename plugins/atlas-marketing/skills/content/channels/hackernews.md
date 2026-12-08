# Hacker News Show HN writing guidelines

The HN audience strongly favors open-source, privacy-first projects presented by creators who "talk to HN as fellow builders and engineers."

## The golden rule: No marketing language

Marketing language is an instant turnoff for HN. Modest, factual descriptions outperform superlatives. Write as a fellow developer, not a marketer.

## Title format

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

```
Show HN: PromptTools - open-source tools for evaluating LLMs and vector DBs
Show HN: Telescope - an open-source web-based log viewer for logs in ClickHouse
```

Title mistakes: vague descriptions ("A new database tool"), superlatives ("fastest", "best", "revolutionary"), passive voice ("app that offers"), clickbait patterns, marketing speak.

## First comment structure

The founding author's first comment seeds the discussion. It has seven parts, in this order:

1. Personal introduction: briefly who you are
2. One-sentence definition: what the tool does
3. Problem statement: the pain point you felt
4. Your backstory: why you built this
5. Technical approach: how it works, the key decisions and why
6. What's different: honest differentiation
7. Invitation for feedback: ask for specific input

Keep it to 100-200 words, in factual, direct language, with technical details. Do not use it for additional promotion. The **First Comment** part of the draft format below is its template.

## Link strategy

Link to GitHub, not a marketing page: it signals a working product, the README becomes your landing page, and the HN audience expects to see code. Make it trivially easy to try: no signup if possible, and a free tier or demo.

## Voice and tone

Write in the first person ("I built", "I noticed"), with your backstory and technical honesty about challenges, trade-offs and limitations, in modest, direct, factual language. A corporate voice, hype, a hidden affiliation or fake enthusiasm from friends or employees fails.

| Mistake | Consequence |
| --- | --- |
| Vote manipulation | Votes don't count; post penalized |
| Hidden affiliation | Community flames you; lost trust |
| Marketing/sales language | Ignored by audience |
| Reposting same link | Flagged as duplicate |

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

## Engagement strategy

Comments are a stronger ranking signal than upvotes.

Respond to every comment, go deep into technical details, and share benchmarks and architecture diagrams. When criticized, find something to agree with first and stay factual: never get defensive or argue with critics. Never solicit upvotes or add promotional top-level comments.

Before posting, prepare:

- [ ] Answers for likely technical questions
- [ ] Benchmarks or examples ready to share
- [ ] Architecture diagrams to paste
- [ ] Responses to common criticisms
- [ ] 2-3 hours blocked to respond immediately

## Timing

| Time | Rationale |
| --- | --- |
| Sunday 11am-12pm | Highest average points |
| 12:00 UTC | Catches EU midday + early NA readers |
| 9 AM - 12 PM Pacific | Peak user activity |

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
- [ ] No signup/email gate to try it
- [ ] Voice is personal ("I built") not corporate
- [ ] No asks for upvotes anywhere
