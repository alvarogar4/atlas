# Decision Log Templates

## Full Decision Log Template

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
- {Benefit}

**Cons**:
- {Drawback}

**Effort/Cost**: {Estimate}
**Risk Level**: {High/Medium/Low}
**Reversibility**: {Easy/Moderate/Difficult}

### Option B: {Name}

{The same fields as Option A}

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
| {Criterion} | {1-5} | {1-5} | {1-5} | {1-5} |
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
- [ ] {Action} - {owner} - {date}

### Follow-up Actions
- [ ] {Action} - {owner} - {date}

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

## Pre-Mortem Analysis

```markdown
## Pre-Mortem: {Decision}

**Scenario**: It's 6 months from now. This decision has failed spectacularly.

### What Went Wrong?

1. {Failure mode}

### Warning Signs We Ignored

- {Signal or wrong assumption}

### Mitigations to Add Now

- {Safeguard, checkpoint or alternative to prepare}
```

## Second-Order Thinking

```markdown
## Second-Order Consequences: {Decision}

### First-Order Effects (Immediate)

- {Effect}

### Second-Order Effects (Reactions)

- {How others respond, unintended consequences}

### Third-Order Effects (Ripples)

- {Market response, organizational shift, new problems or opportunities}

### Net Assessment

- **Benefits outweigh costs?** {Yes/No/Uncertain}
- **Acceptable risks?** {Yes/No}
- **Proceed?** {Yes/No/Need more info}
```

## Reversibility Assessment

```markdown
## Reversibility: {Decision}

### Type Assessment

- [ ] **Type 1 (Irreversible)**: a one-way door. Take more time and data, involve more people, consider a pilot
- [ ] **Type 2 (Reversible)**: a two-way door. Move fast, learn by doing

### Reversal Cost

- **Time**: {how long}
- **Money**: {cost}
- **Reputation**: {impact}
- **Relationships**: {impact}

### Recommendation

{Based on reversibility, how much analysis is appropriate}
```

## Decision Review Template

```markdown
## Decision Review: {Quarter/Year}

### Decisions Reviewed

#### {Decision}

- **Made**: {date}
- **Expected outcome**: {what we thought}
- **Actual outcome**: {what happened}
- **Assessment**: {Good/Okay/Poor}
- **Learning**: {what to do differently}

### Pattern Analysis

- **Decisions that worked well**: {common factors}
- **Decisions that didn't work**: {common factors}
- **Blind spots identified**: {recurring issues}

### Process Improvements

1. {Change to the process, a new criterion, a person to involve earlier}
```
