---
name: content-review
description: Gates a marketing content draft before it is published, and only marketing content drafts. Runs the humanizer's lint and pattern scan, then an independent reviewer for facts, legal and trademark risks, channel rules and structure. Use for "review the draft", "is this post ready to publish", "check the blog post", and always before a draft from the content pipeline is published. Not for code, pull requests, client messages, plans or periodic reviews.
---

# Content review

The gate a content draft passes before it is published: the humanizer lints and scans it, then an independent reviewer reads it for facts, legal and trademark risks, channel rules and structure.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

`{SKILL_DIR}` in this skill's files is this skill's folder, `${CLAUDE_SKILL_DIR}`. Where that still reads as a variable name (agents other than Claude Code don't fill it in), use the folder this SKILL.md was loaded from; Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Review a draft before publishing | `workflows/review.md` |
| Review a file that is not in a content folder | `workflows/review.md` → Standalone draft |
| What the reviewer checks | `reference/review-checklist.md` |

## Setup

Run **Brain** and **Project** above (`workflows/review.md` adds one step between them), then read the project's `context.md`, `strategy/strategy.md`, `marketing/brand-voice.md` and `marketing/visual-identity.md` where they exist: they win over any default in this plugin. `{PROJECT_PATH}` (also `${PROJECT_PATH}`) is the project root and `{PROJECT}` its name.

## Rules

- No draft is published without this review. It ends in one of three statuses: BLOCKED must be fixed before publishing, NEEDS REVISION should be fixed and the user can override it, PASS is ready to publish.
- PASS covers one file as saved, by its SHA-256: the final lint and an independent reviewer (the `content_reviewer` agent, or a fresh subagent given its file) read that exact content, and nothing was left unchecked. A check that could not run makes the review NEEDS REVISION at best, and a lint that could not run makes it BLOCKED, saved to the review file so an older PASS never stays there.
- A blocking lint hit always blocks, even an em dash the humanizer's locale file allows and the user kept: the review file names it, so the user can publish knowingly.
- The humanizer runs twice, while the draft is written and again here. The linter finds the mechanical patterns, and the reviewer needs the humanizer's reference folder for the rest.

## Agent

`atlas-marketing:content_reviewer` (`agents/content_reviewer.md`) is the independent reviewer that step 5 of `workflows/review.md` starts; where the agent type is not available, a fresh subagent gets that file's body as its prompt. It reads the draft and the files it is handed and returns the review as text. It never writes a file: this skill applies the fixes and saves the review.

## Outside Claude Code

Elsewhere, call a skill or agent by the part of its name after the colon (`humanizer` for `atlas-writing:humanizer`); a sibling skill of this plugin sits at `../<skill>/`. Ask the user one question at a time, with your question tool if you have one.
