# Workflow: Client update
**Purpose**: draft or review any client-facing text: Slack, email, incident update, report, call brief or recap. A proposal goes to the `sales` skill (`../sales/workflows/proposal.md`), including one for a renewal or an expansion.

Run **Brain** from SKILL.md.

## Process

1. **Load the humanizer**: load the `atlas-writing:humanizer` skill now, if it is available, before you write a word of the draft, unless it is already loaded. Every draft below follows its rules (`reference/accounts.md` → Writing, which also says what to do when it is missing).

2. **Load the context**: the thread being answered, the per-account doc, and anything the team has agreed (dates, scope). Never draft from the last message alone. Before you leave a fact open, look for it in every source this session can read: the brain and the account folder, past threads, the code or the deployment the message is about, and the web for public facts. Mark `[to confirm]` only what none of them answers, and say where you looked.

3. **Find the real question**: what does the client need to decide or do, and why are they asking now? Write it down in one line before drafting.

4. **Draft in the shape**:
   1. **What happened**: the facts, in one or two sentences.
   2. **Impact for them**: what it means for their users, costs or roadmap.
   3. **What we do next**: the plan, with an owner.
   4. **Rough timeline**: when they hear from us next or when it's done. Always a time, never an open end.

   Match the channel: Slack is short and plain; email can carry a few bullets. Use the user's language and register with this client (read past messages). Write under the humanizer's rules (step 1).

5. **Run the checks**:
   - [ ] Answers the reason behind their question, not only its words
   - [ ] Technical work tied to their business (money, cost, what users feel)
   - [ ] Readable by someone less deep in the technology than us: correct terms, explained once
   - [ ] No promise the team hasn't agreed. Every statement about the client's data, systems, cause or timeline comes from a source you read, or carries `[to confirm]` inside the message itself, not in a note after it
   - [ ] If the account is in onboarding: offers a regular call
   - [ ] If the client has gone quiet: names it and proposes a call
   - [ ] Short. One ask at most.

6. **Output**: the draft, ready to paste, then one line per check that needed a judgement call (e.g. "no date given: the team hasn't agreed one").

## Reviewing a draft the user wrote

Run the checks in step 5 and return only the failures, each with a proposed fix. Keep the user's voice; don't rewrite what passes.

## Incident updates

Same shape, plus: current status in the first line, and the time of the next update even if nothing changes.
