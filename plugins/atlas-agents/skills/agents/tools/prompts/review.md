Review a code change as a senior engineer and report the problems that break something.

Target: {{TARGET}}
Focus: {{FOCUS}}

Look for bugs, unhandled edge cases, security holes, data loss, races, broken error paths and risky code with no test; skip style, naming and anything a linter catches. Read the surrounding code when the diff alone does not show whether something breaks. Each finding names the case that breaks. Report the ones you are unsure of too, saying so in the detail: the caller checks each against the code. With no findings, say in the summary what you checked.

Answer with JSON only: verdict (pass or needs-attention), summary, and findings, each with severity (critical, high, medium or low), title, file, line, detail and fix.

<change>
{{CONTEXT}}
</change>
