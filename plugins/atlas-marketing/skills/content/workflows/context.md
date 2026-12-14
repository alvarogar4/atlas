# Context

Step 0 of a piece: agree with the user on its angle, constraints, tone, structure and framing before any research. It is a conversation, not a form.

### 1. Find the folder

Look for the topic's folder (SKILL.md → Content folder discovery). When there are any, list each with its date and ask whether to use one or create a new folder. **Stop and wait.**

### 2. Create the folder

Only when no existing folder was chosen. A plain `mkdir` makes a taken name fail instead of being reused, and a taken date gets `-2`, `-3`:

```bash
DATE=$(date +%Y-%m-%d)
TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
CONTENT_FOLDER="{CONTENT_DIR}/${DATE}_${TOPIC_SLUG}"; n=2
while [ -e "$CONTENT_FOLDER" ]; do CONTENT_FOLDER="{CONTENT_DIR}/${DATE}_${TOPIC_SLUG}-$n"; n=$((n + 1)); done
mkdir -p "{CONTENT_DIR}" && mkdir "$CONTENT_FOLDER" && mkdir "$CONTENT_FOLDER/resources" && printf '%s\n' "$CONTENT_FOLDER"
```

The printed path is `{CONTENT_FOLDER}`. If a `mkdir` fails, stop and show the error.

### 3. Ground it

Read the project's `context.md` and `marketing/brand-voice.md`, and don't ask for what they define.

Find this piece's calendar entry (`../editorial/entities/calendar.md`): read the calendar that covers the current week and every later one, and match by topic or title, since a piece started early carries today's date. One match: read its angle and data verdict. Several or none: show what you found and ask which entry it is, or whether the piece has none. **Stop and wait.**

### 4. Talk it through

Build from the calendar entry's angle when it has one. Ask first for a bulk dump of the context, then one question at a time, as a back-and-forth, for what is still missing:

- **Angle**: the opinion the piece shares or the question it answers. Data alone is not an angle: ask what opinion or question a number serves.
- **Constraints**: what must not be said, and what must be said exactly.
- **Tone**, beyond the brand voice.
- **Narrative structure**: story arc, logical progression, comparison.
- **Framing decisions**: terminology, positioning, emphasis.
- **Source material** to draw from.
- **Target outcome**: what the reader should think, feel or do afterwards.

**Stop and wait** after each exchange.

### 5. Summarize

When the user signals alignment or enough is covered, show the summary in the output format below, only the sections that apply, and ask: "Does this capture everything? Anything to add or change?" **Stop and wait.** Iterate on the user's changes.

### 6. Save

Only after the user confirms the summary they saw, save `${CONTENT_FOLDER}/0_context.md` with `status: approved`, filling `related` as `reference/layout.md` says. Reply with the path and "Ready to start researching this topic?" **Stop and wait.**

## Output format

Only the sections that apply:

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
