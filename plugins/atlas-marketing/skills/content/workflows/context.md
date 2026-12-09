# Context

Step 0 of a piece: agree with the user on its angle, constraints, tone, structure and framing before any research. Every later step reads `0_context.md` and checks against it. This step is a conversation, not a form.

### 1. Find the folder

Look for the topic's folder (SKILL.md → Content folder discovery). When there is one or more, list each with its date and ask whether to use one of them or create a new folder for this topic. **Stop and wait.**

### 2. Create the folder

Only when no existing folder was chosen. The new folder is always new: when today's `{date}_{topic}` is taken, the name gets `-2`, `-3` and so on, and the topic folder is made with a plain `mkdir`, so a taken name fails instead of being reused:

```bash
DATE=$(date +%Y-%m-%d)
TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
CONTENT_FOLDER="{CONTENT_DIR}/${DATE}_${TOPIC_SLUG}"; n=2
while [ -e "$CONTENT_FOLDER" ]; do CONTENT_FOLDER="{CONTENT_DIR}/${DATE}_${TOPIC_SLUG}-$n"; n=$((n + 1)); done
mkdir -p "{CONTENT_DIR}" && mkdir "$CONTENT_FOLDER" && mkdir "$CONTENT_FOLDER/resources" && printf '%s\n' "$CONTENT_FOLDER"
```

The printed path is `{CONTENT_FOLDER}` from here on. If a `mkdir` fails, stop and show the error: nothing is saved into a folder that already existed.

### 3. Ground it

Read the project's `context.md` and `marketing/brand-voice.md`, and don't ask the user for what they already define.

Then find this piece's calendar entry (`../editorial/entities/calendar.md`). A piece started early carries today's date, not the entry's, so read the calendar that covers the current week and every later one, and match the entry by topic or title. One match: read its angle and data verdict. Several, or none: show what you found and ask which entry it is, or whether the piece has none. **Stop and wait.**

### 4. Talk it through

When the calendar entry has an angle, show it with its data verdict and build from it. Ask first for a bulk dump of the context, then, where needed, one question at a time, as a back-and-forth rather than a checklist, to uncover:

- **Core angle**: the opinion the piece shares or the question it answers. Data alone is not an angle: when the user brings only a number or a result, ask what opinion or question it serves.
- **Constraints**: what must not be said, and what must be said exactly.
- **Tone and register**, beyond the brand voice defaults.
- **Narrative structure**: story arc, logical progression, comparison.
- **Framing decisions**: terminology, positioning, emphasis.
- **Source material**: docs, conversations or references to draw from.
- **Target outcome**: what the reader should think, feel or do afterwards.

Not every piece needs all of them. **Stop and wait** after each exchange.

### 5. Summarize

When the user signals alignment, or you have covered enough, present the summary, leaving out the sections that don't apply to this piece:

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

**Stop and wait.** Iterate on the user's changes.

### 6. Save

Only after the user confirms the summary they saw, save `${CONTENT_FOLDER}/0_context.md` with `status: approved`, in the format below. In `related` (`reference/layout.md`), list the calendar entry, if there is one, and the theme and audience files it references. Then reply:

```
Context saved: ${CONTENT_FOLDER}/0_context.md

Ready to start researching this topic?
```

**Stop and wait.**

## Output format

Only the sections that apply, never empty ones:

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
