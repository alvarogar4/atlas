# Workflow: Review

`{SKILL_DIR}` in this file is the `content-review` skill's folder: the parent of this file's `workflow/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: Quality control — MANDATORY before publishing. Runs `atlas-marketing:content_reviewer` agent + humanizer pass.

## Humanizer Checks (CRITICAL)

Load the `atlas-writing:humanizer` skill for the full pattern reference and zero-tolerance checklist. Verify the draft against every pattern listed there. The humanizer was applied during writing; this pass catches anything that slipped through. You have rights to fix any pattern detected, even if it requires deep edits or its one of the less relevant patterns.

## Checkpoint Enforcement (CRITICAL)

**STOP AND WAIT at every checkpoint.**

## Setup

Run **Setup** from SKILL.md (Brain, Project, then the project's foundations), with one step between **Brain** and **Project** when the user names or attaches the draft. Collect that draft's project evidence first, before you read any project file or query any knowledge source:

- the draft's frontmatter `project` field;
- the project folder that holds the draft (`{BRAIN_PATH}/projects/<name>/` or an `ATLAS_PATH_<NAME>` folder);
- the project of the content folder it belongs to, found as the first bullet of step 2 says (the folder that holds a `3_draft-{channel}.md`, or the folder of a `0_context.md` or `1_research.md` that its `related` lists): the project folder that holds that content folder, and the `project` field of its `0_context.md` or `2_plan.md`.

When the evidence names one project, it counts as the request naming that project (rule 1 of **Project**). When two pieces of it name different projects, or it points to one project and the request or the working directory to another, ask once which project this review is for, and load foundations or a knowledge source only after the answer. When nothing names a project (no evidence, and neither the request nor the working directory gives one), the draft belongs to no project, as the last paragraph of **Project** says: skip the project's foundations and pass `Project root: none` and `Knowledge source: none` in step 5.

## Process

1. **Determine channel and topic**: Take the topic and the channel from the request. The Topic Determination pattern is in the `content` skill's SKILL.md (`../content/SKILL.md`).

2. **Resolve the draft, once.** Every later step uses this one absolute `{DRAFT_PATH}`: the read, the lint, the reviewer's input, the edits and the report.

   - The user named or attached a file: that file is `{DRAFT_PATH}`. Do not look for another draft of the same topic. Then look for the content folder it belongs to, which is `{CONTENT_FOLDER}` for the rest of this review: the folder that holds it, when it is a `3_draft-{channel}.md` inside a content folder; otherwise the folder of a `0_context.md` or `1_research.md` that its frontmatter `related` lists (wikilink paths start at the brain root, or at the current folder when there is no brain), or, when the review has a project, the content folder whose `2_plan.md` records this file under `drafts:` (`grep -rlF --include=2_plan.md -e "{DRAFT_PATH}" "{CONTENT_DIR}"`). Take the channel from that record, from the draft's `channel` field or from the request. Only when none of these finds a folder, follow **Standalone draft** below.
   - Otherwise resolve `{CONTENT_DIR}`, `{CONTENT_FOLDER}` and `{DRAFT_PATH}` as Content Folder Discovery says in the `content` skill's SKILL.md (`../content/SKILL.md`): the draft is the path `2_plan.md` records for the channel under `drafts:`, otherwise `{CONTENT_FOLDER}/3_draft-{channel}.md`. When several folders match the topic, ask which one.

   Check that it exists: `test -f "{DRAFT_PATH}"`. If it does not: "I don't see a draft for this channel yet. Want to write it?" `{REVIEW_PATH}` is `{CONTENT_FOLDER}/4_review-{channel}.md` whenever the draft has a content folder, wherever the draft itself sits, or `{name}-review.md` next to a standalone draft.

3. **Read context, draft, and research into context:**

```bash
cat "${CONTENT_FOLDER}/0_context.md"
cat "{DRAFT_PATH}"
cat "${CONTENT_FOLDER}/1_research.md"
```

The `0_context.md` defines the angle, constraints, and framing decisions. The review must verify the draft respects these.

**A corrections log left in the draft.** Atlas 3.x appended its log to the end of the draft, once per review: a `---` line, then a `## Corrections Applied` section that opens with a `**Date**:` line and holds `### Humanizer Fixes` or `### Reviewer Fixes` subsections. That generated log is not content. Recognise it by the dated fix subsections: a `## Corrections Applied` section without that `**Date**:` line and those subsections was written by the author, and stays in the draft. When the draft ends with the generated log, move it out before step 4. Move it only when the review file may be written: for a review file outside the project, ask the question of **Standalone draft** now, and without a yes leave the draft as it is and say that its log will be read as content. To move it:

