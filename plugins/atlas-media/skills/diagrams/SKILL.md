---
name: diagrams
description: Renders diagrams to PNG from HTML and CSS for posts, docs and READMEs, such as architecture diagrams, flowcharts, comparisons, data visuals and UI mockups. Use for "draw a diagram of X", "make a flowchart", "create an architecture diagram", "visualize this comparison". Not for Excalidraw files or other editable diagrams.
---

# Diagrams

**Brain level: project.** A diagram that belongs to no project (the repository you are in, a README) follows the last of the **Project** rules.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

`${CLAUDE_SKILL_DIR}` is this skill's folder, or the folder this SKILL.md was loaded from.

## Workflow

1. **Colors and style** come from `{PROJECT_PATH}/marketing/visual-identity.md`. If it is missing, offer to define it with the `atlas-marketing:brand` skill when that is available; otherwise ask for the primary and secondary colors, the style and the mood, for this diagram only. A diagram that belongs to no project uses the request's colors or a plain, readable palette: say in one line that no project visual identity was used.
2. **Write the HTML** as `{NN}-{name}.html` in the output folder, from a copy of `${CLAUDE_SKILL_DIR}/tools/schema-generation-assets/_template.html`: fill its color variables (each names its visual-identity field), set the canvas size on `body`, and build with its patterns.
3. **Render** with one command, which makes the output folder absolute before the `cd`:

   ```bash
   OUT="$(cd "{OUTPUT_FOLDER}" && pwd)" &&
   cd "${CLAUDE_SKILL_DIR}/tools/schema-generation-assets" &&
   { [ -d node_modules ] || { bun install && bunx playwright install chromium; }; } &&
   bun generate-pngs.mjs "$OUT"
   ```

   Every `.html` in that folder whose name does not start with `_` becomes a PNG next to it, at twice the `body` size.
4. **Check the PNG.** `Read` it, then edit and render again until all of these hold:
   - **Layout:** the content fills the canvas (at most 5 to 8% margin on any side), centered, with no large gaps and nothing floating unconnected.
   - **Connections:** every arrow runs from its source to its target. Prefer CSS connectors: SVG path coordinates drift from the HTML, so check each end.
   - **Text:** body at least 13px, headings 16px, labels on small elements 11px, all passing a WCAG contrast test.
   - **Consistency:** no emojis in a professional or technical diagram (icons or shapes instead), the template's color variables throughout, the same radius, padding and shadow on similar elements.

To optimize or crop the PNG, load the `images` skill.

## Canvas sizes

| Use case | Size |
| --- | --- |
| Blog wide diagram | 1200x800 or taller |
| Comparison, two panels | 1200x660 |
| Comparison, detailed | 1456x1020 |
| OG card | 1200x630 |
| Square | 1080x1080 |

## Output location

A diagram for a piece of content goes in that content folder's `resources/`, the `.html` next to its `.png`, numbered after the assets already there and linked as `./resources/{filename}`. Otherwise use the path the user gives, or `./resources/` in the current folder, resolved against the folder the session started in, never the assets folder.

Outside Claude Code, `atlas-marketing:brand` is the skill after the colon. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
