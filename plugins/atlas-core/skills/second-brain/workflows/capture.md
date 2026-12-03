# Workflow: capture

**Purpose**: Quick capture an idea to inbox with minimal friction.

**Prerequisite**: The user provides or implies an idea to save. If nothing to capture is clear from the conversation, ask "What would you like me to save?"

## Setup

Run **Brain** from SKILL.md.

## Process

0. **Post ideas for a known project** go to `{PROJECT_PATH}/marketing/ideas/` as one dated file, not to the inbox. If the `atlas-marketing:editorial` skill is available, load it and follow its ideas entity. If it is not, save `{YYYY-MM-DD}-{topic}.md` there in the format below, which is the one that skill reads, and say once that `atlas-marketing` adds the full idea workflow. Everything else continues below.

   ```markdown
   ---
   project: {project_name}
   type: content-ideas
   created: {YYYY-MM-DD}
   updated: {YYYY-MM-DD}
   source: {conversation | research pass | call | inbox}
   related:
     - "{note, call or research the ideas came from}"
   ---

   # Ideas: {topic}

   ## Context

   {What was being discussed, why these ideas came up, which sources were checked.}

   ## Ideas

   IDs are `{YYYY-MM-DD}#{n}`. Flags: green publishable · yellow needs someone's OK or anonymising · red blocked until a condition clears.

   | # | Idea | Theme | Evidence | Flag | Status |
   | --- | --- | --- | --- | --- | --- |
   | 1 | {one-line pitch} | {theme} | {source path or link} | {flag and why} | Open |
   ```

   One row per idea, numbered from 1 in each file. If that file already exists, add the new rows to it and number on from its last row. An idea's ID is the file's date plus its row number (`2026-11-29#2`), so never renumber or reuse a row. The ID is unique only inside its file (two files from the same day each have a `#1`), so wherever an idea is cited, give the file's path next to its ID. Every new idea starts as `Open`: calendar planning finds ideas by that cell.

1. Get timestamp: `date '+%Y-%m-%d-%H-%M'`

2. Generate a short kebab-case topic from the idea (max 5 words)

3. Create file at `{BRAIN_PATH}/inbox/{timestamp}-{topic}.md`:

```markdown
---
created: { YYYY-MM-DD }
modified: { YYYY-MM-DD }
tags: [idea]
project: { project-name if clearly related }
related:
  - { vault-root paths to related files, if any }
---

# {Title from idea}

{Full idea text}
```

4. Confirm:

```
Captured to: {path relative to the brain root}
Tags: #tag1 #tag2
```
