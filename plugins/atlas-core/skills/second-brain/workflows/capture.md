# Workflow: Capture

**Purpose**: Quick capture an idea to inbox with minimal friction.

**Prerequisite**: The user provides or implies an idea to save. If nothing to capture is clear from the conversation, ask "What would you like me to save?"

## Setup

Execute **Basic** config from SKILL.md.

## Process

0. **Post ideas for a known project** go to `{PROJECT_PATH}/marketing/ideas/` as a dated file instead (see `entities/ideas.md`). Everything else continues below.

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
Captured: {BRAIN_PATH}/inbox/{filename}
```
