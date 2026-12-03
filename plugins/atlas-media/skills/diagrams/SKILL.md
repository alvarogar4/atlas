---
name: diagrams
description: Diagrams rendered to PNG from HTML and CSS, such as architecture diagrams, flowcharts, comparisons, data visuals and UI mockups. Use for "draw a diagram of X", "make a flowchart", "create an architecture diagram", "visualize this comparison". For posts, docs and READMEs. Not for Excalidraw files or other editable diagrams.
---

# Diagrams

Diagrams written as HTML and CSS and rendered to PNG: architecture diagrams, flowcharts, comparisons, data visuals and UI mockups for posts, docs and READMEs. The output is a flat PNG: for a diagram someone will keep editing (an Excalidraw file, for example), use another tool.

**Brain level: project.** A diagram that belongs to no project (the repository you are in, a README) follows the last of the **Project** rules.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Create a diagram, schema or flowchart | `tools/schema-generation.md` |
| Optimize or crop the PNG afterwards | Load the `images` skill and follow it |

## Canvas sizes

| Use case | Size | Ratio |
| --- | --- | --- |
| Blog wide diagram | 1200x800+ | varies |
| Comparison, two panels | 1200x660 | side by side |
| Comparison, detailed | 1456x1020 | more space |
| OG card | 1200x630 | 1.91:1 |
| Square | 1080x1080 | 1:1 |

## Output location

A diagram made for a piece of content goes in that content folder's `resources/`, the source next to the render:

```
{CONTENT_FOLDER}/resources/
├── {NN}-{name}.html    # Source
└── {NN}-{name}.png     # Rendered PNG
```

`{CONTENT_FOLDER}` is the content folder the diagram is for, as an absolute path: the one the content workflow is working in, or the one the user names. `{NN}` follows the numbering of the assets already in `resources/`. Reference the PNG in the content as `./resources/{filename}`.

With no content folder, save both files to the path the user gives, or to `./resources/` in the current folder. The guide writes `${CONTENT_FOLDER}/resources` in its steps: use the folder you chose in its place, as an absolute path. Resolve a relative one against the folder the session started in, never against the assets folder the guide runs its commands from: a relative path there points inside the skill.

## Visual identity

Read the project's visual identity first and use its colours and style as defaults: `{PROJECT_PATH}/marketing/visual-identity.md`. If the file does not exist and the `atlas-marketing:brand` skill is available, offer to define it there first. Otherwise ask the user for the colours (primary and secondary), the style and the mood, and use the answers for this asset only.

A diagram that belongs to no project skips the paragraph above: read no visual identity, make no offer and ask no question about one. Fill the template's empty colour variables with a plain, readable palette, or with the colours the request gives, and tell the user in one line that no project visual identity was used.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