- First check whether `{REVIEW_PATH}` already keeps this log (an earlier run can save it there and stop before the cut). Compare them block by block. A corrections block starts at a `## Corrections Applied` heading that opens a line of its own, outside any code block or quote, and runs to the next `## ` heading or the end of the file, leaving out its `---` lines. An `## Earlier corrections (moved from the draft)` heading right above it belongs to it. These blocks are what step 8 keeps of an existing review file. The log in the draft splits into blocks the same way, one per review that wrote it. Pair the blocks one to one: a block of the log pairs with a block of the file that it matches word for word, from that block's `## Corrections Applied` heading on, and each block of the file pairs with one block of the log at most, so a log that holds the same block twice needs it twice in the file. The same words anywhere else, such as a quote in the summary or in an issue, do not count. A block of the log left without a pair is missing from the file. When none is missing, add nothing to the file, not even a second heading. Otherwise save only the missing blocks, unchanged and in the log's order, at the end of `{REVIEW_PATH}`, under `## Earlier corrections (moved from the draft)`. When `{REVIEW_PATH}` does not exist yet, create it with `## Review Status: BLOCKED`, the reason "the review did not finish", and that section; step 8 replaces the status.
- Then read `{REVIEW_PATH}` back and pair the blocks again by the same test. Cut out of `{DRAFT_PATH}` only the blocks of the log that now have a pair, each with its `---` lines. A block still without one stays in the draft: tell the user it was not saved and will be read as content.

Lint and review only what is left.

4. **Apply humanizer verification pass (systematic, not intuitive):**

The writing pass applied humanizer rules during generation. This pass is a **mandatory systematic scan** in two stages.

First, the linter. It is deterministic and takes a second. It lives in the humanizer skill, which is in another plugin: never work out a path to it yourself, and never look for it in this plugin. Load the `atlas-writing:humanizer` skill and follow its **Lint for a caller** section on `{DRAFT_PATH}`. Keep the report for step 5 and carry on here: the report is a step of this review, not its end. Note the humanizer's own folder as `{HUMANIZER_DIR}`: the folder its SKILL.md was loaded from, which that skill states itself in its `{SKILL_DIR}` note. In Claude Code it is also the "Base directory for this skill" line of the humanizer. If you cannot tell the folder, pass "none" in step 5.

Every blocking hit must be fixed; then lint again until the report says `PASS`. Warnings need your judgement. If the humanizer skill is not available, or the report is `NOT RUN`, stop here: the review is BLOCKED with the reason "the humanizer check could not run" plus the linter's own `NOT RUN:` line when there is one. Tell the user to install `atlas-writing` only when the skill itself is missing. The same goes for blocking hits you cannot fix: BLOCKED, with the hits as the reason. Before you stop, save that BLOCKED status and its reason as `{REVIEW_PATH}` (step 8, with the final lint as `NOT RUN` or `BLOCKED` and the checks that did not run marked `NOT RUN` or `NOT CHECKED`), so an earlier PASS in that file does not outlive this run. For a review file outside the project, the question of **Standalone draft** comes first.

Second, go through every one of the 43 patterns in the zero-tolerance checklist, one by one, actively searching the draft text for each pattern. Do NOT do a "read and spot what jumps out" pass. That misses subtle variants, and the linter only sees about a third of the patterns. The structural ones (25 to 29) and the agency ones (38 to 43) are invisible to it.

For each pattern: read its description, then scan the entire draft looking specifically for that pattern. Check for **variant forms**, not just the exact examples listed.

Load the `atlas-writing:humanizer` skill, work through the checklist row by row, fix any patterns found, track all changes.

This runs before QA so the reviewer evaluates the actual content that will be published.

5. **Start the `content_reviewer` agent on the humanized draft:**

