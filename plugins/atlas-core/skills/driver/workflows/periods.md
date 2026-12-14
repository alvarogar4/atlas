# Shared steps: Weekly and monthly reviews

The parts `workflows/weekly.md` and `workflows/monthly.md` both use.

## The week

A week the user names wins ("last week", "W48", a date inside it); otherwise the current one, `date '+%G-W%V'` (the ISO year, so the folder matches the dailies around New Year). Check its Monday: `date -d {Monday} '+%G-W%V %u'` (GNU) or `date -j -f %Y-%m-%d {Monday} '+%G-W%V %u'` (macOS) prints the week and `1`; the same command gives the week of any day.

## Project roots

Every folder in `{BRAIN_PATH}/projects/`, plus the folder of each `ATLAS_PATH_<NAME>` key whose project has no folder there (list the keys as `../second-brain/SKILL.md` → **Project**, step 2, shows). Check each root's `AGENTS.md` or `STRUCTURE.md` for an external knowledge source.
