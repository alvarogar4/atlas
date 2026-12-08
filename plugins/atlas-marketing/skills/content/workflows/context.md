# Workflow: Context

Run **Setup** from SKILL.md first. **Stop and wait at every checkpoint.** This step is a conversation, not a form: you and the user agree on the angle, constraints, tone, narrative structure and framing before any research or planning, and every later step reads the result, `0_context.md`.

## Process

1. **Determine the topic** (Topic determination in SKILL.md).

2. **Look for an existing content folder** (Content folder discovery in SKILL.md). If it finds any:

```
Found existing campaign folder(s) for this topic:
{list each folder with date}

Options:
1. Use existing folder: {folder path}
2. Create new folder for this topic

Your choice?
```

**Checkpoint: stop and wait.**

3. **Create the content folder**, only when no existing folder was chosen. It is always a new folder: when today's `{date}_{topic}` name is taken (option 2 on a topic that already has a folder from today), the name gets `-2`, `-3` and so on, and the plain `mkdir` (not `mkdir -p`) fails on a taken name instead of reusing that folder:

```bash
DATE=$(date +%Y-%m-%d)
TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
CONTENT_FOLDER="{CONTENT_DIR}/${DATE}_${TOPIC_SLUG}"; n=2
while [ -e "$CONTENT_FOLDER" ]; do CONTENT_FOLDER="{CONTENT_DIR}/${DATE}_${TOPIC_SLUG}-$n"; n=$((n + 1)); done
mkdir -p "{CONTENT_DIR}" && mkdir "$CONTENT_FOLDER" && mkdir "$CONTENT_FOLDER/resources" && printf '%s\n' "$CONTENT_FOLDER"
```

The printed path is `{CONTENT_FOLDER}` from here on. If a `mkdir` fails, stop and show the error: nothing is saved into a folder that already existed.

4. **Load the project's context**: `{PROJECT_PATH}/context.md` and `{PROJECT_PATH}/marketing/brand-voice.md`, when they exist. Ground the conversation in the identity, rules and voice they give, and do not repeat what they define.

Then find this piece's calendar entry (`../editorial/entities/calendar.md`). A piece started early carries today's date, not the entry's, so read the calendar that covers the current week and every later one in `marketing/calendars/`, and match the entry by topic or title. One match: read its angle and data verdict. Several, or none: show what you found and ask the user which entry it is, or whether the piece has none. **Stop and wait.**

5. **Start the conversation.** When the calendar entry has an angle, show it with its data verdict and build from it. First ask for a bulk dump of the context. Then, if necessary, ask one question at a time, never a form or a checklist, to uncover:

- **Core angle**: the opinion this piece shares or the question it answers. Data alone is not an angle: when the user brings only a number or a result, ask what opinion or question it serves.
- **Constraints**: what must not be said, and what must be said exactly.
- **Tone and register**, beyond the brand voice defaults.
- **Narrative structure**: story arc, logical progression, comparison.
- **Framing decisions**: terminology, positioning, emphasis.
- **Source material**: existing docs, conversations or references.
- **Target outcome**: what the reader should think, feel or do afterwards.

Not every piece needs all of these, and the user may give several upfront. **Checkpoint: stop and wait after each exchange.**

6. **When the user signals alignment** (or you have covered enough ground), present a summary of the context:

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

7. If the user has adjustments, iterate. Remove the sections that do not apply to this piece.

8. **Only after the user confirms the summary of step 6**, given after they saw it, save `{CONTENT_FOLDER}/0_context.md` with `status: approved`. Until then, **Stop and wait.**

9. **Populate `related` in frontmatter** (see `reference/layout.md`): the calendar entry for this topic, if one exists, and any referenced theme or audience files.

### Output

```
Context saved: {CONTENT_FOLDER}/0_context.md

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

Include only the sections that are relevant: no empty ones.
