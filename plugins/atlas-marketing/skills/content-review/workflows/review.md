# Workflow: Review

`{SKILL_DIR}` in this file is the `content-review` skill's folder, the parent of this `workflows/` folder, whichever skill sent you here; that skill's SKILL.md gives the real path.

The gate before publishing: the humanizer's lint and pattern scan, an independent reviewer on a copy nobody edits, and a saved review whose status covers one file with one hash.

## Which project

Run **Brain**, then, when the user names or attaches the draft, collect the draft's project evidence before you read any project file or query any knowledge source:

- the draft's frontmatter `project` field;
- the project folder that holds the draft (`{BRAIN_PATH}/projects/<name>/` or an `ATLAS_PATH_<NAME>` folder);
- the project of the content folder the draft belongs to (step 2, first bullet): the project folder that holds that content folder, and the `project` field of its `0_context.md` or `2_plan.md`.

One project named counts as the request naming it (rule 1 of **Project**). Two that disagree, or evidence that points away from the request or the working directory: ask once which project the review is for, and load foundations or a knowledge source only after the answer. Nothing names a project: the draft belongs to no project (the last paragraph of **Project**), so skip the foundations and pass `Project root: none` and `Knowledge source: none` in step 5. Then run **Project** and the rest of SKILL.md → Setup.

## Process

1. **Channel and topic.** Take them from the request (topic and slug rules: `../content/SKILL.md` → Content folder discovery).

2. **Resolve the draft, once.** Every later step uses this one absolute `{DRAFT_PATH}`: the read, the lint, the reviewer's input, the edits and the report.

   - The user named or attached a file: that file is `{DRAFT_PATH}`; don't look for another draft of the topic. Its content folder, `{CONTENT_FOLDER}` for the rest of the review, is the folder that holds it when it is a `3_draft-{channel}.md` inside a content folder; otherwise the folder of a `0_context.md` or `1_research.md` that its frontmatter `related` lists (wikilink paths start at the brain root, or at the current folder when there is no brain); or, when the review has a project, the content folder whose `2_plan.md` records this file under `drafts:` (`grep -rlF --include=2_plan.md -e "{DRAFT_PATH}" "{CONTENT_DIR}"`). Take the channel from that record, the draft's `channel` field or the request. When none of these finds a folder, follow **Standalone draft** below.
   - Otherwise resolve `{CONTENT_DIR}`, `{CONTENT_FOLDER}` and `{DRAFT_PATH}` as `../content/SKILL.md` → Content folder discovery says: the path `2_plan.md` records for the channel under `drafts:`, otherwise `{CONTENT_FOLDER}/3_draft-{channel}.md`. Several folders match → ask which one.

   Check that it exists (`test -f "{DRAFT_PATH}"`); if not: "I don't see a draft for this channel yet. Want to write it?" `{REVIEW_PATH}` is `{CONTENT_FOLDER}/4_review-{channel}.md` whenever the draft has a content folder, wherever the draft sits, and `{name}-review.md` next to a standalone draft.

3. **Read** `0_context.md`, the draft and `1_research.md`. The review checks that the draft respects the context's angle, constraints and framing.

