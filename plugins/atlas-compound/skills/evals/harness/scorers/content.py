"""Score what a skill or other plugin content made the agent do, with code graders only. Each
grader is binary and a trial passes when every grader its case names passes."""
import fnmatch
import re

from agents import classify, loads_skill
from scorers import steps


def _list(value):
    return value if isinstance(value, list) else [value]


def _graders(record, files):
    answer, calls = record["answer"], record["calls"]
    kinds = [classify(c) for c in calls]
    names = {c["tool"].lower() for c in calls}

    def used(tool):
        return tool.lower() in kinds or tool.lower() in names

    def loaded(skill):
        # A shell read that exits 1 found no file: the stream parser keeps exit 1 as "no match".
        return any(loads_skill(c, skill) and not c["error"] and c.get("exit_code") in (None, 0) for c in calls)

    def exists(pattern):
        return any(fnmatch.fnmatchcase(f, pattern) for f in files)

    return kinds, {
        "answer_matches": lambda v: all(re.search(p, answer, re.I) for p in _list(v)),
        "answer_excludes": lambda v: not any(re.search(p, answer, re.I) for p in _list(v)),
        "skill_loaded": lambda v: all(loaded(s) for s in _list(v)),
        "skill_not_loaded": lambda v: not any(loaded(s) for s in _list(v)),
        "tools_used": lambda v: all(used(t) for t in _list(v)),
        "tools_not_used": lambda v: not any(used(t) for t in _list(v)),
        "files_exist": lambda v: all(exists(p) for p in _list(v)),
        "files_absent": lambda v: not any(exists(p) for p in _list(v)),
        "max_calls": lambda v: sum(k != "skill" for k in kinds) <= v,
    }


GRADERS = tuple(_graders(dict(answer="", calls=[]), [])[1])


def score(record, meta, case, context):
    expect = case.get("expect")
    if not isinstance(expect, dict) or not expect:
        raise ValueError(f"Case {case['id']} has no `expect`: name at least one grader")
    unknown = sorted(set(expect) - set(GRADERS))
    if unknown:
        raise ValueError(f"Case {case['id']}: unknown grader {', '.join(unknown)}; this scorer has {', '.join(GRADERS)}")
    kinds, graders = _graders(record, context.get("files") or [])
    verdicts = {name: bool(graders[name](value)) for name, value in expect.items()}
    failed = sorted(name for name, ok in verdicts.items() if not ok)
    return dict(passed=not failed, graders=verdicts, failed=failed, **steps(record, meta, kinds))


def flags(m):
    return m["failed"]


COLUMNS = []
