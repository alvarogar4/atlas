# Workflow: Research

Run **Setup** from SKILL.md first. **Stop and wait at every checkpoint.** Research is iterative, not a pipeline, and one research file serves every channel.

## Process

1. **Determine the topic** (Topic determination in SKILL.md).

2. **Check that context exists**: `{CONTENT_FOLDER}/0_context.md`. If it is missing → "Context hasn't been defined yet for this topic. Let's start there to align on angle, constraints, and framing." Then run `workflows/context.md`. If it is there, read it: it is the source of truth for this piece (step 7).

3. **Read the calendars**: `{PROJECT_PATH}/marketing/calendars/*.md`. From the active one take the phase objective, the success criteria and the per-post objectives relevant to this topic.

4. **Read the themes**: `{PROJECT_PATH}/marketing/themes/*.md`. Match the topic against them for keywords, target frequency and subtopics.

5. **Load the calendar references for this topic.** Find the calendar entry that matches the topic. If the entry has a `References` column:

- Read each referenced file from `{PROJECT_PATH}/` (e.g., `competitors/acme.md`, `marketing/audiences/technical-tim.md`). Older calendars write a persona as `audiences/{name}.md`: that file is `{PROJECT_PATH}/marketing/audiences/{name}.md`
- Pass competitor data to the researcher (step 10) for differentiation context
- Pass audience data to inform the research angle and the reader's perspective

6. **Find the content folder** (Content folder discovery in SKILL.md; when several folders match, ask which one). It should exist from the context step. If not found → "I don't see a content folder for this topic. Let's start with context to define the angle and constraints."

7. **Scope the research with `0_context.md`**: pursue only sources that serve its angle, skip directions that conflict with its constraints, and weight findings by relevance to its framing decisions.

8. **Find similar past content yourself.** List the other content folders that mention the topic, its theme or its tags. Give one `-e` per search term: each topic keyword, the name and keywords of the theme from step 4, and the tags this piece carries beyond the generic `marketing` and `content`. Drop the `-e` of any term you do not have: an empty `-e ""` matches every file. The command leaves out this piece's own folder and every `resources/` folder:

```bash
find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | while IFS= read -r d; do
  [ "$d" = "{CONTENT_FOLDER}" ] && continue
  grep -rqiF --include='*.md' --exclude-dir=resources -e "{keyword}" -e "{theme}" -e "{tag}" "$d" && printf '%s\n' "$d"
done
```

For the 3 to 5 closest, read `2_plan.md`, the draft of each channel (`3_draft-*.md`, or the path its `2_plan.md` records under `drafts:`) and the results (`5_results.md` or `5_results-*.md`). Note per piece: title, date, overlap (high, medium, low), and what worked (hook, structure, CTA, results). With more than about 10 candidate folders, hand the reading to one general-purpose subagent: give it the absolute paths and "do not create files", and ask for that same list. Its prompt also names, as absolute paths, the project root (or "none") and the only folders it may read, says that a link leading out of those folders is not opened, and names the project's external knowledge source to query as well, when the project declares one.

9. **Checkpoint: stop and wait.** If overlapping content found:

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

10. **Research only when the user chose to proceed in step 9**, or right away when step 9 found no related pieces. Research the topic with the `researcher` agent:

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
Existing related content, to avoid overlap (absolute paths): {from step 8}
What worked in past pieces: {your notes from step 8}
Project root: {PROJECT_PATH}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Objectives: authoritative sources; an angle that differs from the existing content; supporting data, examples and quotes; expert voices worth citing; what works across several channels.

Return the Research block defined in your instructions, every finding with its URL and dates, plus a recommended angle with its reason and the open questions for the user. Do NOT create or change any file."
```

If the agent `atlas-core:researcher` is not available (it is not in your agents list, or the call fails), give this prompt to a fresh subagent, with this return format in place of "the Research block defined in your instructions": the sources, each with its URL, its publication date (or "undated") and today's date as the retrieval date; the sources that conflict and the gaps in the evidence; a recommended angle with its reason; the key data and examples; and the open questions for the user.

11. **Checkpoint: stop and wait.** Present the research findings:

```
Research complete!

Sources found: {n}
Recommended angle: {angle}

Open questions:
- {question 1}
- {question 2}

Proceed with this angle? (y/n/adjust)
```

12. If the user has questions or adjustments, iterate.

13. **Only after the user confirms the angle of step 11**, given after they saw the findings, save `{CONTENT_FOLDER}/1_research.md`. Until then, **Stop and wait.**

14. **Populate `related` in frontmatter** (see `reference/layout.md`): the siblings in the content folder, the calendar entry and any referenced theme or audience files.

### Output

```
Research saved: {CONTENT_FOLDER}/1_research.md

Review the research file. Ready to plan the content structure?
```

**Stop and wait.**
