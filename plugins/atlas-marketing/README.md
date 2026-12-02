# atlas-marketing

Marketing for a project, from its brand foundations to a reviewed draft: who you write for, what you publish and when, the content pipeline for six channels, and a review before anything goes out.

## Skills

| Skill | What it does | Example request |
| --- | --- | --- |
| `brand` | Defines the brand voice, the visual identity and the audience personas | "Define our brand voice" |
| `editorial` | Keeps the content themes, the content calendar and the pool of post ideas | "Plan the content calendar" |
| `content` | Takes one piece through context, research, plan, write and results, for blog, LinkedIn, X/Twitter, email, Hacker News and other social channels | "Write a post about our pricing change" |
| `content-review` | Checks a draft before it is published: the humanizer's lint and pattern scan, then an independent reviewer | "Is this post ready to publish?" |

## Agents

`content_reviewer` is a read-only reviewer that the `content-review` skill starts. It checks facts, legal and trademark risks, channel rules, structure and AI writing patterns, and returns its review as text. If the agent is not available, a fresh subagent runs the same review. If no subagent can be started, the skill reviews the draft itself, labels the result a self-review and does not mark it ready to publish.

## Install

```
claude plugin install atlas-marketing --marketplace alvarogar4/atlas
```

This adds the Atlas marketplace first when you have not added it yet. Inside a session, once it is added: `/plugin install atlas-marketing@atlas-marketplace`.

## Works best with

- `atlas-writing` is required. Claude Code installs it with this plugin. In other agents, install it yourself.
- `atlas-core` creates projects, defines their context, searches the notes and runs the research. Without it, a configured brain is still found and used, the current folder applies only when no brain is configured, and research runs inline.
- `atlas-media` makes the images, diagrams and video. Without it, this plugin writes an image brief.

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md

Upgrading from 3.x and configuration: https://github.com/alvarogar4/atlas#upgrading-from-3x