```
subagent_type: atlas-marketing:content_reviewer
prompt: "Review {channel} content before it is published.

IMPORTANT: Do NOT create or change any file. Return your findings as text only. The main agent saves them.

Draft: {DRAFT_PATH}
Context: {CONTENT_FOLDER}/0_context.md (or 'none')
Research: {CONTENT_FOLDER}/1_research.md (or 'none')
Channel: {channel}
Channel guidelines: {SKILL_DIR}/../content/channels/{channel}.md
Review checklist: {SKILL_DIR}/reference/review-checklist.md
Project root: {PROJECT_PATH} (or 'none')
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}
Humanizer lint report:
{the report from step 4, pasted}
Humanizer reference folder: {HUMANIZER_DIR}/reference (or 'none')

All paths are absolute. Read each file with the Read tool. Use the review checklist as your primary reference.

Check:
0. Context compliance (BLOCKING): Verify the draft respects every constraint, angle, and framing decision from 0_context.md. Any violation is a BLOCKED issue.
1. Typos and grammar issues (with line numbers)
2. Factual accuracy (verify against research sources)
3. Legal issues (claims, trademark, copyright). Scan the draft for every third-party product, technology, or brand name mentioned. For each one:
  - Check `{PROJECT_PATH}/context.md` for project-specific trademark rules (skip this with Project root 'none')
  - If not covered there, check the product's official website for their trademark usage guidelines
  - Apply the correct symbol (®, ™) with the frequency and placement that brand requires
  - This is a **blocking** check: missing trademark symbols = BLOCKED status
4. Brand voice consistency
5. Channel compliance (BLOCKING): read the channel guidelines file. Verify every measurable constraint — character limits, keyword placement, word counts, structure rules, quality checklist items. Any violation is a BLOCKED issue. This is a systematic check, not a spot check.
6. GEO compliance (blog only, BLOCKING): read the GEO section of the channel guidelines file and work through the GEO checklist item by item. Verify the answer capsule survives extraction, every H2 leads with its own answer, lead forms vary across sections, no section opener depends on a pronoun from a previous section, and the FAQ questions are real rather than invented. A missing or teasing capsule is BLOCKED. Repeated lead forms are BLOCKED (they are also a humanizer 27 violation).
7. CTA effectiveness
8. Flow & structure: ideas introduced in one section are resolved in corresponding sections, logical linear progression, no orphaned concepts
9. AI writing patterns: read the humanizer reference files and report the structural and voice patterns the lint report cannot see, each with its pattern number and line.

Return:
- Overall status: PASS / NEEDS_REVISION / BLOCKED
- Issues found with severity (critical/warning/suggestion)
- Specific line numbers for each issue
- Recommended fixes
- Strengths noted"
```

If the agent type is not available, start a fresh general-purpose subagent instead. Its prompt is the body of `{SKILL_DIR}/agents/content_reviewer.md` (everything after the frontmatter), followed by the prompt above with every value filled in; it creates no file either. Only when you cannot start a subagent at all, follow that file yourself on the same inputs, and label the result "Self-review (no independent reviewer available)". A self-review is not independent: its status is NEEDS REVISION at best (step 8), and the review says so first.

6. **Apply the reviewer's fixes to `{DRAFT_PATH}`.** For each issue: read the line, apply the fix, and note the original and the new text for the review file. Only content goes into the draft. The corrections log is part of the review file (step 8): a log that quotes the removed text would put that text back into the file the user publishes. Optional suggestions are applied only when the user asks, and an applied suggestion is an edit like any other.

7. **Lint the final draft, and send a changed draft back to the reviewer.** After the last edit, take the draft's SHA-256 (the command of step 8) and keep it, then get the humanizer's **Lint for a caller** report on `{DRAFT_PATH}` once more. This report, on the file as it is saved, is the one the review states. If it is not `PASS`, fix the hits and lint again. If it still is not `PASS`, the review is BLOCKED: go to step 8. When the draft changed after the reviewer read it (fixes in step 6, or lint fixes here), the reviewer's verdict is about an older version: run step 5 again on the saved draft, with this lint report, then steps 6 and 7 for what it finds. The third reviewer run is the last: do not apply its fixes (step 6 is skipped for it), so the saved draft stays the file it read, and the status is that run's verdict.

8. **Save the review as `{REVIEW_PATH}`**, in the Review Output Format below, with the corrections log at its end. When `{REVIEW_PATH}` already exists, keep its corrections blocks (step 3 says what counts as one; the blocks step 3 moved there are among them) word for word below the new one. The rest of the old file is replaced. Under the status line, record `{DRAFT_PATH}` and the SHA-256 of the draft as it is saved now, after its last edit: `if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi < "{DRAFT_PATH}" | cut -d' ' -f1`. Compare it with the hash you took right before the last lint (the same command): when they differ, the draft changed while it was being checked, so the status is NEEDS REVISION with the reason "changed during review", and the review runs again. The status covers that file with that content only: the `content` skill's status check reports any other file, or any later change, as changed since review. The status is PASS only when the final lint is `PASS`, the last reviewer run returned PASS on the draft as it is saved now (no edit after that run read it), that reviewer was independent (the agent or a fresh subagent, step 5), and nothing was left unchecked. A check that could not run (the reviewer's AI-pattern scan with no humanizer reference folder, a channel guidelines file or a checklist that could not be read) makes the status NEEDS REVISION at best, and the review names the unchecked part first. A self-review counts as such a check. Every reviewer check (typos, legal, facts, flow, channel and, for a blog, GEO) is `NOT CHECKED`, with its details left out, whenever no reviewer run read the draft as it is saved now: the review stopped before step 5, or the draft was edited after the last reviewer run read it (for example, step 7 stops on lint hits that remain after the step 6 fixes). A review that stops early (step 4 or 7) is saved here too, as BLOCKED with its reason, and with the reviewer checks set by that rule.