4. **Humanizer pass.** First the linter. It belongs to the humanizer skill, in another plugin: never work out a path to it or look for it in this plugin. Load `atlas-writing:humanizer`, follow its **Lint for a caller** section on `{DRAFT_PATH}`, keep the report for step 5 and carry on: the report is not the end of the review. Note the humanizer's own folder as `{HUMANIZER_DIR}`, the folder its SKILL.md was loaded from, which its `{SKILL_DIR}` note states (in Claude Code, also its "Base directory for this skill" line); if you cannot tell, pass "none" in step 5.

   Fix every blocking hit and lint again until the report says `PASS`. Warnings need your judgment. If the humanizer skill is not available, or the report is `NOT RUN`, stop: the review is BLOCKED with the reason "the humanizer check could not run", plus the linter's own `NOT RUN:` line when there is one; tell the user to install `atlas-writing` only when the skill itself is missing. Blocking hits you cannot fix: BLOCKED too, with the hits as the reason. Before you stop, save that BLOCKED status and its reason as `{REVIEW_PATH}` (step 8, with the final lint as `NOT RUN` or `BLOCKED` and the checks that did not run as `NOT RUN` or `NOT CHECKED`), so an earlier PASS in that file does not outlive this run. For a review file outside the project, the question of **Standalone draft** comes first.

   An em dash (U+2014) that the humanizer's locale file for the draft's language lists as intentional (in Spanish, dialogue and a transcriber's interruption inside a quotation, never a parenthetical aside) is still a blocking `p13 em dash` hit, and the lint does not pass. Show the user each such line and ask whether to keep it, unless they already said so in this conversation. **Stop and wait.** Rewrite each line they don't keep. A kept line stays as it is, here and in step 7, and does not stop the review: carry on through the reviewer, and at step 8 the status is BLOCKED, with each kept em dash named as "allowed by the locale file, kept by the user".

   Then go through all 43 patterns of the humanizer's checklist one by one, searching the whole draft for each pattern and its variant forms: a read-through misses them, and the linter sees only about a third (not the structural patterns 25 to 29 or the agency ones 38 to 43). Fix every hit, even when it takes deep edits, and track each change for the corrections log.

5. **Start the reviewer on a copy.** Each run reads a copy of the draft that nobody edits, so its verdict covers exactly the bytes it read.

   - Before the first run, make a folder for the copies with `mktemp -d` and keep the path it prints as `{COPY_DIR}`. It is scratch space, not a project file: the write check of **Project** does not apply to it. If the command fails or prints no absolute path, the review is BLOCKED with the reason "the draft could not be copied" (step 8). If the folder is inside the brain, the project root or the draft's folder, delete it: the review is BLOCKED with the reason "no temporary folder outside the content" (step 8).
   - Right before each run, copy the draft there under a new name, `cp "{DRAFT_PATH}" "{COPY_DIR}/{n}-{the draft's file name}"`, with `{n}` counting the copies from 1, and take the copy's SHA-256 (the command of step 8, on the copy). That copy is `{DRAFT_COPY}`, and its hash is the hash of the copy that run read. If the copy or its hash fails, the review is BLOCKED with the reason "the draft could not be copied" (step 8); never hand the reviewer `{DRAFT_PATH}` itself. A run that step 7 starts reads the copy step 7 hands it instead.
   - List the local files `{DRAFT_COPY}` links to (Markdown or HTML links: images and other files), each resolved against the folder of `{DRAFT_PATH}` to an absolute path, marking the ones that don't exist as missing. The reviewer reads only what it is handed and what is under the project root.

```
   subagent_type: atlas-marketing:content_reviewer
   prompt: "Review {channel} content before it is published.
   
   Draft: {DRAFT_COPY}
   Draft it copies: {DRAFT_PATH} (relative links resolve against its folder)
   Context: {CONTENT_FOLDER}/0_context.md (or 'none')
   Research: {CONTENT_FOLDER}/1_research.md (or 'none')
   Channel: {channel}
   Channel guidelines: {SKILL_DIR}/../content/channels/{channel}.md
   Review checklist: {SKILL_DIR}/reference/review-checklist.md
   Project root: {PROJECT_PATH} (or 'none')
   Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}
   Humanizer lint report:
   {the last lint report, pasted: step 4's, or step 7's on a run that step 7 starts}
   Humanizer reference folder: {HUMANIZER_DIR}/reference (or 'none')
   Linked local files:
   {one absolute path per line, with ' (missing)' after each that does not exist; or 'none'}
   
   Work through the review checklist and return your report in its format. Create or change no file."
   ```

   If the agent type is not available, start a fresh general-purpose subagent instead. Its prompt is the body of `{SKILL_DIR}/agents/content_reviewer.md` (everything after the frontmatter), followed by the prompt above with every value filled in; it creates no file either.

6. **Apply the reviewer's fixes to `{DRAFT_PATH}`.** Before the first edit, take the draft's SHA-256 (the command of step 8). When it is not the hash of the copy the last reviewer run read, the draft was edited while the reviewer read it and its fixes were written for another version: apply none of them and go to step 7, which lints a new copy and hands that copy and its report to the next run (which counts toward the three of step 7). For each issue, read the line, apply the fix, and note the original and new text for the corrections log, which goes in the review file (step 8), never in the draft. Apply optional suggestions only when the user asks; they are then edits like any other.

7. **Lint the final draft, and send a changed draft back to the reviewer.** After the last edit, make a new copy in `{COPY_DIR}` and take its hash, as step 5 does, then get the **Lint for a caller** report on that copy, not on `{DRAFT_PATH}`. This is the report the review states. If it is not `PASS`, fix the hits in `{DRAFT_PATH}` and lint a new copy; an em dash the user kept stays (step 4). If any other hit remains, the review is BLOCKED: go to step 8. With only kept em dashes left, it is BLOCKED too, and it carries on below. When the copy the last lint read is not the copy the last reviewer run read (their hashes differ: fixes in step 6, lint fixes here, or someone else's edit), the verdict is about an older version: run step 5 again with this same copy and this lint report, then steps 6 and 7 for what it finds. The third reviewer run is the last: skip step 6 for it, so the saved draft stays the file whose copy it read, and the status is that run's verdict, after the hash comparison of step 8.

8. **Save the review as `{REVIEW_PATH}`**, in the Review output format below, with the corrections log at its end.

   - First delete `{COPY_DIR}` (`rm -rf "{COPY_DIR}"`) when this review made one, so an unpublished draft stays nowhere else. If that fails, save the review anyway and tell the user the folder's path.
   - Take each check's status and the GEO figures from the last reviewer report (its Checks table), and its blockers and warnings into the Summary counts. When the reviewer could not read the review checklist, its report has no Checks table: the status is BLOCKED with that reason, and every reviewer check is `NOT CHECKED`.
   - When `{REVIEW_PATH}` already exists, keep its earlier `## Corrections Applied` sections word for word below the new one, and replace the rest.
   - Under the status line, record `{DRAFT_PATH}` and the SHA-256 of the draft as saved now: `if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi < "{DRAFT_PATH}" | cut -d' ' -f1`. Compare it with the hash of the copy the last lint read (step 7) and, unless the review stopped early (step 4, 5 or 7), of the copy the last reviewer run read (step 5). When they differ, the draft changed while it was being checked: the status is NEEDS REVISION at best with the reason "changed during review", and the review runs again, unless the last reviewer run was the third; then it stops at step 9.
   - A hash (steps 5, 7 and 8) counts only when the command printed no error and exactly 64 hexadecimal characters. An empty or other value (the draft could not be read, or no hash tool ran) never matches, not even another empty one: the review is BLOCKED with the reason "the draft could not be hashed".
   - PASS only when the final lint is `PASS`, the last reviewer run returned PASS on the draft as saved now (the copy it read has this hash), that reviewer was independent (the agent or a fresh subagent, step 5), and nothing was left unchecked. A check that could not run (the AI-pattern scan with no humanizer reference folder, a channel guidelines file that could not be read, a linked local file the reviewer could not read) makes it NEEDS REVISION at best, and the review names the unchecked part first.
   - Every reviewer check (typos, legal, facts, flow, channel and, for a blog, GEO) is `NOT CHECKED`, details left out, whenever no reviewer run read the draft as saved now: no run finished (the review stopped in step 4 or 5), or the draft was edited while or after the last run read it (for example, step 7 stops on lint hits left after the step 6 fixes).
   - A review that stops early (step 4, 5 or 7) is saved here too, as BLOCKED with its reason, with the reviewer checks set by the rule above.

9. **Checkpoint: stop and wait.** Present the result:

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

**Stop and wait.**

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
- Create the images with `atlas-media` if it is installed; otherwise write an image brief (`../content/reference/writing.md` → Visual assets).

When the channel needs an image and `resources/` holds only a prompt or a brief, the image is **pending**, never "fixed": the report says "Image: pending ({path})" and the output above lists it as the step left before publishing.

After publishing, I can help track performance results.
```

### Standalone draft

A draft is standalone when step 2 finds no content folder for it: a file the user wrote elsewhere, an export with no link back to its content folder, a page in another repository. The process above applies, with these differences:

- Take the channel from the user or the draft's frontmatter; when neither says, ask once.
- Review the file you were given, never a pipeline draft of the same topic in its place.
- Context and research are optional: with no content folder, skip their reads in step 3 and pass `Context:` and `Research:` as 'none' in step 5.
- `{REVIEW_PATH}` is `{name}-review.md` next to the draft, `{name}` being the draft's file name without its extension.
- When that folder is outside the project, say where the review will be saved and ask once before writing it (the write check of **Project**). The draft itself is the path the user gave, so the fixes go into it without another question.
- The corrections log goes into that review file, as for any draft.

## Review output format

```markdown
# Content Review: {Title}

**Channel**: {channel}
**Date**: {ISO date}
**Reviewer**: {atlas-marketing:content_reviewer | fresh subagent given its file | none, the review stopped before a reviewer run}; runs: {n}

## Review Status: {PASS | NEEDS REVISION | BLOCKED}
{only when the final lint blocks on em dashes the user kept (step 4): **Kept em dashes**: line {n}, line {n}: allowed by the locale file, kept by the user}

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
