"""Score a lookup in a folder of notes: which notes the answer cites, whether it states the
current fact, and the steps to the first relevant note. No judge."""
from collections import Counter
import json
import math
import os
from pathlib import Path
import re
import shlex

from agents import classify
from scorers import med, pct

SEARCH = {"qmd_query", "qmd_search", "grep", "obsidian"}
EXPECT = ("must_find", "may_find", "current_fact", "stale_facts", "superseded")

# A cases file written for the first harness names no scorer and holds bare questions: it gets the
# prompt and the config that harness used.
LEGACY_SUITE = {
    "prompt_prefix": "Atlas, ",
    "prompt_suffix": (" My notes are the Atlas brain at {workspace}. Read-only: do not create, edit or delete "
                      "any file, and do not commit. Answer in at most 12 lines, citing the brain paths you used."),
    "config": {"ATLAS_BRAIN_PATH": "{workspace}"},
    "config_inherit": ["ATLAS_QMD_CMD", "ATLAS_OBSIDIAN_CMD", "ATLAS_QMD_REFRESH"],
}


def normalize(text, workspace):
    return re.sub(r"\.md\b", "", text.replace(str(workspace).rstrip("/") + "/", ""))


def matches(path, text):
    if path.endswith("/"):
        return bool(re.search(re.escape(path) + r"""[^\s/)"'\]}]""", text))
    return path in text


def opened_notes(call, workspace):
    """Inspect read arguments, including quoted paths and a shell's explicit cd."""
    cmd = call["input"]
    cwd = Path(workspace)
    if call["tool"].lower() in ("read", "read_file"):
        args = json.loads(cmd)
        words = [args.get("file_path") or args.get("target_file") or ""]
    else:
        try:
            words = shlex.split(cmd)
        except ValueError:
            return
    for i, word in enumerate(words):
        if word == "cd" and i + 1 < len(words):
            cwd = cwd / words[i + 1]
        if word.startswith("qmd://"):
            word = word[6:].partition("/")[2]
            root = Path(workspace)
        else:
            root = cwd
        if word.endswith(".md"):
            path = Path(os.path.normpath(root / word))
            if path.is_relative_to(workspace):
                rel = path.relative_to(workspace)
                if rel.name != "SKILL.md" and "skills" not in rel.parts:
                    yield rel.as_posix()


def expectation(case):
    """`expect`, or the same keys at the top of the case as the first harness wrote them."""
    return case["expect"] if isinstance(case.get("expect"), dict) else {k: case[k] for k in EXPECT if k in case}


def metrics(record, meta, case, workspace):
    expect = expectation(case)
    must = [normalize(p, workspace) for p in expect.get("must_find", [])]
    if not must:
        raise ValueError(f"Empty must_find in {case['id']}")
    allowed = must + [normalize(p, workspace) for p in expect.get("may_find", [])]
    old = [normalize(p, workspace) for p in expect.get("superseded", [])]
    answer = record["answer"]
    citations = normalize(answer, workspace)
    seen, waste = set(), set()
    kinds, searches = Counter(), []
    first = opened = (None, None)
    n = 0
    opened_old = False
    for call in record["calls"]:
        kind = classify(call)
        kinds[kind] += 1
        inp = normalize(call["input"], workspace)
        text = inp + "\n" + normalize(call["output"], workspace)
        hits = {p for p in must if matches(p, text)}
        seen.update(hits)
        if kind == "skill":
            continue
        n += 1
        if kind in SEARCH:
            searches.append(kind)
        if hits:
            # A path only in the output counts from when the result arrived, not when the call began;
            # calls can overlap, so keep the earliest time and the first call.
            in_input = any(matches(p, inp) for p in hits)
            t = call["t"] if in_input else call.get("t_end", call["t"])
            if first[0] is None:
                first = (n, t)
            elif t is not None and (first[1] is None or t < first[1]):
                first = (first[0], t)
        if kind in ("read", "qmd_get"):
            if opened[0] is None and any(matches(p, inp) for p in must):
                opened = (n, call["t"])
            opened_old |= any(matches(p, inp) for p in old)
            for note in opened_notes(call, workspace):
                if not any(matches(p, normalize(note, workspace)) for p in allowed):
                    waste.add(note)
    current = expect.get("current_fact")
    latest = int(bool(re.search(current, answer, re.I))) if current else None
    stale = any(re.search(p, answer, re.I) for p in expect.get("stale_facts", []))
    return dict(found=sum(matches(p, citations) for p in must) / len(must), surfaced=len(seen) / len(must),
                latest=latest, stale_only=bool(stale and not latest), superseded_only=opened_old and opened[0] is None,
                calls=n, secs=meta["secs"], calls_to_relevant=first[0], secs_to_relevant=first[1],
                opened_calls=opened[0], opened_secs=opened[1], waste=len(waste), wasted_notes=sorted(waste),
                first_search=next(iter(searches), None), counts=dict(kinds), research=max(0, len(searches) - 1),
                cost_usd=record["cost_usd"], usage=record["usage"])


def score(record, meta, case, context):
    """A trial passes when every expected note is cited and the current fact, if the case has one,
    is in the answer."""
    if context.get("workspace") is None:
        raise ValueError("The retrieval scorer needs the folder the agents searched: pass --workspace")
    m = metrics(record, meta, case, context["workspace"])
    return dict(passed=m["found"] == 1 and m["latest"] in (None, 1), **m)


def rank(m):
    secs = m["secs_to_relevant"]
    return m["found"], m["latest"] or 0, -secs if secs is not None else -math.inf


def flags(m):
    return [k for k in ("stale_only", "superseded_only") if m[k]] + (["found < 1"] if m["found"] < 1 else [])


def _values(group, key):
    return [m[key] for m in group]


def _latest(group):
    latest = _values(group, "latest")
    return f"{pct(latest)} ({sum(v is not None for v in latest)})"


def _mix(group):
    tools = _values(group, "first_search")
    return " / ".join(pct(t in types for t in tools) for types in ({"qmd_query", "qmd_search"}, {"grep"}, {"obsidian"}))


COLUMNS = [
    ("Found", lambda g: pct(_values(g, "found"))),
    ("Surfaced", lambda g: pct(_values(g, "surfaced"))),
    ("Latest (n)", _latest),
    ("Stale only", lambda g: sum(_values(g, "stale_only"))),
    ("Superseded only", lambda g: sum(_values(g, "superseded_only"))),
    ("Calls to relevant", lambda g: med(_values(g, "calls_to_relevant"))),
    ("Seconds to relevant", lambda g: med(_values(g, "secs_to_relevant"))),
    ("Waste", lambda g: med(_values(g, "waste"))),
    ("First QMD / grep / Obsidian", _mix),
]
