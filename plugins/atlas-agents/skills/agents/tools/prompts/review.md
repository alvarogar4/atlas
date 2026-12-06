Review a code change as a senior engineer and report only problems that break something.

Target: {{TARGET}}
Focus: {{FOCUS}}

Look for bugs, unhandled edge cases, security holes, data loss, races, broken error paths and risky code with no test. Skip style, naming and anything a linter catches. Read the surrounding code if the diff alone does not show whether something breaks. Each finding names the file and line, the case that breaks and a fix. Report a finding only when you can name that case. With no findings, say in the summary what you checked.

Answer with JSON only: verdict (pass or needs-attention), summary, and findings, each with severity (critical, high, medium or low), title, file, line, detail and fix.

<change>
{{CONTEXT}}
</change>
