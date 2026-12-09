# Decision Log Templates

Resolve the scope with **Storage** in SKILL.md. The paths are in `../second-brain/reference/folder-structure.md`.

## Full Decision Log Template

For major decisions requiring thorough analysis:

```yaml
---
captured: {timestamp}
updated: {timestamp}
type: decision-log
topic: {topic}
status: {pending|decided|implemented|reviewed}
decided_date: {date if decided}
decision_maker: {who made the call}
stakeholders: [{who was involved}]
reversibility: {easily|with effort|irreversible}
impact: {high|medium|low}
---

# Decision: {Clear Decision Title}

## Status
**Current**: {Pending/Decided/Implemented/Reviewed}
**Last updated**: {date}

## Context

### Background
{What situation or opportunity prompted this decision?}

### Constraints
- **Time**: {deadline or urgency}
- **Budget**: {financial constraints}
- **Resources**: {people, tools, dependencies}
- **Technical**: {technical limitations}

### Success Criteria
{How will we know this decision was correct?}

## Options Considered

### Option A: {Name}

**Description**: {What this option involves}

**Pros**:
- {Benefit 1}
- {Benefit 2}
- {Benefit 3}

**Cons**:
- {Drawback 1}
- {Drawback 2}

**Effort/Cost**: {Estimate}
**Risk Level**: {High/Medium/Low}
**Reversibility**: {Easy/Moderate/Difficult}

### Option B: {Name}

{The same fields as Option A, for each further option}

### Option C: Do Nothing

**Description**: Maintain status quo

**Pros**:
- No immediate effort required
- No risk of change

**Cons**:
- {What problem continues}
- {What opportunity is missed}

## Decision Matrix (Optional)

| Criteria | Weight | Option A | Option B | Option C |
|----------|--------|----------|----------|----------|
| {Criteria 1} | {1-5} | {1-5} | {1-5} | {1-5} |
| {Criteria 2} | {1-5} | {1-5} | {1-5} | {1-5} |
| {Criteria 3} | {1-5} | {1-5} | {1-5} | {1-5} |
| **Weighted Total** | | {sum} | {sum} | {sum} |

## Independent Critique

{The critic's block, as returned. If the critique was skipped, one line on why.}

**Where it disagreed with the recommendation, and what was decided:** {…}

## Decision

**Chosen Option**: {Option name}

**Rationale**:
{Clear explanation of why this option was selected}

**Key Factors**:
1. {Most important reason}
2. {Second reason}
3. {Third reason}

**Trade-offs Accepted**:
{What we're giving up or accepting by choosing this option}

## Implementation Plan

### Immediate Actions
- [ ] {Action 1} - {owner} - {date}
- [ ] {Action 2} - {owner} - {date}

### Follow-up Actions
- [ ] {Action 3} - {owner} - {date}
- [ ] {Action 4} - {owner} - {date}

### Communication
- {Who needs to be informed}
- {How and when}

## Review

**Review Date**: {When to assess this decision}

**Review Criteria**:
- {Metric or observation to check}
- {Another criterion}

### Post-Implementation Notes
{Add notes after implementation}

**Outcome**: {What actually happened}
**Lessons Learned**: {What we'd do differently}

## Related Documents
- [{Related decision}](path/to/decision.md)
- [{Supporting analysis}](path/to/analysis.md)
```

## Quick Decision Template

For smaller decisions that don't need full analysis:

```yaml
---
captured: {timestamp}
type: decision
topic: {topic}
status: decided
---

# Decision: {Topic}

**Context**: {Brief situation}

**Options**:
1. {Option A}
2. {Option B}

**Decision**: {What we decided}

**Rationale**: {Why}

**Next step**: {Immediate action}
```

## Decision Quality Checklist

Before finalizing a decision, verify:

- **Analysis**: the problem is clearly defined, at least 2-3 options are considered, "do nothing" is evaluated, each option has its pros and cons, and the key assumptions are identified.
- **Decision**: the rationale is documented, the trade-offs are explicit, and the decision maker and the stakeholders are named.
- **Implementation**: next steps are defined, owners are assigned, a timeline is set and a review date is scheduled.

## Common Decision Types

| Type            | Key Criteria                                                       |
| --------------- | ------------------------------------------------------------------ |
| **Hiring**      | Skills, culture fit, growth potential, team dynamics               |
| **Technology**  | Scalability, maintainability, team expertise, cost, vendor risk    |
| **Pricing**     | Value delivered, competitive position, costs, customer willingness |
| **Partnership** | Strategic fit, capability complement, cultural alignment, terms    |
| **Investment**  | ROI, strategic value, opportunity cost, risk/reward                |
