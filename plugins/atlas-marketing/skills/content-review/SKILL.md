---
name: content-review
description: Gates a marketing content draft before it is published, and only marketing content drafts. Runs the humanizer's lint and pattern scan, then an independent reviewer for facts, legal and trademark risks, channel rules and structure. Use for "review the draft" (also when there is none yet), "is this post ready to publish", "check the blog post", and always before a draft from the content pipeline is published. Not for code, pull requests, client messages, plans or periodic reviews.
---

# Content review

The gate a content draft passes before it is published.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

`{SKILL_DIR}` in this skill's files is this skill's folder, `${CLAUDE_SKILL_DIR}`. Where that still reads as a variable name (agents other than Claude Code don't fill it in), use the folder this SKILL.md was loaded from.

## What to read

| What the user wants | Read |
| --- | --- |
| Review a draft before publishing, in a content folder or not | `workflows/review.md` |
| What the reviewer checks | `reference/review-checklist.md` |

## Setup

Run **Brain** and **Project** (`workflows/review.md` → Which project goes between them), then read the project's `context.md`, `strategy/strategy.md`, `marketing/brand-voice.md` and `marketing/visual-identity.md` where they exist: they win over any default in this plugin. `{PROJECT_PATH}` is the project root.

## Rules

- Every draft gets this review before it is published, unless the user skips it. It ends BLOCKED (fix before publishing), NEEDS REVISION (fix, or the user overrides) or PASS (ready). Every review of a draft saves its review file, also one that stops early or answers only "is it ready?". Its reply starts with the status and lists, by line, each fix made and each issue left.
- Only an independent reviewer gives PASS: the `atlas-marketing:content_reviewer` agent (`agents/content_reviewer.md`), or a fresh subagent given that file's body where the agent type is missing. It reads a copy of the draft and returns text; this skill applies the fixes and saves the review. A PASS covers one file as saved, by its SHA-256.

## Outside Claude Code

Elsewhere, call a skill or agent by the part of its name after the colon (`humanizer` for `atlas-writing:humanizer`); a sibling skill of this plugin sits at `../<skill>/`. Ask the user one question at a time, with your question tool if you have one.
