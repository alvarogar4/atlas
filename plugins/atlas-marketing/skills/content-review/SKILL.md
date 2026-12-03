---
name: content-review
description: Gates a marketing content draft before it is published, and only marketing content drafts. Runs the humanizer's lint and pattern scan, then an independent reviewer for facts, legal and trademark risks, channel rules and structure. Use for "review the draft", "is this post ready to publish", "check the blog post", and always before a draft from the content pipeline is published. Not for code, pull requests, client messages, plans or periodic reviews.
---

# Content review

The check a content draft passes before it is published. The humanizer lints and scans the draft first. An independent reviewer then reads it for facts, legal and trademark risks, channel rules and structure.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Review a draft before publishing | `workflows/review.md` |
| Review a file that is not in a content folder | `workflows/review.md` → Standalone draft |
| What the reviewer checks | `reference/review-checklist.md` |

## Setup

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `${PROJECT_PATH}/context.md`, `${PROJECT_PATH}/strategy/strategy.md`, `${PROJECT_PATH}/marketing/brand-voice.md`, `${PROJECT_PATH}/marketing/visual-identity.md`. The project's files win over this plugin's defaults (channel templates, CTA patterns, formatting rules): load them before any work. The workflow files write `{PROJECT_PATH}` or `${PROJECT_PATH}` for the resolved project root and `{PROJECT}` for its name.

## Rules

- The review is mandatory before a draft is published. It is never skipped.
- A review ends in one of three statuses. BLOCKED must be fixed before publishing. NEEDS REVISION should be fixed, and the user can override it. PASS is ready to publish.
- A check that could not run is never a PASS. The review names the unchecked part first and its status is NEEDS REVISION at best. If the humanizer's lint could not run at all, the review is BLOCKED, and that BLOCKED is saved to the review file before the review stops, so an older PASS never stays there.
- The status describes the draft as it is saved after the last fix. A lint report or a reviewer verdict taken before a later edit does not count: a draft edited after the reviewer read it goes back to the reviewer. The review file records the draft's path and SHA-256 next to the status, so a PASS covers that one file as saved and nothing else.
- Only an independent reviewer can give PASS: the `content_reviewer` agent, or a fresh subagent given its file. A review you write yourself is labelled a self-review and is NEEDS REVISION at best.
- The humanizer runs twice: while the draft is written, and again here. The reviewer agent alone does not check AI patterns. The linter finds the mechanical ones, and the reviewer needs the humanizer's reference folder to see the rest.

## Agents

`atlas-marketing:content_reviewer` is the independent reviewer that step 5 of `workflows/review.md` starts. Its definition is `agents/content_reviewer.md`; where the agent type is not available, a fresh subagent gets that file's body as its prompt. It reads the draft and the files it is handed, and returns the review as text. It never writes a file: this skill applies the fixes and saves the review.

## Works with

Create the images with `atlas-media` if it is installed; otherwise write an image brief (`../content/reference/writing.md` → Visual assets).

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
