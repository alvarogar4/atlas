# Workflow: Review

`{SKILL_DIR}` in this file is the `content-review` skill's folder, the parent of this `workflows/` folder, whichever skill sent you here; that skill's SKILL.md gives the real path.

The gate before publishing: the humanizer's lint and pattern scan, an independent reviewer on a copy nobody edits, and a saved review whose status covers one file by its hash.

## Which project

Run **Brain**. When the user names or attaches the draft, collect its project evidence before you read any project file or query any knowledge source: the draft's frontmatter `project`, the project folder that holds the draft (`{BRAIN_PATH}/projects/<name>/` or an `ATLAS_PATH_<NAME>` folder), and the project of its content folder (step 2) with the `project` field of that folder's `0_context.md` or `2_plan.md`.

- One project named: it counts as the request naming it (rule 1 of **Project**).
- Two that disagree, or evidence that points away from the request or the working directory: ask once which project the review is for, and load foundations or a knowledge source only after the answer.
- None: the draft belongs to no project (the last paragraph of **Project**). Skip the foundations and pass `Project root: none` and `Knowledge source: none` in step 5.

Then run **Project** and the rest of SKILL.md → Setup.

## Process

"Is it ready?" runs the whole process: the fixes, the saved review and the report.

1. **Channel and topic.** From the request (topic and slug rules: `../content/SKILL.md` → Content folder discovery).

2. **Resolve the draft, once.** Every later step uses this one absolute `{DRAFT_PATH}`.
   - A file the user named or attached is `{DRAFT_PATH}`; look for no other draft. Its `{CONTENT_FOLDER}` is the folder that holds it when it is a `3_draft-{channel}.md`; otherwise the folder of a `0_context.md` or `1_research.md` its frontmatter `related` lists (wikilinks start at the brain root, or the current folder without a brain); otherwise, with a project, the content folder whose `2_plan.md` records it under `drafts:` (`grep -rlF --include=2_plan.md -e "{DRAFT_PATH}" "{CONTENT_DIR}"`). Take the channel from that record, the draft's `channel` field or the request. No folder found: **Standalone draft** below.
   - Otherwise resolve `{CONTENT_DIR}`, `{CONTENT_FOLDER}` and `{DRAFT_PATH}` by `../content/SKILL.md` → Content folder discovery.

   No file at `{DRAFT_PATH}`: "I don't see a draft for this channel yet. Want to write it?", and stop without saving anything. `{REVIEW_PATH}` is `{CONTENT_FOLDER}/4_review-{channel}.md` whenever the draft has a content folder, and `{name}-review.md` next to a standalone draft (`{name}` without the extension).

3. **Read** `0_context.md`, the draft and `1_research.md`. The draft must respect the context's angle, constraints and framing.

4. **Humanizer pass.** The linter belongs to the humanizer skill in another plugin: never work out a path to it or look for it here. Load `atlas-writing:humanizer`, follow its **Lint for a caller** on `{DRAFT_PATH}`, and note its folder as `{HUMANIZER_DIR}` (the folder its SKILL.md was loaded from; "none" if you cannot tell). Fix every blocking hit and lint again until `PASS`; warnings need your judgment.
   - Humanizer missing, or the report `NOT RUN`: the review is BLOCKED with the reason "the humanizer check could not run" plus the linter's `NOT RUN:` line if any; tell the user to install `atlas-writing` only when the skill is missing. Blocking hits you cannot fix: BLOCKED with the hits. Either way save the review now (step 8) so an earlier PASS in that file does not outlive this run.
   - An em dash (U+2014) that the humanizer's locale file lists as intentional (in Spanish, dialogue and a transcriber's interruption inside a quotation, never a parenthetical aside) is still a blocking `p13 em dash` hit. Show the user each such line and ask whether to keep it, unless they already said so in this conversation. **Stop and wait.** Rewrite the lines they don't keep. A kept line stays, the review carries on, and the final status is BLOCKED with each kept em dash named as "allowed by the locale file, kept by the user".

   Then check the draft against all 43 patterns of the humanizer's checklist, variant forms included: the linter does not see the structural ones (25 to 29) or most agency ones (38 to 43). Fix every hit, even with deep edits, and log each change for the corrections log.

