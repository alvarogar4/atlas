# Research

Researches the topic once for every channel, inside the angle and constraints of `0_context.md`, after checking what the project already published on it.

### 1. Check the context

Find the topic's folder (SKILL.md → Content folder discovery). With no folder or no `0_context.md`, say that the context comes first, to agree the angle, constraints and framing, and run `workflows/context.md`.

Read `0_context.md`: pursue only sources that serve its angle, skip what its constraints rule out, and weigh findings by its framing.

### 2. Read the plan around the piece

- This topic's calendar entry (found as `workflows/context.md` step 3 does), its objective, and that calendar's phase objective and success criteria.
- The themes in `marketing/themes/` that match the topic: keywords, frequency, subtopics.
- The files in the entry's References column, from `{PROJECT_PATH}/` (an older calendar writes a persona as `audiences/{name}.md`, meaning `marketing/audiences/{name}.md`). Competitor data serves differentiation; audience data sets the reader and the angle.

### 3. Find similar past content

List the other content folders that mention the topic, with one `-e` per term you have: each topic keyword, the theme's name and keywords, and this piece's tags beyond `marketing` and `content`. Never pass an empty `-e ""`: it matches every file.

```bash
find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | while IFS= read -r d; do
  [ "$d" = "{CONTENT_FOLDER}" ] && continue
  grep -rqiF --include='*.md' --exclude-dir=resources -e "{keyword}" -e "{theme}" -e "{tag}" "$d" && printf '%s\n' "$d"
done
```

For the 3 to 5 closest, read `2_plan.md`, each channel's draft and the results (`5_results.md` or `5_results-*.md`), and note per piece its title, date, overlap (high, medium, low) and what worked. With more than about 10 candidates, hand the reading to one general-purpose subagent: give it the absolute paths, tell it to create no file, name the project root and the only folders it may read, tell it not to follow links out of them, and name the project's external knowledge source when there is one.

### 4. Overlap checkpoint

When step 3 found related pieces, list them with their overlap and ask: proceed with a differentiated angle, pivot to another topic, or cancel. **Stop and wait.**

### 5. Research

When the user chose to proceed, or step 3 found nothing:

```
subagent_type: atlas-core:researcher
prompt: "Research question: content topic '{topic}'
Why: a {channels, if known} piece for the project

Content context (hard constraints, from 0_context.md):
{the angle, the constraints and the framing decisions}

From the project: phase objective {from the calendar}; themes {from the themes}
Calendar references: {data from the referenced competitor and audience files, or 'none'}
- If a competitor is referenced: check what it has published on this topic and find the angles that set this piece apart.
- If an audience is referenced: research with that reader in mind.
Existing related content, to avoid overlap (absolute paths): {from step 3}
What worked in past pieces: {your notes from step 3}
Project root: {PROJECT_PATH}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as it names it; or 'none'}

Objectives: authoritative sources; an angle that differs from the existing content; supporting data, examples and quotes; expert voices worth citing; what works across several channels.

Return the Research block defined in your instructions, every finding with its URL and dates, plus a recommended angle with its reason and the open questions for the user. Create or change no file."
```

If `atlas-core:researcher` is not available, give the same prompt to a fresh subagent, asking instead of "the Research block defined in your instructions" for: the sources, each with its URL, publication date (or "undated") and today's date as the retrieval date; conflicting sources and gaps; a recommended angle with its reason; the key data and examples; and the open questions.

### 6. Present

Show the number of sources, the recommended angle and the open questions, and ask whether to proceed with this angle. **Stop and wait.** Iterate on the user's questions or changes.

### 7. Save

Only after the user confirms the angle, having seen the findings, save `${CONTENT_FOLDER}/1_research.md`, filling `related` as `reference/layout.md` says. Reply with the path and ask whether to plan the content structure. **Stop and wait.**
