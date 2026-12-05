"""Load a cases file and build each prompt. One format for every suite; what a suite tests is its
scorer's business, never the runner's."""
import hashlib
import json
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "setup" / "tools"))
import compound_config as cc
import scorers

NAME = re.compile(r"[\w][\w.-]*\Z")
VARIABLE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")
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
    """The cases file as the runner and the scorer use it. The file is read once: `sha256` is
    the hash of the very bytes that were parsed, so what is recorded is what was run or scored."""
    path = Path(path)
    data = path.read_bytes()
    try:
        raw = json.loads(data)
    except ValueError as exc:
        raise ValueError(f"{path}: not valid JSON ({exc})") from exc
    if not isinstance(raw, dict) or not isinstance(raw.get("cases"), list):
        raise ValueError(f"{path}: expected a JSON object with a `cases` list")
    if "scorer" not in raw:
        raise ValueError(f"{path}: name the suite's `scorer`; this harness has {', '.join(scorers.NAMES)}")
    module = scorers.get(raw["scorer"])
    spec = dict(raw, sha256=hashlib.sha256(data).hexdigest())
    spec["suite"] = cc.safe_name(str(raw.get("suite") or path.stem))
    for key in ("prompt_prefix", "prompt_suffix"):
        spec.setdefault(key, "")
    spec.setdefault("config", {})
    spec.setdefault("config_inherit", [])
    env = spec.setdefault("env", {})
    if not isinstance(env, dict) or any(not VARIABLE.match(str(k)) or not isinstance(v, str) or k.startswith("ATLAS_")
                                        or k in cc.GIT_PLACE for k, v in env.items()):
        raise ValueError(f"{path}: `env` maps variable names to strings (Atlas keys go in `config`)")
    cases = []
    for item in raw["cases"]:
        case = dict(item)
        case["prompt"] = case.get("prompt", case.get("question"))
        if not isinstance(case.get("id"), str) or not NAME.match(case["id"]):
            raise ValueError("Use unique case IDs made of letters, digits, dots, dashes or underscores")
        if not isinstance(case["prompt"], str) or not case["prompt"].strip():
            raise ValueError(f"Case {case['id']} has no prompt")
        if not isinstance(case.get("private", True), bool):
            raise ValueError(f"Case {case['id']}: `private` is true or false (a case is private unless it says false)")
        case.setdefault("kind", "")
        case.setdefault("split", "dev")
        files = case.setdefault("files", {})
        for rel in files:
            part = Path(rel)
            if part.is_absolute() or ".." in part.parts or not part.parts or part.parts[0] in (".git", ".agents", ".grok"):
                raise ValueError(f"Case {case['id']}: `files` paths stay inside the trial's working folder: {rel}")
        if hasattr(module, "validate"):
            module.validate(case)  # a suite the scorer cannot score stops before any trial runs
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
