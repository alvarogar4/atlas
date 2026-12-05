"""Scorers: one small module each, behind one function, picked by the suite's `scorer` name.

    score(record, meta, case, context) -> {"passed": bool, ...metrics}

    record   the parsed trial (answer, calls, usage, cost_usd), as agents.parse returns it
    meta     the trial's meta (agent, version, case, rep, secs, status)
    case     the case as the cases file states it
    context  {"workspace": the folder the agents worked on or None,
              "files": the paths left in the trial's working folder}

Only `passed` decides. Everything else is reported. To add a scorer: write scorers/<name>.py with
that function and add its name to NAMES. A module may also define:

    rank(metrics)   the tuple a trial-level pair is compared on (default: (passed,))
    COLUMNS         extra columns of the report's tables: [(title, function of a list of metrics)]
    flags(metrics)  what the report's Flags table says about a trial (default: nothing)
    validate(case)  raise ValueError for a case this scorer cannot grade (checked when the suite loads)
"""
import importlib
import statistics
from collections import Counter

NAMES = ("retrieval", "content")


def get(name):
    if name not in NAMES:
        raise ValueError(f"Unknown scorer {name!r}: this harness has {', '.join(NAMES)}")
    return importlib.import_module(f"scorers.{name}")


def rank(module, metrics):
    return module.rank(metrics) if hasattr(module, "rank") else (int(metrics["passed"]),)


def steps(record, meta, kinds):
    """What a trial cost: reported by every scorer, never part of pass or fail. Loading a skill is
    not counted as a call."""
    return dict(calls=sum(k != "skill" for k in kinds), secs=meta["secs"], counts=dict(Counter(kinds)),
                cost_usd=record["cost_usd"], usage=record["usage"])


def pct(values):
    values = [v for v in values if v is not None]
    return f"{statistics.mean(values):.1%}" if values else "-"


def med(values):
    values = [v for v in values if v is not None]
    return f"{statistics.median(values):g}" if values else "-"
