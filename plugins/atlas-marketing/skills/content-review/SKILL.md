---
name: content-review
description: Gates a marketing content draft before it is published, and only marketing content drafts. Runs the humanizer's lint and pattern scan, then an independent reviewer for facts, legal and trademark risks, channel rules and structure. Use for "review the draft", "is this post ready to publish", "check the blog post", and always before a draft from the content pipeline is published. Not for code, pull requests, client messages, plans or periodic reviews.
---

# Content review

The check a content draft passes before it is published: the humanizer's lint and pattern scan first, then an independent reviewer for facts, legal and trademark risks, channel rules and structure.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Review a draft before publishing | `workflows/review.md` |
| Review a file that is not in a content folder | `workflows/review.md` → Standalone draft |
| What the reviewer checks | `reference/review-checklist.md` |

## Setup

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md`, `{PROJECT_PATH}/marketing/brand-voice.md` and `{PROJECT_PATH}/marketing/visual-identity.md`. Load them before any work: they win over every default in this plugin (channel templates, CTA patterns, formatting rules). In this skill's files, `{PROJECT_PATH}` is the resolved project root and `{PROJECT}` its name: values you write in, not shell variables.

## Rules

- **The review is mandatory before a draft is published.** Never skip it.
- A review ends in one of three statuses: BLOCKED must be fixed before publishing; NEEDS REVISION should be fixed, and the user can override it; PASS is ready to publish.
- A check that could not run is never a PASS: the review names the unchecked part first and is NEEDS REVISION at best. If the humanizer's lint could not run at all, the review is BLOCKED, and that status is saved to the review file before the review stops, so an older PASS never stays there.
- The status describes the draft as saved after the last fix. A lint report or a reviewer verdict from before a later edit does not count: a draft edited after the reviewer read it, or while it was reading, goes back to the reviewer. The reviewer and the final lint read copies nobody edits, and PASS needs the copy the last reviewer run read, the copy the last lint read and the saved draft to have the same hash. The review file records the draft's path and SHA-256 next to the status, so a PASS covers that one file as saved and nothing else.
- A blocking lint hit always blocks, also an em dash the humanizer's locale file allows and the user kept: the review file names it as kept by the user, so the user can publish knowingly.
- Only an independent reviewer can give PASS: the `content_reviewer` agent, or a fresh subagent given its file.
- The humanizer runs twice: while the draft is written, and again here. The reviewer alone does not check AI patterns: the linter finds the mechanical ones, and the reviewer needs the humanizer's reference folder to see the rest.

## Agents

`atlas-marketing:content_reviewer` (`agents/content_reviewer.md`) is the independent reviewer that step 5 of `workflows/review.md` starts. Where the agent type is not available, a fresh subagent gets that file's body as its prompt. It reads the draft and the files it is handed, returns the review as text and never writes a file: this skill applies the fixes and saves the review.

## Works with

Create the images with `atlas-media` if it is installed; otherwise write an image brief (`../content/reference/writing.md` → Visual assets).

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the skill or agent after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