9. **CHECKPOINT — STOP AND WAIT.** Present review results:

**If BLOCKED:**

```
Review: BLOCKED

{n} issues found and fixed, but {n} blockers remain:
1. [Line X]: {issue} → Fix: {recommendation}

Next: Edit draft manually, then re-run review.
```

**If NEEDS REVISION:**

```
Review: NEEDS REVISION

{n} warnings remain:
1. [Line X]: {issue}

Options:
1. Fix and re-review
2. Override and proceed
```

**STOP AND WAIT.**

**If PASS:**

```
Review: PASS

Content is ready for publication!
{n} suggestions for consideration (optional).
```

### Output

**If PASS:**

```
Content is ready! You can now:
- Copy the content from `{DRAFT_PATH}` to your publishing platform
- Create the images with `atlas-media` if it is installed; otherwise write an image brief (the `content` skill → Visual assets).

When the channel needs an image and `resources/` holds only a prompt or a brief, the image is **pending**, never "fixed": the report says "Image: pending ({path})" and the output above lists it as the step left before publishing.

After publishing, I can help track performance results.
```

### Standalone draft

A draft is standalone when step 2 finds no content folder for it: a file the user wrote somewhere else, an export with no link back to its content folder, a page in another repository. The process above applies, with these differences:

- Take the channel from the user or from the draft's frontmatter. If neither says, ask once.
- Review the file you were given. Never look for a pipeline draft of the same topic to use in its place.
- Context and research are optional. With no content folder, skip their two `cat` lines in step 3 and pass `Context:` and `Research:` as 'none' in step 5.
- `{REVIEW_PATH}` is `{name}-review.md` next to the draft, where `{name}` is the draft's file name without its extension.
- When that folder is outside the project, say where the review will be saved and ask once before writing it. This is the write check of the **Project** section in SKILL.md. The draft itself is the path the user gave, so the fixes go into it without another question.
- The corrections log goes into that review file, as for any draft.

## Review Output Format

```markdown
# Content Review: {Title}

**Channel**: {channel}
**Date**: {ISO date}
**Reviewer**: {atlas-marketing:content_reviewer | fresh subagent given its file | Self-review (no independent reviewer available) | none, the review stopped before step 5}; runs: {n}

## Review Status: {PASS | NEEDS REVISION | BLOCKED}

**Reviewed draft**: `{DRAFT_PATH}`
**Draft SHA-256**: {the hash from step 8}

## Humanizer Check

**Status**: {PASS | FIXED | BLOCKED | NOT RUN}
**Patterns fixed**: {count}
**Final lint, on the saved draft after the last edit**: {PASS | BLOCKED | NOT RUN}
**Reviewer AI-pattern hits**: {count, or NOT CHECKED}

## Checks

### Typos & Grammar

**Status**: {PASS | ISSUES FOUND | NOT CHECKED}

### Legal Risks (Trademarks, Copyright, etc.)

**Status**: {PASS | ISSUES FOUND | NOT CHECKED}

### Factual Accuracy

**Status**: {PASS | ISSUES FOUND | NOT CHECKED}

### Channel-Specific ({channel})

**Status**: {PASS | ISSUES FOUND | NOT CHECKED}

### GEO (blog only)

**Status**: {PASS | ISSUES FOUND | N/A | NOT CHECKED}
{N/A for any channel but blog. For a blog, NOT CHECKED whenever no reviewer run read the draft as it is saved now (step 8). The three lines below only when the status is PASS or ISSUES FOUND; leave them out for N/A or NOT CHECKED}
**Capsule**: {extractable | teasing | missing}
**Section leads**: {n} of {n} answer-first, {n} distinct lead forms
**FAQ**: {n} questions, {n} flagged as invented

### Flow & Structure

**Status**: {PASS | ISSUES FOUND | NOT CHECKED}

## Summary

- Total issues: {count}
- Blocking issues: {count}
- AI patterns fixed: {count}
- Recommendations: {count}

---

## Corrections Applied

**Date**: {ISO date}

### Humanizer Fixes

{n} AI patterns fixed:

1. [Line X]: "{original}" → "{fixed}"

### Reviewer Fixes

{n} issues fixed:

1. [Line X]: {issue type} - "{original}" → "{fixed}"
2. [Line X]: AI pattern {number} - "{original}" → "{fixed}"
```
