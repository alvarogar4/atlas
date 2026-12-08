# Decision tools

Tools that go with a decision log (`templates/decision.md`). Step 4 of `workflows/decision.md` says when each applies.

## Pre-Mortem Analysis

Before finalizing major decisions, imagine failure:

```markdown
## Pre-Mortem: {Decision}

**Scenario**: It's 6 months from now. This decision has failed spectacularly.

### What Went Wrong?

1. {Possible failure mode 1}
2. {Possible failure mode 2}
3. {Possible failure mode 3}

### Warning Signs We Ignored

- {Signal we should have noticed}
- {Assumption that was wrong}

### What Could We Have Done?

- {Prevention for failure 1}
- {Prevention for failure 2}

### Mitigations to Add Now

Based on this pre-mortem:

- {Safeguard to implement}
- {Checkpoint to add}
- {Alternative to prepare}
```

## Second-Order Thinking

For high-impact decisions, think beyond immediate effects:

```markdown
## Second-Order Consequences: {Decision}

### First-Order Effects (Immediate)

What happens directly as a result:

- {Effect 1}
- {Effect 2}

### Second-Order Effects (Reactions)

What happens because of the first-order effects:

- {Consequence of Effect 1}
- {How others will respond}
- {Unintended consequences}

### Third-Order Effects (Ripples)

Longer-term systemic impacts:

- {Market/competitive response}
- {Cultural/organizational shift}
- {New problems or opportunities created}

### Net Assessment

Considering all orders of effects:

- **Benefits outweigh costs?** {Yes/No/Uncertain}
- **Acceptable risks?** {Yes/No}
- **Proceed?** {Yes/No/Need more info}
```

## Reversibility Assessment

```markdown
## Reversibility: {Decision}

### Type Assessment

- [ ] **Type 1 (Irreversible)**: Like walking through a one-way door
- [ ] **Type 2 (Reversible)**: Like walking through a two-way door

### If Type 1 (Irreversible)

- Take more time
- Get more data
- Involve more stakeholders
- Consider pilots or phased approach

### If Type 2 (Reversible)

- Move faster
- Learn by doing
- Course correct as needed
- Don't over-analyze

### Reversal Cost

If we need to undo this decision:

- **Time**: {how long}
- **Money**: {cost}
- **Reputation**: {impact}
- **Relationships**: {impact}

### Recommendation

{Based on reversibility, how much analysis is appropriate}
```

## Decision Review Template

For quarterly reviews of past decisions:

```markdown
## Decision Review: {Quarter/Year}

### Decisions Reviewed

#### {Decision 1}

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

Based on this review:

1. {Improvement to decision process}
2. {New criterion to consider}
3. {Stakeholder to involve earlier}
```
