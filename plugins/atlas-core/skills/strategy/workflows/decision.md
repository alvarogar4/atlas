# Workflow: Decision
**Purpose**: Document a major business decision with context and rationale.

## Process

1. **Understand the decision**:
   - What decision needs to be made?
   - What options are being considered?
   - What's the deadline?
   - Who needs to be involved?

2. **Load project context**:

If the task has a project:

- Read `{PROJECT_PATH}/context.md` -- understand what the project is
- Read `{PROJECT_PATH}/strategy/strategy.md` -- understand current strategy
- Read all files in `{PROJECT_PATH}/competitors/` -- understand competitive landscape

3. **Check for relevant analysis**:

Look for existing `*-analysis.md` files in the paths defined by `../second-brain/reference/folder-structure.md`:

- If project-scoped: check project strategy path first, then brain-level resources if something relevant exists
- If area-scoped or general: check brain-level resources

If no analysis exists, offer to create one first.

4. **Document the decision**, in the conversation only: write nothing to disk before step 7.

Use the appropriate template from `templates/decision.md`:

- For significant decisions: use the Full Decision Log template
- For smaller decisions: use the Quick Decision template

Add the supplementary tools from `templates/decision-tools.md` when their case applies:

- Pre-Mortem Analysis (before finalizing a major or high-risk decision)
- Second-Order Thinking (for high-impact decisions and decisions with cascading effects)
- Reversibility Assessment (when unsure about commitment level)
- Decision Review (for quarterly reviews of past decisions)

5. **Independent critique** (named step). Always for a Full Decision Log. For a Quick Decision, only when the user asks. Start the `critic` agent with the material and the criteria. Do not send your recommendation, and do not say which option you lean to:

```
subagent_type: atlas-core:critic
prompt: "Decision to critique: {the decision in one sentence}
Options on the table: {each option with the facts gathered so far, in no order of preference}
Criteria and constraints: {what a good outcome is, the deadline, the budget, how reversible it is, the user's stated priorities}
Draft so far, without its Decision section:
{the log as drafted in step 4, pasted in full here (never a file path), with the Decision section, the scores and totals of the Decision Matrix, and any sentence that states your preference left out}
Material to read (absolute paths): {context.md; strategy/strategy.md; related analysis files; or 'none'}
Project root: {PROJECT_PATH, or 'none'}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Critique block defined in your instructions. Do not create or change any file."
```

The draft is pasted because nothing is saved before step 7: the critic cannot read a file that does not exist yet. Wait for it. If the `atlas-core:critic` agent type is not available, start a fresh generic subagent instead: its prompt is the body of `agents/critic.md` followed by the filled prompt above.

6. **Reconcile.** Paste the critic's block into the decision log under "Independent Critique". Where it disagrees with your recommendation, show the user both and let them choose. Never drop an objection without saying so. An objection never changes a constraint the user set (a deadline, a budget, who decides): put it to the user as a question and keep their constraint until they change it.

7. **Save**:

Resolve the scope with **Storage** in SKILL.md. The paths are in `../second-brain/reference/folder-structure.md`.

```bash
mkdir -p {resolved_directory}
```

8. **Output summary**:

```
Decision documented: {path}

Decision: {chosen option}
Key trade-off: {main trade-off}
Critique: {the critic's verdict in one line}

Implementation steps identified: {count}
Review date set: {date}
```
