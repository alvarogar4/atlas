# Workflow: Capture

Saves an idea to the inbox with minimal friction. Run **Brain** from SKILL.md first. If nothing to capture is clear from the conversation, ask "What would you like me to save?"

## Post ideas for a known project

They go to `{PROJECT_PATH}/marketing/ideas/` as one dated file, not to the inbox. If the `atlas-marketing:editorial` skill is available, load it and follow its ideas entity. If not, save `{YYYY-MM-DD}-{topic}.md` there in this format, the one that skill reads, and say once that `atlas-marketing` adds the full idea workflow:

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

IDs are `{YYYY-MM-DD}#{n}`. Flags: green publishable · yellow needs someone's OK or anonymizing · red blocked until a condition clears.

| # | Idea | Theme | Evidence | Flag | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | {one-line pitch} | {theme} | {source path or link} | {flag and why} | Open |
```

One row per idea, numbered from 1 in each file; if the file exists, add rows and number on from its last row. An idea's ID is the file's date plus its row number (`2026-11-29#2`): never renumber or reuse a row, and cite the file's path next to the ID, since two files from one day each have a `#1`. Every new idea starts `Open`: calendar planning finds ideas by that cell.

## Everything else

1. Name the file `{BRAIN_PATH}/inbox/{timestamp}-{topic}.md`: the timestamp from `date '+%Y-%m-%d-%H-%M'`, the topic a short kebab-case slug of at most 5 words.
2. Write it:

```markdown
---
created: { YYYY-MM-DD }
modified: { YYYY-MM-DD }
tags: [idea]
project: { project-name if clearly related }
related:
  - "[[{vault-root path to a related file, if any}]]"
---

# {Title from idea}

{Full idea text}
```

3. Confirm:

```
Captured to: {path relative to the brain root}
Tags: #tag1 #tag2
```
