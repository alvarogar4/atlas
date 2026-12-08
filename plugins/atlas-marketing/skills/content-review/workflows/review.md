# Workflow: Review
`{SKILL_DIR}` in this file is the `content-review` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Stop and wait at every checkpoint.**

## Setup

Run **Setup** from SKILL.md. When the user names or attaches the draft, collect that draft's project evidence between **Brain** and **Project**, before you read any project file or query any knowledge source:

- the draft's frontmatter `project` field;
- the project folder that holds the draft (`{BRAIN_PATH}/projects/<name>/` or an `ATLAS_PATH_<NAME>` folder);
- the content folder it belongs to, found as the first bullet of step 2 says (the folder that holds a `3_draft-{channel}.md`, or the folder of a `0_context.md` or `1_research.md` that its `related` lists): the project folder that holds it, and the `project` field of its `0_context.md` or `2_plan.md`.

Then:

- **The evidence names one project.** It counts as the request naming that project (rule 1 of **Project**).
- **It conflicts** (two pieces name different projects, or it points to one project and the request or the working directory to another). Ask once which project this review is for, and load foundations or a knowledge source only after the answer.
- **Nothing names a project** (no evidence, and neither the request nor the working directory gives one). The draft belongs to no project, as the last paragraph of **Project** says: skip the project's foundations and pass `Project root: none` and `Knowledge source: none` in step 5.

## Process

### 1. Determine channel and topic

Take the topic and the channel from the request. The Topic determination pattern is in the `content` skill's SKILL.md (`../content/SKILL.md`).

### 2. Resolve the draft, once

Every later step uses this one absolute `{DRAFT_PATH}`: the read, the lint, the reviewer's input, the edits and the report.

- **The user named or attached a file.** It is `{DRAFT_PATH}`: do not look for another draft of the same topic. Its content folder, `{CONTENT_FOLDER}` for the rest of this review, is the folder that holds it, when it is a `3_draft-{channel}.md` inside a content folder; otherwise the folder of a `0_context.md` or `1_research.md` that its frontmatter `related` lists (wikilink paths start at the brain root, or at the current folder when there is no brain), or, when the review has a project, the content folder whose `2_plan.md` records this file under `drafts:` (`grep -rlF --include=2_plan.md -e "{DRAFT_PATH}" "{CONTENT_DIR}"`). Take the channel from that record, from the draft's `channel` field or from the request. Only when none of these finds a folder, follow **Standalone draft** below.
- **Otherwise** resolve `{CONTENT_DIR}`, `{CONTENT_FOLDER}` and `{DRAFT_PATH}` as Content folder discovery says in the `content` skill's SKILL.md (`../content/SKILL.md`): the draft is the path `2_plan.md` records for the channel under `drafts:`, otherwise `{CONTENT_FOLDER}/3_draft-{channel}.md`. When several folders match the topic, ask which one.

If `test -f "{DRAFT_PATH}"` fails: "I don't see a draft for this channel yet. Want to write it?"

`{REVIEW_PATH}` is `{CONTENT_FOLDER}/4_review-{channel}.md` whenever the draft has a content folder, wherever the draft itself sits, or `{name}-review.md` next to a standalone draft.

### 3. Read context, draft and research into context

```bash
cat "{CONTENT_FOLDER}/0_context.md"
cat "{DRAFT_PATH}"
cat "{CONTENT_FOLDER}/1_research.md"
```

The review verifies that the draft respects the angle, constraints and framing decisions of `0_context.md`.

### 4. Run the humanizer pass, in two stages

The draft was humanized while it was written. This pass is a mandatory, systematic scan for what slipped through, run before the reviewer so that the reviewer reads what will be published. Fix any pattern you find, also with deep edits and for the less relevant patterns, and track every change.

Load the `atlas-writing:humanizer` skill. It is in another plugin: never work out a path to its linter yourself, and never look for it in this plugin. Note the humanizer's folder as `{HUMANIZER_DIR}`: the folder its SKILL.md was loaded from, which that skill states in its own `{SKILL_DIR}` note (in Claude Code, also the humanizer's "Base directory for this skill" line). If you cannot tell the folder, pass "none" in step 5.

**First, the linter.** Follow the humanizer's **Lint for a caller** section on `{DRAFT_PATH}`, keep the report for step 5 and carry on here: the report is a step of this review, not its end.

