# Workflow: Decision

Records a business decision with its context, options, an independent critique and the rationale, so it can be reviewed later against what happened.

### 1. Understand the decision

The decision, the options on the table, the deadline and who needs to be involved.

### 2. Load the project context

When the task has a project, read `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md` and every file in `{PROJECT_PATH}/competitors/`.

### 3. Check for an analysis

Look for `*-analysis.md` files in the paths of `../second-brain/reference/folder-structure.md`: for a project, its strategy folder first, then the brain-level resources; for an area or a general question, the brain-level resources. If none exists, offer to create one first.

### 4. Draft the log

Draft in the conversation only: nothing is written to disk before step 7. Use `templates/decision.md`: the Full Decision Log for a significant decision, the Quick Decision for a smaller one. Add the template's tools where they apply: the Pre-Mortem before finalizing a major or high-risk decision, Second-Order Thinking for a decision with cascading effects, the Reversibility Assessment when the commitment level is unclear.

### 5. Independent critique

Always for a Full Decision Log; for a Quick Decision, only when the user asks. Start the `critic` agent with the material and the criteria, never your recommendation or the option you lean to:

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

The draft is pasted because nothing is saved yet. Wait for the critic. Without the `atlas-core:critic` agent type, start a generic subagent whose prompt is the body of `agents/critic.md` followed by the filled prompt.

### 6. Reconcile

Paste the critic's block into the log under "Independent Critique". Where it disagrees with your recommendation, show the user both and let them choose. Never drop an objection without saying so. An objection never changes a constraint the user set (a deadline, a budget, who decides): put it to the user as a question and keep their constraint until they change it.

### 7. Save

Pick the scope with **Storage** in SKILL.md; the folder and the file name come from `../second-brain/reference/folder-structure.md`. Write the log there, creating the folder if needed.

### 8. Report

```
Decision documented: {path}

Decision: {chosen option}
Key trade-off: {main trade-off}
Critique: {the critic's verdict in one line}

Implementation steps identified: {count}
Review date set: {date}
```
