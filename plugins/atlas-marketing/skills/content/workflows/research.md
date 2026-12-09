# Research

Researches the topic once for every channel, inside the angle and constraints of `0_context.md`, after checking what the project already published on it.

### 1. Check the context

Find the topic's folder (SKILL.md → Content folder discovery; several match → ask which one). With no folder or no `0_context.md`: "Context hasn't been defined yet for this topic. Let's start there to align on angle, constraints, and framing." Then run `workflows/context.md`.

Read `0_context.md`. Research serves its angle: pursue only sources that serve it, skip directions its constraints rule out, and weigh findings by its framing decisions.

### 2. Read the plan around the piece

- This topic's calendar entry, found as `workflows/context.md` step 3 finds it (the calendar of the current week and every later one), and that calendar's phase objective, success criteria and the entry's objective.
- The themes in `marketing/themes/` that match the topic: keywords, target frequency, subtopics.
- The files in the entry's References column, read from `{PROJECT_PATH}/` (`competitors/acme.md`, `marketing/audiences/technical-tim.md`). An older calendar writes a persona as `audiences/{name}.md`: that is `{PROJECT_PATH}/marketing/audiences/{name}.md`. Competitor data goes to the researcher for differentiation, and audience data sets the reader and the angle.

### 3. Find similar past content

List the other content folders that mention the topic, its theme or its tags. Give one `-e` per search term: each topic keyword, the name and keywords of the theme from step 2, and the tags this piece carries beyond the generic `marketing` and `content`. Drop the `-e` of any term you don't have: an empty `-e ""` matches every file. The command leaves out this piece's own folder and every `resources/` folder:

```bash
find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | while IFS= read -r d; do
  [ "$d" = "{CONTENT_FOLDER}" ] && continue
  grep -rqiF --include='*.md' --exclude-dir=resources -e "{keyword}" -e "{theme}" -e "{tag}" "$d" && printf '%s\n' "$d"
done
```

For the 3 to 5 closest, read `2_plan.md`, each channel's draft (`3_draft-*.md`, or the path its `2_plan.md` records under `drafts:`) and the results (`5_results.md` or `5_results-*.md`). Note per piece its title, date, overlap (high, medium, low) and what worked (hook, structure, CTA, results). With more than about 10 candidate folders, hand the reading to one general-purpose subagent for that same list. Its prompt gives the absolute paths, says "do not create files", names the project root (or "none") and the only folders it may read, says that a link leading out of those folders is not opened, and names the project's external knowledge source to query as well, when the project declares one.

### 4. Overlap checkpoint

When step 3 found related pieces:

```
Found {n} related pieces:
- {piece 1 title} ({type})
- {piece 2 title} ({type})

Options:
1. Proceed with differentiated angle
2. Pivot to different topic
3. Cancel

Your choice?
```

**Stop and wait.**

### 5. Research

Only when the user chose to proceed in step 4, or right away when step 3 found nothing related:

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
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Objectives: authoritative sources; an angle that differs from the existing content; supporting data, examples and quotes; expert voices worth citing; what works across several channels.

Return the Research block defined in your instructions, every finding with its URL and dates, plus a recommended angle with its reason and the open questions for the user. Do NOT create or change any file."
```

If `atlas-core:researcher` is not available (not in your agents list, or the call fails), give the same prompt to a fresh subagent, asking in place of "the Research block defined in your instructions" for: the sources, each with its URL, its publication date (or "undated") and today's date as the retrieval date; the sources that conflict and the gaps in the evidence; a recommended angle with its reason; the key data and examples; and the open questions for the user.

### 6. Present

```
Research complete!

Sources found: {n}
Recommended angle: {angle}

Open questions:
- {question 1}
- {question 2}

Proceed with this angle? (y/n/adjust)
```

**Stop and wait.** Iterate on the user's questions or changes.

### 7. Save

Only after the user confirms the angle, having seen the findings, save `${CONTENT_FOLDER}/1_research.md`. In `related` (`reference/layout.md`), list its siblings in the folder, the calendar entry and the theme and audience files it references. Then reply:

```
Research saved: ${CONTENT_FOLDER}/1_research.md

Review the research file. Ready to plan the content structure?
```

**Stop and wait.**