- Fix every blocking hit, then lint again until the report says `PASS`. Warnings need your judgment.
- The humanizer skill is not available, or the report is `NOT RUN`: stop here. The review is BLOCKED with the reason "the humanizer check could not run", plus the linter's own `NOT RUN:` line when there is one. Tell the user to install `atlas-writing` only when the skill itself is missing.
- Blocking hits you cannot fix stop the review the same way: BLOCKED, with the hits as the reason.
- Before you stop, save that BLOCKED status and its reason as `{REVIEW_PATH}` (step 8, with the final lint as `NOT RUN` or `BLOCKED` and the checks that did not run marked `NOT RUN` or `NOT CHECKED`), so an earlier PASS in that file does not outlive this run. For a review file outside the project, the question of **Standalone draft** comes first.
- An em dash (U+2014) that the humanizer's locale file for the draft's language lists as an intentional use (in Spanish, dialogue and a transcriber's interruption inside a quotation, never a parenthetical aside) is still a blocking `p13 em dash` hit, and the lint does not pass. Show the user each such line and ask whether to keep it, unless they already said so in this conversation. **Stop and wait.** Rewrite each line they do not keep. A kept line stays as it is, here and in step 7, and does not stop the review: carry on through the reviewer, and at step 8 the status is BLOCKED, with each kept em dash named as "allowed by the locale file, kept by the user", so the user can publish knowingly.

**Second, the 43 patterns.** Go through the humanizer's zero-tolerance checklist row by row: read the pattern's description, then scan the whole draft for that pattern and its **variant forms**, not only the examples listed. Never read once and fix what jumps out: that misses subtle variants, the linter sees only about a third of the patterns, and the structural ones (25 to 29) and the agency ones (38 to 43) are invisible to it.

### 5. Start the `content_reviewer` agent on the humanized draft

Each reviewer run reads a copy of the draft that nobody edits, so its verdict covers exactly the bytes it read.

- **The copy folder.** Before the first run, make it with `mktemp -d` and keep the path it prints as `{COPY_DIR}`. It is scratch space, not a project file: the write check of **Project** does not apply to it. If the command fails or prints no absolute path, the review is BLOCKED with the reason "the draft could not be copied" (step 8). If the folder is inside the brain, the project root or the draft's folder, delete it: the review is BLOCKED with the reason "no temporary folder outside the content" (step 8).
- **The copy.** Right before each run, copy the draft there under a new name, `cp "{DRAFT_PATH}" "{COPY_DIR}/{n}-{the draft's file name}"`, with `{n}` counting the copies from 1, and take the copy's SHA-256 (the command of step 8, on the copy). That copy is `{DRAFT_COPY}`, and its hash is the hash of the copy that run read. If the copy or its hash fails, the review is BLOCKED with the reason "the draft could not be copied" (step 8). Never hand the reviewer `{DRAFT_PATH}` itself. A run that step 7 starts reads the copy step 7 hands it instead.
- **The linked files.** List the local files that `{DRAFT_COPY}` links to in Markdown or HTML links (images and other files), resolve each against the folder of `{DRAFT_PATH}` to an absolute path, and mark the ones that do not exist as missing. The reviewer reads only the files it is handed and the files under the project root: a file you leave out is one it cannot check.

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

### 6. Apply the reviewer's fixes to `{DRAFT_PATH}`

Before the first edit, take the draft's SHA-256 (the command of step 8). If it is not the hash of the copy the last reviewer run read, the draft was edited while the reviewer read it and its fixes were written for another version: apply none of them, and go to step 7, which lints a new copy and hands that copy and its report to the next run. That run counts toward the three of step 7.

Otherwise, for each issue, read the line, apply the fix, and note the original and the new text for the review file. Only content goes into the draft: the corrections log is part of the review file (step 8), because a log that quotes the removed text would put that text back into the file the user publishes. Apply optional suggestions only when the user asks; an applied suggestion is an edit like any other.

### 7. Lint the final draft, and send a changed draft back to the reviewer

- After the last edit, make a new copy of the draft in `{COPY_DIR}` and take its hash, as step 5 does. Get the humanizer's **Lint for a caller** report on that copy, not on `{DRAFT_PATH}`: it is the report the review states.
- Not `PASS`: fix the hits in `{DRAFT_PATH}` and lint a new copy; an em dash the user kept stays (step 4). Still not `PASS` because of any other hit: the review is BLOCKED, go to step 8. With only kept em dashes left, the review is BLOCKED too, and it carries on below.
- The copy the last lint read is not the copy the last reviewer run read (their hashes differ: fixes in step 6, lint fixes here, or an edit by anyone else): the reviewer's verdict is about an older version. Run step 5 again, handing the reviewer this same copy and this lint report, then steps 6 and 7 for what it finds.
- The third reviewer run is the last. Do not apply its fixes (skip step 6 for it), so the saved draft stays the file whose copy it read. The status is that run's verdict, after the hash comparison of step 8.

### 8. Save the review as `{REVIEW_PATH}`

Use the Review output format below, with the corrections log at its end. A review that stops early (step 4, 5 or 7) is saved here too, as BLOCKED with its reason.

- **Delete the copies first.** Run `rm -rf "{COPY_DIR}"` when this review made one: every check that reads a copy is done, and an unpublished draft stays nowhere else. If the delete fails or is refused, save the review anyway and tell the user the folder's path.
- **The checks.** Take each check's status and the GEO figures from the last reviewer report (its Checks table), and its blockers and warnings into the Summary counts. When the reviewer could not read the review checklist, its report has no Checks table: the status is BLOCKED with that reason, and every reviewer check is `NOT CHECKED`.
- **An earlier review file.** When `{REVIEW_PATH}` already exists, keep its earlier `## Corrections Applied` sections word for word below the new one, and replace the rest of the old file.
- **The path and the hash.** Under the status line, record `{DRAFT_PATH}` and the SHA-256 of the draft as it is saved now, after its last edit: `if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi < "{DRAFT_PATH}" | cut -d' ' -f1`. The status covers that file with that content only: the `content` skill's status check reports any other file, or any later change, as changed since review.
- **A valid hash.** Every hash of this review (steps 5, 7 and 8) counts only when the command printed no error and exactly 64 hexadecimal characters. An empty or other value (the draft could not be read, or no hash tool ran) is never a match, even with another empty one: the review is BLOCKED with the reason "the draft could not be hashed".
- **The comparison.** Compare the saved draft's hash with the hash of the copy the last lint read (step 7) and, unless the review stopped early (step 4, 5 or 7), of the copy the last reviewer run read (step 5). If they differ, the draft changed while it was being checked: the status is NEEDS REVISION at best with the reason "changed during review", and the review runs again, unless the last reviewer run was the third: then it stops at step 9.
- **PASS** only when the final lint is `PASS`, the last reviewer run returned PASS on the draft as it is saved now (the copy it read has this hash), that reviewer was independent (the agent or a fresh subagent, step 5), and nothing was left unchecked.
- **A check that could not run** (the reviewer's AI-pattern scan with no humanizer reference folder, a channel guidelines file that could not be read, or a linked local file the reviewer could not read) makes the status NEEDS REVISION at best, and the review names the unchecked part first.
- **No reviewer run read the draft as it is saved now**: none finished (the review stopped in step 4 or 5), or the draft was edited while or after the last one read it (the copy that run read has another hash; for example, step 7 stops on lint hits that remain after the step 6 fixes). Every reviewer check (typos, legal, facts, flow, channel and, for a blog, GEO) is then `NOT CHECKED`, with its details left out. A review that stops early sets its reviewer checks by this rule.

### 9. Present the results

**Checkpoint: stop and wait.** Present the review results.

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

After a PASS, also show:

```
Content is ready! You can now:
- Copy the content from `{DRAFT_PATH}` to your publishing platform
- Create the images with `atlas-media` if it is installed; otherwise write an image brief (`../content/reference/writing.md` → Visual assets).

When the channel needs an image and `resources/` holds only a prompt or a brief, the image is **pending**, never "fixed": the report says "Image: pending ({path})" and the output above lists it as the step left before publishing.

After publishing, I can help track performance results.
```

## Standalone draft

A draft is standalone when step 2 finds no content folder for it: a file the user wrote somewhere else, an export with no link back to its content folder, a page in another repository. The process above applies, with these differences:

- Take the channel from the user or from the draft's frontmatter. If neither says, ask once.
- Review the file you were given. Never look for a pipeline draft of the same topic to use in its place.
- Context and research are optional. With no content folder, skip their two `cat` lines in step 3 and pass `Context:` and `Research:` as 'none' in step 5.
- `{REVIEW_PATH}` is `{name}-review.md` next to the draft, where `{name}` is the draft's file name without its extension.
- When that folder is outside the project, say where the review will be saved and ask once before writing it: this is the write check of **Project**. The draft itself is the path the user gave, so the fixes go into it without another question.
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
