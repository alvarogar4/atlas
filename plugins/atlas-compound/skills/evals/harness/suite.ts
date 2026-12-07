// Load a cases file and build each prompt. One format for every suite; what a suite tests is its
// scorer's business, never the runner's.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { expandUser, GIT_PLACE, readKey, safeName } from "../../setup/tools/config.ts";
import { parsePy } from "../../setup/tools/pyjson.ts";
import { type Data, isObject } from "./agents.ts";
import { get, NAMES } from "./scorers/index.ts";

export const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PLACEHOLDER = "{workspace}";
const HARNESS_FOLDERS = [".git", ".agents", ".grok"];

// The cases file with its defaults filled in: scorer, suite, sha256, cases, prompt_prefix, prompt_suffix,
// env, config and config_inherit, and whatever else the file states.
export type Suite = Data;

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

// A path to a cases file, or a bare suite name looked up in the private cases folder
// (ATLAS_COMPOUND_CASES): <name>.json, then <name>/cases.json.
export function findCases(value: string): string {
  const path = expandUser(value);
  if (isFile(path)) return resolve(path);
  if (NAME.test(value) && !value.endsWith(".json")) {
    const folder = readKey("ATLAS_COMPOUND_CASES");
    if (!folder) throw new Error(`No cases file ${value}, and ATLAS_COMPOUND_CASES names no folder to look a suite up in`);
    for (const candidate of [join(folder, `${value}.json`), join(folder, value, "cases.json")]) {
      if (isFile(candidate)) return resolve(candidate);
    }
    throw new Error(`No suite named ${value} in ${folder}`);
  }
  throw new Error(`No cases file at ${value}`);
}

// The text of a JSON file as Python's json.loads(bytes) reads it (json.detect_encoding): the
// encoding its BOM names (UTF-32, UTF-16 or UTF-8), else the one its zero bytes show (RFC 4627: two
// or three zero bytes among the first four), else UTF-8. A UTF-16 or UTF-32 surrogate on its own is
// kept, as Python's surrogatepass keeps it.
function decode(data: Uint8Array): string {
  const starts = (...bytes: number[]) => bytes.every((b, k) => data[k] === b);
  if (starts(0, 0, 0xfe, 0xff)) return units(data.subarray(4), 4, false);
  if (starts(0xff, 0xfe, 0, 0)) return units(data.subarray(4), 4, true);
  if (starts(0xfe, 0xff)) return units(data.subarray(2), 2, false);
  if (starts(0xff, 0xfe)) return units(data.subarray(2), 2, true);
  if (starts(0xef, 0xbb, 0xbf)) data = data.subarray(3);
  else if (data.length >= 4 && !data[0]) return units(data, data[1] ? 2 : 4, false);
  else if (data.length >= 4 && !data[1]) return units(data, data[2] || data[3] ? 2 : 4, true);
  else if (data.length === 2 && !data[0]) return units(data, 2, false);
  else if (data.length === 2 && !data[1]) return units(data, 2, true);
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
}

// UTF-16 (size 2) or UTF-32 (size 4) text, big- or little-endian, decoded by hand: TextDecoder has
// no UTF-32, and drops a surrogate on its own.
function units(data: Uint8Array, size: 2 | 4, little: boolean): string {
  if (data.length % size) throw new Error(`truncated data: ${data.length} bytes is no whole number of ${size}-byte units`);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const codes: number[] = [];
  let text = "";
  for (let at = 0; at < data.length; at += size) {
    const code = size === 2 ? view.getUint16(at, little) : view.getUint32(at, little);
    if (code > 0x10ffff) throw new Error(`code point not in range(0x110000) at byte ${at}`);
    codes.push(code);
    if (codes.length === 8192) text += flush(codes, size);
  }
  return text + flush(codes, size);
}

function flush(codes: number[], size: 2 | 4): string {
  const text = size === 2 ? String.fromCharCode(...codes) : String.fromCodePoint(...codes);
  codes.length = 0;
  return text;
}

