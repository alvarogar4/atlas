# Shared steps: Weekly and monthly reviews
The weekly review (`workflows/weekly.md`) and the monthly review (`workflows/monthly.md`) both read this file.

## The week

A week the user names wins ("last week", "W48", a date inside it). Only when they name none is it the current one: `date '+%G-W%V'` (ISO week-numbering year, so the folder matches the dailies around New Year). Work out its Monday and its Sunday, and check the Monday: `date -j -f %Y-%m-%d {Monday} '+%G-W%V %u'` (macOS) or `date -d {Monday} '+%G-W%V %u'` (GNU) prints the week and `1`. The week of any other day comes from the same command with that day.

## Project roots

List the project roots: every folder in `{BRAIN_PATH}/projects/`, plus the folder of each `ATLAS_PATH_<NAME>` key whose project has no folder there (list the keys as `../second-brain/SKILL.md` → **Project**, step 2, shows). Check every root's `AGENTS.md` or `STRUCTURE.md` for an external knowledge source.
