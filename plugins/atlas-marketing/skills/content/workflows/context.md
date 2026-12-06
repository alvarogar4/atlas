# Workflow: Context
**Purpose**: Conversational intake step where user and agent align on angle, constraints, tone, narrative structure, and framing decisions before any research or planning begins. This is step 0, the foundation that all downstream workflows reference.

## Checkpoint enforcement

**Stop and wait at every checkpoint.** This workflow is conversational, not a form to fill out.

## Setup

Run **Setup** from SKILL.md (Brain, Project, then the project's foundations).

## Process

1. **Determine topic**: Follow the Topic determination pattern from SKILL.md.

2. **Check for existing content folder** (follow Content folder discovery from SKILL.md):

```bash
TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d -name "*${TOPIC_SLUG}*" 2>/dev/null | sort
```

**If existing folder(s) found:**

```
Found existing campaign folder(s) for this topic:
{list each folder with date}

Options:
1. Use existing folder: {folder path}
2. Create new folder for this topic

Your choice?
```

**Checkpoint: stop and wait.**

3. **Create content folder** (only if no existing folder chosen). The new folder is always a new one, never a folder that exists: when today's `{date}_{topic}` name is taken (option 2 on a topic that already has a folder from today), the name gets `-2`, `-3` and so on. The topic folder is made with a plain `mkdir`, not `mkdir -p`, so a name that is taken fails instead of reusing that folder:

```bash
DATE=$(date +%Y-%m-%d)
TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
CONTENT_FOLDER="{CONTENT_DIR}/${DATE}_${TOPIC_SLUG}"; n=2
while [ -e "$CONTENT_FOLDER" ]; do CONTENT_FOLDER="{CONTENT_DIR}/${DATE}_${TOPIC_SLUG}-$n"; n=$((n + 1)); done
mkdir -p "{CONTENT_DIR}" && mkdir "$CONTENT_FOLDER" && mkdir "$CONTENT_FOLDER/resources" && printf '%s\n' "$CONTENT_FOLDER"
```

The printed path is `{CONTENT_FOLDER}` from here on. If a `mkdir` fails, stop and show the error: nothing is saved into a folder that already existed.

4. **Load project context for grounding:**

```bash
cat "${PROJECT_PATH}/context.md" 2>/dev/null
cat "${PROJECT_PATH}/marketing/brand-voice.md" 2>/dev/null
```

This gives you the project's identity, rules, and voice. Use it to ground the conversation: don't repeat what's already defined there.

Then find this piece's calendar entry (`../editorial/entities/calendar.md`). A piece started early carries today's date, not the entry's, so read the calendar that covers the current week and every later one in `marketing/calendars/`, and match the entry by topic or title. One match: read its angle and data verdict. Several, or none: show what you found and ask the user which entry it is, or whether the piece has none. **Stop and wait.**

5. **Start the conversation.** When the calendar entry has an angle, show it with its data verdict and build from it. First, ask for a bulk dump of the context. Then, if necessary, ask the user ONE question at a time to build the context. Don't present a form or checklist. Have a natural back-and-forth to uncover:

- **Core angle**: The opinion this piece shares or the question it answers. Data alone is not an angle: when the user brings only a number or a result, ask what opinion or question it serves.
- **Constraints**: What must not be said? What must be said exactly?
- **Tone and register**: How should this piece feel? (beyond brand voice defaults)
- **Narrative structure**: Story arc, logical progression, comparison, etc.
- **Framing decisions**: Specific terminology choices, positioning, emphasis
- **Source material**: Any existing docs, conversations, or references to draw from
- **Target outcome**: What should the reader think/feel/do after reading?

Not every piece needs all of these. Let the conversation flow naturally. The user may provide several of these upfront, or may need prompting.

**Checkpoint: stop and wait after each exchange.** This is a dialogue, not a monologue.

6. **When the user signals alignment** (or you've covered enough ground), synthesize the context into a summary and present it:

```
Here's what I've captured for this piece:

## Angle
{core thesis}

## Constraints
{what must/must not be included}

## Tone
{specific tone notes beyond brand voice}

## Narrative Structure
{how the piece should flow}

## Framing Decisions
{terminology, positioning, emphasis choices}

## Source Material
{references to use}

## Target Outcome
{what the reader should take away}

Does this capture everything? Anything to add or change?
```

**Checkpoint: stop and wait.**

7. If user has adjustments, iterate. Remove sections that don't apply: the context file should only contain what's relevant to this specific piece.

8. **Only after the user confirms the summary of step 6**, given after they saw it, save `${CONTENT_FOLDER}/0_context.md` with `status: approved`. Until then, **Stop and wait.**

9. **Populate `related` in frontmatter** (see `reference/layout.md`): Add vault-root paths to the calendar entry for this topic (if one exists) and any referenced theme/audience files.

### Output

```
Context saved: ${CONTENT_FOLDER}/0_context.md

Ready to start researching this topic?
```

**Stop and wait.**

## Output format

```yaml
---
topic: "{topic}"
project: {project}
status: approved
created: {ISO timestamp}
approved: {ISO timestamp}
---

# Content Context: {Title}

## Angle
{core thesis}

## Constraints

> [!warning] Hard Constraints
> {rules and boundaries that cannot be violated}

## Tone
{tone notes}

## Narrative Structure
{flow and arc}

## Framing Decisions
{terminology and positioning}

## Source Material
{references}

## Target Outcome
{reader takeaway}
```

Only include sections that are relevant. Don't pad with empty sections.
