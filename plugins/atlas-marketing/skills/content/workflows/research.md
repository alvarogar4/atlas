# Workflow: Research

Run **Setup** from SKILL.md first, and stop and wait at every checkpoint. Research is iterative, not a pipeline, and one research file serves every channel.

## Process

1. **Determine the topic** (Topic determination in SKILL.md).

2. **Check that context exists**: `{CONTENT_FOLDER}/0_context.md`. If it is missing, say so and run `workflows/context.md` first, to align on angle, constraints and framing. If it is there, read it: it is the source of truth for this piece (step 7).

3. **Read the calendars**: `{PROJECT_PATH}/marketing/calendars/*.md`. From the active one take the phase objective, the success criteria and the per-post objectives relevant to this topic.

4. **Read the themes**: `{PROJECT_PATH}/marketing/themes/*.md`. Match the topic against them for keywords, target frequency and subtopics.

5. **Load the calendar references for this topic.** Find the calendar entry that matches the topic. If it has a `References` column, read each referenced file from `{PROJECT_PATH}/` (e.g., `competitors/acme.md`, `marketing/audiences/technical-tim.md`). Older calendars write a persona as `audiences/{name}.md`: that file is `{PROJECT_PATH}/marketing/audiences/{name}.md`. Pass competitor data to the researcher (step 10) for differentiation context, and use audience data for the research angle and the reader's perspective.

6. **Find the content folder** (Content folder discovery in SKILL.md; when several folders match, ask which one). It should exist from the context step: if none is found, say so and start with context.

7. **Scope the research with `0_context.md`**: pursue only sources that serve its angle, skip directions that conflict with its constraints, and weight findings by relevance to its framing decisions.

8. **Find similar past content yourself.** List the other content folders in `{CONTENT_DIR}`, and only there, whose `.md` files contain one of these terms as literal text, in any case (leave out a term you do not have): a topic keyword, the name or a keyword of the theme from step 4, or a tag this piece carries beyond the generic `marketing` and `content`. Leave out this piece's own folder and every `resources/` folder.

For the 3 to 5 closest, read `2_plan.md`, the draft of each channel (`3_draft-*.md`, or the path its `2_plan.md` records under `drafts:`) and the results (`5_results.md` or `5_results-*.md`). Note per piece: title, date, overlap (high, medium, low), and what worked (hook, structure, CTA, results). With more than about 10 candidate folders, hand the reading to one general-purpose subagent: give it the absolute paths and "do not create files", and ask for that same list. Its prompt also names, as absolute paths, the project root (or "none") and the only folders it may read, says that a link leading out of those folders is not opened, and names the project's external knowledge source to query as well, when the project declares one.

9. **Checkpoint: stop and wait.** If step 8 found overlapping content, list the related pieces (title and type) and ask the user to choose: proceed with a differentiated angle, pivot to a different topic, or cancel.

10. **Research only when the user chose to proceed in step 9**, or right away when step 9 found no related pieces. Hand the web research to the `researcher` agent, which works in its own context and returns dated citations:

```
subagent_type: atlas-core:researcher
prompt: "Research question: content topic '{topic}', for a {channels, if known} piece of the project.

Constraints from 0_context.md: {the angle, the constraints and the framing decisions}
Phase objective: {from the calendar}. Themes: {from the themes}
Calendar references: {data from the referenced competitor and audience files, or 'none'}. For a competitor, check what it has published on this topic and find the angles that set this piece apart; for an audience, research with that reader in mind.
Existing related content, to avoid overlap (absolute paths): {from step 8}. What worked in it: {your notes from step 8}
Project root: {PROJECT_PATH}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Find authoritative sources, supporting data, examples, quotes and expert voices worth citing, an angle that differs from the existing content, and what works across several channels.

Return the Research block defined in your instructions, every finding with its URL and dates, plus a recommended angle with its reason and the open questions for the user. Create or change no file."
```

If the agent `atlas-core:researcher` is not available (it is not in your agents list, or the call fails), give this prompt to a fresh subagent, with this return format in place of "the Research block defined in your instructions": the sources, each with its URL, its publication date (or "undated") and today's date as the retrieval date; the sources that conflict and the gaps in the evidence; a recommended angle with its reason; the key data and examples; and the open questions for the user.

11. **Checkpoint: stop and wait.** Present the findings: the number of sources found, the recommended angle and the open questions. Ask: "Proceed with this angle? (y/n/adjust)" If the user has questions or adjustments, iterate.

12. **Save `{CONTENT_FOLDER}/1_research.md`** only after the user confirms the angle of step 11, given after they saw the findings. Until then, **Stop and wait.**

13. **Populate `related` in frontmatter** (see `reference/layout.md`): the siblings in the content folder, the calendar entry and any referenced theme or audience files.

Then say "Research saved: {CONTENT_FOLDER}/1_research.md", ask the user to review the file, and ask: "Ready to plan the content structure?" **Stop and wait.**
