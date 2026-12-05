"""Load a cases file and build each prompt. One format for every suite; what a suite tests is its
scorer's business, never the runner's."""
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc
import scorers
from agents import load_json

NAME = re.compile(r"[\w][\w.-]*\Z")
PLACEHOLDER = "{workspace}"


def find_cases(value):
    """A path to a cases file, or a bare suite name looked up in the private cases folder
    (ATLAS_COMPOUND_CASES): <name>.json, then <name>/cases.json."""
    path = Path(value).expanduser()
    if path.is_file():
        return path.absolute()
    if NAME.match(str(value)) and not str(value).endswith(".json"):
        folder = cc.read_key("ATLAS_COMPOUND_CASES")
        if not folder:
            raise ValueError(f"No cases file {value}, and ATLAS_COMPOUND_CASES names no folder to look a suite up in")
        for candidate in (Path(folder) / f"{value}.json", Path(folder) / value / "cases.json"):
            if candidate.is_file():
                return candidate.absolute()
        raise ValueError(f"No suite named {value} in {folder}")
    raise ValueError(f"No cases file at {value}")


def load_suite(path):
    """The cases file as the runner and the scorer use it. Files written for the first harness
    (a `question` per case, no scorer named) still load as a retrieval suite."""
    path = Path(path)
    raw = load_json(path)
    if not isinstance(raw, dict) or not isinstance(raw.get("cases"), list):
        raise ValueError(f"{path}: expected a JSON object with a `cases` list")
    name = raw.get("scorer", "retrieval")
    module = scorers.get(name)
    spec = {**(getattr(module, "LEGACY_SUITE", {}) if "scorer" not in raw else {}), **raw}
    spec["scorer"] = name
    spec["suite"] = cc.safe_name(str(raw.get("suite") or path.stem))
    for key in ("prompt_prefix", "prompt_suffix"):
        spec.setdefault(key, "")
    spec.setdefault("config", {})
    spec.setdefault("config_inherit", [])
    cases = []
    for item in raw["cases"]:
        case = dict(item)
        case["prompt"] = case.get("prompt", case.get("question"))
        if not isinstance(case.get("id"), str) or not NAME.match(case["id"]):
            raise ValueError("Use unique case IDs made of letters, digits, dots, dashes or underscores")
        if not isinstance(case["prompt"], str) or not case["prompt"].strip():
            raise ValueError(f"Case {case['id']} has no prompt")
        case.setdefault("kind", "")
        case.setdefault("split", "dev")
        files = case.setdefault("files", {})
        for rel in files:
            part = Path(rel)
            if part.is_absolute() or ".." in part.parts or not part.parts or part.parts[0] in (".git", ".agents", ".grok"):
                raise ValueError(f"Case {case['id']}: `files` paths stay inside the trial's working folder: {rel}")
        cases.append(case)
    ids = [c["id"] for c in cases]
    if len(set(ids)) != len(ids):
        raise ValueError("Use unique case IDs made of letters, digits, dots, dashes or underscores")
    spec["cases"] = cases
    return spec


def fill(text, workspace):
    if PLACEHOLDER in text:
        if workspace is None:
            raise ValueError("The suite names {workspace}: pass --workspace")
        return text.replace(PLACEHOLDER, str(workspace))
    return text


def assemble(spec, case, workspace=None):
    """prompt_prefix + prompt + prompt_suffix, with {workspace} filled in. Nothing else is added."""
    return fill(spec["prompt_prefix"] + case["prompt"] + spec["prompt_suffix"], workspace)