5. **Run the reviewer on a copy**, so its verdict covers exactly the bytes it read.
   - Before the first run, `mktemp -d` and keep the printed path as `{COPY_DIR}`. It is scratch space outside the project's write check, and it must not be inside the brain, the project root or the draft's folder: if it is, delete it, and the review is BLOCKED with "no temporary folder outside the content".
   - Right before each run, `cp "{DRAFT_PATH}" "{COPY_DIR}/{n}-{draft file name}"` (`{n}` counts the copies from 1) and hash the copy (step 8's command). That copy is `{DRAFT_COPY}`. If the folder, the copy or the hash fails, the review is BLOCKED with "the draft could not be copied". Never hand the reviewer `{DRAFT_PATH}` itself.
   - List the local files `{DRAFT_COPY}` links to (Markdown or HTML links), resolved against the folder of `{DRAFT_PATH}`, marking the ones that don't exist as missing.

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
   Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as it names it; or 'none'}
   Humanizer lint report:
   {the last lint report, pasted}
   Humanizer reference folder: {HUMANIZER_DIR}/reference (or 'none')
   Linked local files:
   {one absolute path per line, ' (missing)' after each that does not exist; or 'none'}

   Work through the review checklist and return your report in its format. Create or change no file."
   ```

   Without the agent type, start a fresh general-purpose subagent whose prompt is the body of `{SKILL_DIR}/agents/content_reviewer.md` (after the frontmatter) followed by the prompt above; it creates no file either.

6. **Apply the reviewer's fixes to `{DRAFT_PATH}`.** First hash the draft: if it differs from the copy the last run read, someone edited it during the run, so apply none of the fixes and go to step 7. Otherwise apply each fix and note the original and new text for the corrections log (in the review file, never in the draft). Optional suggestions only when the user asks.

7. **Lint, and send a changed draft back.** After the last edit, copy and hash the draft as in step 5 and lint that copy with **Lint for a caller**: this is the report the review states. Fix any hit in `{DRAFT_PATH}` and lint a new copy; an em dash the user kept stays. Any other hit left, or `NOT RUN`: BLOCKED, go to step 8.

   When the last lint read a different copy than the last reviewer run, run step 5 again with this copy and report, then step 6 for what it finds, except in two cases:
   - **Something only the user can fix is left**: a missing fact or section, a placeholder, a decision. The draft cannot pass, so another run only repeats the verdict: go to step 8, where the status is BLOCKED or NEEDS REVISION by the issues left.
   - **The third run is the last**: skip step 6 after it, so the saved draft is the file its copy holds.

8. **Save the review as `{REVIEW_PATH}`**, in the format below.
   - First `rm -rf "{COPY_DIR}"`, so an unpublished draft stays nowhere else. If that fails, save anyway and give the user the folder's path.
   - Copy the Checks table and the GEO line of the last reviewer report. Its rows are all `NOT CHECKED`, details left out, when no reviewer run read the draft as saved now: no run finished, or the draft changed after the last run read it. Without a Checks table (the reviewer could not read the checklist) the status is BLOCKED with that reason.
   - Hash the saved draft: `if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi < "{DRAFT_PATH}" | cut -d' ' -f1`. A hash counts only with no error and exactly 64 hexadecimal characters; any other value matches nothing, and the review is BLOCKED with "the draft could not be hashed". When it differs from the copy the last lint read or the last reviewer run read, the status is NEEDS REVISION at best with "changed during review".
   - **PASS** only when the final lint is `PASS`, the last reviewer run was independent (step 5) and returned PASS on a copy with this hash, and nothing was left unchecked. A check that could not run (no humanizer reference folder, an unreadable channel guidelines or linked file) makes it NEEDS REVISION at best, named first.
   - A review that stops early (step 4, 5 or 7) is saved too, as BLOCKED with its reason.
   - When `{REVIEW_PATH}` exists, keep its earlier `## Corrections Applied` sections word for word below the new one and replace the rest.

9. **Report, then stop.** Reply in this shape, whatever other format you usually use:

   ```
   Review: {BLOCKED | NEEDS REVISION | PASS}

   Fixed:
   1. [Line X]: {what was wrong} → {what it says now}

   Left:
   1. [Line X]: {BLOCKER | WARNING | SUGGESTION}: {issue} → Fix: {recommendation}

   Next: {BLOCKED: edit the draft, then run the review again | NEEDS REVISION: fix and review again, or override and proceed | PASS: copy `{DRAFT_PATH}` to your publishing platform; image: {the file, "pending ({path})" or "none needed"}; after publishing I can record its results}
   ```

   When the channel needs an image and `resources/` holds only a prompt or a brief, the image is pending, never "fixed": it is the step left before publishing. Offer to make it with `atlas-media` if it is installed, otherwise to write an image brief (`../content/reference/writing.md` → Visual assets).

   **Stop and wait.**

### Standalone draft

A draft with no content folder (a file written elsewhere, an export, a page in another repository) goes through the same process, except:

- The channel comes from the user or the draft's frontmatter; when neither says, ask once.
- `Context:` and `Research:` are 'none'.
- When the review file would sit outside the project, say where and ask once before writing it (the write check of **Project**). The fixes go into the draft the user gave without another question.

## Review output format

```markdown
# Content Review: {Title}

**Channel**: {channel}
**Date**: {ISO date}
**Reviewer**: {atlas-marketing:content_reviewer | fresh subagent given its file | none, the review stopped before a reviewer run}; runs: {n}

## Review Status: {PASS | NEEDS REVISION | BLOCKED}
{only when the lint blocks on em dashes the user kept: **Kept em dashes**: line {n}, line {n}: allowed by the locale file, kept by the user}

**Reviewed draft**: `{DRAFT_PATH}`
**Draft SHA-256**: {the hash from step 8}

## Humanizer Check

**Status**: {PASS | FIXED | BLOCKED | NOT RUN}
**Patterns fixed**: {count}
**Final lint, on the saved draft after the last edit**: {PASS | BLOCKED | NOT RUN}
**Reviewer AI-pattern hits**: {count, or NOT CHECKED}

## Checks

{the last reviewer report's Checks table and GEO line, or every row NOT CHECKED (step 8)}

## Left to fix

1. [Line X]: {severity}: {issue} → {fix}

---

## Corrections Applied

**Date**: {ISO date}

1. [Line X]: {humanizer pattern {n} | reviewer: {check}}: "{original}" → "{fixed}"
```