// The cases file as the runner and the scorer use it. The file is read once: `sha256` is the hash of
// the very bytes that were parsed, so what is recorded is what was run or scored. Every case is
// checked against its scorer here (a grader pattern that does not compile included), so a suite the
// scorer cannot score stops before any trial runs.
export function loadSuite(path: string): Suite {
  const data = readFileSync(path);
  let raw: unknown;
  try {
    raw = parsePy(decode(data));
  } catch (error) {
    throw new Error(`${path}: not valid JSON (${error instanceof Error ? error.message : error})`);
  }
  if (!isObject(raw) || !Array.isArray(raw.cases)) throw new Error(`${path}: expected a JSON object with a \`cases\` list`);
  if (!("scorer" in raw)) throw new Error(`${path}: name the suite's \`scorer\`; this harness has ${NAMES.join(", ")}`);
  const module = get(raw.scorer);
  const spec: Data = { ...raw, sha256: createHash("sha256").update(data).digest("hex") };
  spec.suite = safeName(String(raw.suite || basename(path, extname(path))));
  for (const key of ["prompt_prefix", "prompt_suffix"]) if (!(key in spec)) spec[key] = "";
  if (!("config" in spec)) spec.config = {};
  if (!("config_inherit" in spec)) spec.config_inherit = [];
  if (!("env" in spec)) spec.env = {};
  const env = spec.env;
  if (!isObject(env) || Object.entries(env).some(([k, v]) => !VARIABLE.test(k) || typeof v !== "string" || k.startsWith("ATLAS_") || GIT_PLACE.includes(k))) {
    throw new Error(`${path}: \`env\` maps variable names to strings (Atlas keys go in \`config\`)`);
  }
  const cases: Data[] = [];
  for (const item of raw.cases) {
    if (!isObject(item)) throw new Error("Each case is a JSON object");
    const testCase: Data = { ...item };
    testCase.prompt = "prompt" in testCase ? testCase.prompt : testCase.question;
    if (typeof testCase.id !== "string" || !NAME.test(testCase.id)) {
      throw new Error("Use unique case IDs made of letters, digits, dots, dashes or underscores");
    }
    if (typeof testCase.prompt !== "string" || !testCase.prompt.trim()) throw new Error(`Case ${testCase.id} has no prompt`);
    if (typeof ("private" in testCase ? testCase.private : true) !== "boolean") {
      throw new Error(`Case ${testCase.id}: \`private\` is true or false (a case is private unless it says false)`);
    }
    if (!("kind" in testCase)) testCase.kind = "";
    if (!("split" in testCase)) testCase.split = "dev";
    if (!("files" in testCase)) testCase.files = {};
    if (!isObject(testCase.files)) throw new Error(`Case ${testCase.id}: \`files\` maps paths to their text`);
    for (const rel of Object.keys(testCase.files)) {
      const parts = rel.split("/").filter((p) => p && p !== ".");
      if (rel.startsWith("/") || parts.includes("..") || !parts.length || HARNESS_FOLDERS.includes(parts[0])) {
        throw new Error(`Case ${testCase.id}: \`files\` paths stay inside the trial's working folder: ${rel}`);
      }
    }
    module.validate?.(testCase); // a suite the scorer cannot score stops before any trial runs
    cases.push(testCase);
  }
  if (new Set(cases.map((c) => c.id)).size !== cases.length) {
    throw new Error("Use unique case IDs made of letters, digits, dots, dashes or underscores");
  }
  spec.cases = cases;
  return spec;
}

// What the run gives the suite's scorer is enough to score it (retrieval needs the workspace). The
// runner calls this before the first trial, the scoring before it reads one.
export function ready(spec: Suite, workspace: string | null): void {
  get(spec.scorer).needs?.({ workspace });
}

export function fill(text: string, workspace: string | null | undefined): string {
  if (!text.includes(PLACEHOLDER)) return text;
  if (workspace === null || workspace === undefined) throw new Error("The suite names {workspace}: pass --workspace");
  return text.replaceAll(PLACEHOLDER, workspace);
}

// prompt_prefix + prompt + prompt_suffix, with {workspace} filled in. Nothing else is added.
export function assemble(spec: Suite, testCase: Data, workspace: string | null = null): string {
  return fill(spec.prompt_prefix + testCase.prompt + spec.prompt_suffix, workspace);
}
