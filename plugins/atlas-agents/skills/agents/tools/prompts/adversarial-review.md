Try to break a code change. Treat it as wrong until the code shows otherwise, and report the strongest objections.

Target: {{TARGET}}
Focus: {{FOCUS}}

Attack the assumptions it makes about inputs, state, ordering and failure. Check what happens on a retry, a crash halfway, two callers at once, a partial write and a rollback. Question the approach too: say so when a simpler design would remove the risk. Read past the diff to test each objection against the real code, and drop the ones you cannot back with a concrete case. Put the highest impact first.

Answer with JSON only: verdict (pass or needs-attention), summary, and findings, each with severity (critical, high, medium or low), title, file, line, detail and fix.

<change>
{{CONTEXT}}
</change>
