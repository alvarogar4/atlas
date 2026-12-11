# Workflow: Call

Prepare a call with a prospect or a client, read it afterwards and close it out. Prep runs before the call; after it, Read, then Follow-up.

## The call's file

A call's brief and its outcome share one file in the account's `calls/` folder. Candidate names, in order: `calls/{YYYY-MM-DD}-{type}.md`, `calls/{YYYY-MM-DD}-{HHMM}-{type}.md` with the start time, then that name with `-2`, `-3` and so on. Check every existing candidate first and reuse one only when its attendees and start time match this call; otherwise use the first free name. Never overwrite or append to another call's file. If the start time or the attendees are not known well enough to tell this call from an existing file, ask the user first.

## Prep

1. **Load the account**: the last call's outcome and recent threads; for a client, the per-account doc and the open to-dos for this client; for a prospect, the qualification note and the PoC plan (`poc-plan.md`) if they exist. Note what changed since the last call and its impact for them.

2. **Propose the goals.**
   - Client: their business goals in their terms (money, cost, what their users feel), and the roadmap to production: steps left, dates and owners on both sides. With no clear roadmap, getting one is a goal of this call.
   - Prospect: their problem in their words, and the open qualification questions (`../sales/workflows/qualify.md`).
   - Both: the stage and what moves it on (`../customer-success/reference/accounts.md` → Lifecycle), and the one or two outcomes this call must move (SKILL.md → Call types), such as a go-live date, a decision or a clear no.

   Show them to the user and build nothing until they agree: everything after is built on them. **Stop and wait.**

3. **Build the points**: 3 or 4 at most, by importance. Drop a point that serves no goal, or move it to a message. Each point ends with **"Leave with:"**, the decision, date or answer needed from them, and names its risk (silence, low % of traffic live, economic buyer not engaged; for a prospect, no named problem, no owner, no path to a decision). An open question gets an options table and a recommendation. If the economic buyer is not in the call, note what has to reach them. Add one offer, so the call gives them something: a call cadence, a review, a short video, a doc.

4. **Write the internal brief** with `templates/call-brief.md`, in the call's file.

5. **Draft the brief to the client or prospect**, always, once the points are agreed: the purpose of the call in one line, the points as bullets with what we need from them, and anything they should bring or prepare. Load `atlas-writing:humanizer` if it is available and write under its rules, then run the checks of `../customer-success/workflows/client-update.md`, except its one-ask limit: the brief asks for each point's "Leave with". The user sends it, ideally a day before.

6. **Output**:

   ```
   Brief: {path}
   Goals: {1–2 lines}
   Points: {n}, leave-with for each
   Brief to the client or prospect: draft below, ready to send
   ```

## Read

1. **Load the notes or transcript and the call's file.** With no notes or transcript, ask the user what was decided, the dates and the open questions, and work from those. If the notes give neither the start time nor the attendees, ask the user for them before you pick a file. With no brief for this call, write an outcome-only note in its file: only the template's title line and Outcome section. Without a brief there are no points: step 2 goes through the topics the call raised, with no "Leave with" to check.

2. **Answer each point**: what they said, and whether we got the "Leave with". Flag the missing ones.

3. **Evaluate against the principles** of the call's side (SKILL.md → Which side is it).
   - Client: did we learn or confirm their business goals, and is the roadmap clearer? Was any improvement tied to cost, revenue or their users? Who spoke and asked questions, and what did they ask for on their own? Which points were skipped, deflected or answered vaguely? Was the economic buyer there, and if not, what reaches them and how? Did we commit to anything the team hasn't agreed?
   - Prospect: did we hear a named, costly, current problem? Who feels it, and who decides? Did anything show the product cannot do this? Do we know the steps to a decision and their dates? Did we push, or promise anything the team has not agreed?

4. **Separate commitments from intentions.** A commitment has a date and an owner; "in the next couple of days" is an intention: list it and flag it.

5. **Read declined offers against engagement.** An engaged team declining a regular call usually means confidence; a quiet one declining it is a risk.

6. **Check the stage**: did the call move it, the go-live date or the % of traffic live? A prospect: from lead to pre-sale, or to PoC?

7. **Output**: the Outcome section appended to the brief or written into the outcome-only note, then in chat:

   ```
   Outcome added: {path}
   Got: {leave-withs obtained}
   Missing: {leave-withs not obtained}
   Signals: {engagement, buyer, risks, one line each}
   Stage: {unchanged | moved to X}
   ```

## Follow-up

The same day as the call.

1. **Update the per-account doc**: stage, last contact with the economic buyer, roadmap, risks, next update due. For a prospect, the qualification note and, if the stage changed, the PoC plan.
2. **Create the to-dos**: one dated to-do per action item the user owns (rule 8 of **Brain**). Items the team, the client or the prospect own stay in the Outcome section, unless the user follows up on them.
3. **Draft the recap** within 24 h, in the shape of `../customer-success/workflows/client-update.md`: what we agreed, impact, next steps with owners, dates. Short after a short call. Load `atlas-writing:humanizer` if it is available and write under its rules. The user sends it.
4. **Output**: the doc changes, the to-dos created and the recap draft.
