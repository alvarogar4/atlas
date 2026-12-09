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

`${CLAUDE_SKILL_DIR}` is this skill's own folder. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

The output is a flat PNG. For a diagram someone will keep editing (an Excalidraw file, for example), use another tool.

## Workflow

1. **Colors.** Read the project's visual identity first and use its colors and style as defaults: `{PROJECT_PATH}/marketing/visual-identity.md`. If the file does not exist and the `atlas-marketing:brand` skill is available, offer to define it there first. Otherwise ask the user for the colors (primary and secondary), the style and the mood, and use the answers for this asset only. A diagram that belongs to no project reads no visual identity and gets no offer and no question about one: use a plain, readable palette, or the colors the request gives, and tell the user in one line that no project visual identity was used.
2. **Write the HTML** as `{NN}-{name}.html` in the output folder, from a copy of `${CLAUDE_SKILL_DIR}/tools/schema-generation-assets/_template.html`. Fill its color variables (each names its visual-identity field), set the canvas size on `body`, and build with its patterns: cards, highlighted and muted boxes, labels, badges and connectors.
3. **Render** with one command, so the output folder is an absolute path before the `cd`:

   ```bash
   OUT="$(cd "{OUTPUT_FOLDER}" && pwd)" &&
   cd "${CLAUDE_SKILL_DIR}/tools/schema-generation-assets" &&
   { [ -d node_modules ] || bun install; } &&
   bun generate-pngs.mjs "$OUT"
   ```

   Every `.html` in that folder whose name does not start with `_` becomes a PNG next to it, at twice the `body` size.
4. **Check the PNG.** `Read` it. The diagram is done when all of these hold; until then, edit the HTML and render again:
   - **Layout:** the content fills the canvas, with no more than 5 to 8% margin on any side, centered both ways, with no large empty gaps and no element floating unconnected.
   - **Connections:** every arrow or line starts at its source and reaches its target. Prefer CSS connections (gradient divs, borders, `::before` and `::after`) over SVG paths, whose coordinates drift from CSS-positioned elements. With SVG, check that each path's ends sit on the rendered elements.
   - **Text:** body at least 13px, headings and titles 16px, labels on small elements 11px, and all of it passes a WCAG contrast test against its background.
   - **Consistency:** no emojis in a professional or technical diagram (use icons or shapes), the template's color variables throughout, and the same border radius, padding and shadow on similar elements.

To optimize or crop the PNG afterwards, load the `images` skill and follow it.

## Canvas sizes

| Use case | Size | Ratio |
| --- | --- | --- |
| Blog wide diagram | 1200x800+ | varies |
| Comparison, two panels | 1200x660 | side by side |
| Comparison, detailed | 1456x1020 | more space |
| OG card | 1200x630 | 1.91:1 |
| Square | 1080x1080 | 1:1 |

## Output location

A diagram made for a piece of content goes in that content folder's `resources/`, the source next to the render: `{CONTENT_FOLDER}/resources/{NN}-{name}.html` and `.png`. `{CONTENT_FOLDER}` is the one the content workflow is working in, or the one the user names. `{NN}` follows the numbering of the assets already in `resources/` (`01-distributed-architecture`, `02-data-flow`). Reference the PNG in the content as `./resources/{filename}`.

With no content folder, save both files to the path the user gives, or to `./resources/` in the current folder. Resolve a relative output folder against the folder the session started in, never against the assets folder: a relative path there points inside the skill.

Outside Claude Code, a name such as `atlas-marketing:brand` is the skill or agent after the colon. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
