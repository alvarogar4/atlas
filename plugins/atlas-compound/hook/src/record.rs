//! log_record.py: one log record from one hook event, and its line. `Err(Abort)` is where Python
//! raises an exception nothing catches: the hook then logs nothing.
use crate::lookup::{self, Brain};
use crate::paths::{basename, dirname, expand_user, isabs, join, normpath, Raise};
use crate::pyjson::{dumps, dumps_len, loads, Dict, Int, JErr, V};
use crate::pyre::{group, Regex};
use crate::pystr::{decode_utf8, fs_bytes, int_of, len, py_lower, round6, size, splitlines, strip, utf8_replace};
use crate::python::*;
use crate::redact::{home_path, keep, place, secret, token};
use crate::{sha256, url};
use std::sync::OnceLock;

#[derive(Debug)]
pub struct Abort;
impl From<Raise> for Abort { fn from(_: Raise) -> Abort { Abort } }

macro_rules! regex {
    ($pattern:expr) => {{ static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| Regex::new($pattern, false)) }};
}

fn chars(s: &str) -> Vec<char> { s.chars().collect() }
fn matches(re: &Regex, s: &str) -> bool { re.match_at(&chars(s), 0).is_some() }
fn s(x: impl Into<String>) -> V { V::Str(x.into()) }
fn opt(x: Option<String>) -> V { x.map_or(V::Null, V::Str) }
fn int(n: i64) -> V { V::Int(Int::Small(n)) }
fn opt_int(n: Option<i64>) -> V { n.map_or(V::Null, int) }

// --- small readers -------------------------------------------------------------------------

pub fn pick<'a>(d: &'a Dict, names: &[&str]) -> Option<&'a V> { names.iter().filter_map(|n| d.get(n)).find(|v| !v.is_null()) }

pub fn digest(text: &str) -> String { sha256::hex(&utf8_replace(text))[..8].to_string() }

pub fn ident(v: Option<&V>) -> Option<String> {
    let t = v?.str().filter(|t| !t.is_empty())?;
    Some(if matches(regex!(RE_ID), t) && !matches(regex!(RE_ODD), t) && !secret(t) { t.to_string() } else { format!("odd-{}-{}", len(t), digest(t)) })
}

pub fn label(v: Option<&V>) -> Option<String> {
    let t = v?.str().filter(|t| !t.is_empty())?;
    let named = matches(regex!(RE_NAME), t) && !token(t) && !t.contains(":/") && !home_path(t);
    Some(if named { t.to_string() } else { format!("[{} chars]", len(t)) })
}

pub fn stem(session: &str) -> String {
    if matches(regex!(RE_STEM), session) { return session.to_string() }
    let subbed: String = regex!(r"[^A-Za-z0-9_.-]").sub(&chars(session), "-").into_iter().take(RECORD_STEM_MAX as usize - 9).collect();
    let trimmed = subbed.trim_start_matches(['.', '-']);
    format!("{}-{}", if trimmed.is_empty() { "x" } else { trimmed }, digest(session))
}

#[derive(Clone, Copy)]
enum Num { I(i64), F(f64) }

fn number(v: Option<&V>) -> Option<Num> {
    match v? {
        V::Int(Int::Small(n)) if n.unsigned_abs() <= RECORD_BIG as u64 => Some(Num::I(*n)),
        V::Float(f) if !f.is_nan() && f.abs() <= RECORD_BIG as f64 => Some(Num::F(*f)),
        _ => None,
    }
}

pub fn whole(v: Option<&V>) -> Option<i64> { number(v).map(|n| match n { Num::I(i) => i, Num::F(f) => f.trunc() as i64 }) }

fn count(v: Option<&V>) -> Option<i64> {
    match number(v)? { Num::I(i) if i >= 0 => Some(i), Num::F(f) if f >= 0.0 && f == f.trunc() => Some(f as i64), _ => None }
}

fn first_text<'a>(d: &'a Dict, names: &[&str]) -> Option<&'a str> { names.iter().find_map(|n| d.get(n).and_then(|v| v.str())) }
fn sizes(d: &Dict, names: &[&str]) -> i64 { names.iter().filter_map(|n| d.get(n).and_then(|v| v.str())).map(|t| size(t) as i64).sum() }

/// `stamp()`: now, as time.time() gives it and log_record writes it.
pub fn stamp() -> String {
    let ns = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as i64).unwrap_or(0);
    let now = if ns % 1_000_000_000 == 0 { (ns / 1_000_000_000) as f64 } else { ns as f64 / 1e9 };
    let secs = now.floor() as i64;
    let ms = ((now * 1000.0) as i64).rem_euclid(1000);
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    // days to a civil date (Howard Hinnant's algorithm)
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{ms:03}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

// --- which harness, which repository -------------------------------------------------------

pub fn agent_of(event: &Dict) -> &'static str {
    if event.contains("conversationId") { return "antigravity" }
    if event.contains("hookEventName") { return "grok" }
    let rollout = event.get("transcript_path").and_then(|v| v.str()).is_some_and(|t| basename(t).starts_with("rollout-"));
    if event.contains("turn_id") || rollout { "codex" } else { "claude" }
}

fn agy_args(data: &Dict) -> Dict {
    let mut args = Dict::new();
    for (name, value) in data.iter() {
        match (name.as_str(), value) {
            ("ReplacementChunks", V::List(chunks)) => {
                let edits = chunks.iter().map(|c| match c {
                    V::Dict(c) => {
                        let mut e = Dict::new();
                        e.insert("old_string", c.get("TargetContent").cloned().unwrap_or(V::Null));
                        e.insert("new_string", c.get("ReplacementContent").cloned().unwrap_or(V::Null));
                        V::Dict(e)
                    }
                    other => other.clone(),
                }).collect();
                args.insert("edits", V::List(edits));
            }
            _ => {
                let key = AGY_KEYS.iter().find(|(k, _)| *k == name.as_str()).map_or(name.as_str(), |(_, v)| *v);
                args.insert(key, value.clone());
            }
        }
    }
    args
}

/// `antigravity_event()`: an Antigravity payload in the shape the rest reads, or None.
fn antigravity_event(event: &Dict) -> Option<Dict> {
    let get = |k: &str| event.get(k).cloned().unwrap_or(V::Null);
    let V::Str(name) = event.get("hookEventName")? else { return None };
    let folded = py_lower(&name.replace('_', ""));
    let &(_, hook) = AGY_EVENTS.iter().find(|(k, _)| *k == folded)?;
    let mut out = Dict::new();
    out.insert("hook_event_name", s(hook));
    out.insert("session_id", get("conversationId"));
    out.insert("cwd", get("cwd"));
    out.insert("model", get("modelName"));
    out.insert("transcript_path", get("transcriptPath"));
    if let Some(V::Str(root)) = event.get("rootConversationId") {
        if !root.is_empty() && event.get("conversationId").and_then(|v| v.str()) != Some(root.as_str()) {
            out.insert("session_id", s(root.clone()));
            out.insert("agent_id", get("conversationId"));
        }
    }
    match hook {
        "UserPromptSubmit" => {
            let step = event.get("invocationNum").filter(|v| !v.is_null());
            let first = match step { None => false, Some(v) => matches!(number(Some(v)), Some(Num::I(0))) || matches!(number(Some(v)), Some(Num::F(f)) if f == 0.0) };
            if !first { return None }
            out.insert("prompt", get("lastUserInput"));
        }
        "TurnEnd" => out.insert("reason", get("terminationReason")),
        "PostToolUse" => {
            let empty = Dict::new();
            let call = event.get("toolCall").and_then(|v| v.dict()).unwrap_or(&empty);
            out.insert("tool_name", call.get("name").cloned().unwrap_or(V::Null));
            out.insert("tool_use_id", call.get("id").cloned().unwrap_or(V::Null));
            out.insert("tool_input", match call.get("args") { Some(V::Dict(a)) => V::Dict(agy_args(a)), other => other.cloned().unwrap_or(V::Null) });
            if let Some(V::Str(error)) = event.get("error") {
                if !error.is_empty() { out.insert("hook_event_name", s("PostToolUseFailure")); out.insert("error", s(error.clone())) }
            }
            if let (Some(V::Str(result)), true) = (event.get("result"), is_str(call.get("name"), "run_command")) {
                let c = chars(result);
                if let Some(m) = regex!(RE_AGY_EXIT).match_at(&c, 0) {
                    let mut response = Dict::new();
                    response.insert("exit_code", int(int_of(&group(&c, &m, 1).unwrap().iter().collect::<String>())));
                    let end = m.first().copied().flatten().map_or(0, |(_, b)| b);
                    response.insert("stdout", if group(&c, &m, 2).is_some() { s(c[end..].iter().collect::<String>()) } else { V::Null });
                    out.insert("tool_response", V::Dict(response));
                }
            }
        }
        _ => {}
    }
    Some(out)
}

/// `open(path, encoding="utf-8", errors="replace").read(4096)`, or "" on OSError.
pub(crate) fn read_text_head(bytes: &[u8]) -> String {
    use std::io::Read;
    let mut data = Vec::new();
    let Ok(f) = std::fs::File::open(crate::paths::as_os(bytes)) else { return String::new() };
    if f.take(16400).read_to_end(&mut data).is_err() { return String::new() }
    let text = decode_utf8(&data, false).replace("\r\n", "\n").replace('\r', "\n");
    text.chars().take(4096).collect()
}

fn repo_of(cwd: Option<&V>) -> Result<Option<String>, Abort> {
    let Some(cwd) = cwd.and_then(|v| v.str()).filter(|c| isabs(c)) else { return Ok(None) };
    let mut folder = normpath(cwd);
    for _ in 0..64 {
        let marker = join(&folder, ".git");
        let bytes = fs_bytes(&marker).ok_or(Abort)?;
        if let Ok(st) = rustix::fs::lstat(crate::paths::as_os(&bytes)) {
            if rustix::fs::FileType::from_raw_mode(st.st_mode as _).is_file() {
                let pointer = chars(&read_text_head(&bytes));
                if let Some(m) = regex!(r"gitdir:\s*(.+?)[/\\]\.git[/\\]worktrees[/\\]").match_at(&pointer, 0) {
                    let main: String = group(&pointer, &m, 1).unwrap().iter().collect();
                    folder = main.trim_end_matches(['/', '\\']).to_string();
                }
            }
            // named as its path is written: a checkout that is a home folder is `~` or `*`, never a user's name
            let k = keep(basename(&place(&folder, RECORD_PATH_MAX as usize)), RECORD_ID_MAX as usize);
            return Ok(Some(k).filter(|k| !k.is_empty()));
        }
        let parent = dirname(&folder);
        if parent == folder { return Ok(None) }
        folder = parent;
    }
    Ok(None)
}

// --- what a tool call was about ------------------------------------------------------------

fn tool_class(tool: &str, agent: &str) -> &'static str {
    let lower = py_lower(tool);
    if let Some((_, c)) = CLASSES.iter().find(|(k, _)| *k == lower) { return c }
    if tool.starts_with("mcp__") || (agent == "grok" && tool.contains("__")) { "mcp" } else { "other" }
}

/// `program(argv)`: the program's file name, then the subcommands SUBCOMMANDS lists, at most two.
fn program(argv: &[String]) -> String {
    let mut name = basename(&argv[0]).to_string();
    if !matches(regex!(RE_PROGRAM), &name) || token(&name) { return format!("[{} chars]", len(&name)) }
    for word in argv.iter().skip(1).take(2) {
        let known = SUBCOMMANDS.iter().find(|(k, _)| *k == name).map_or(&[][..], |(_, v)| *v);
        if !known.contains(&word.as_str()) { break }
        name = format!("{name} {word}");
    }
    name
}

/// `programs(command, inline)`: (the programs of the simple commands, at most PROGRAMS; their words).
fn programs(command: &str, inline: bool) -> (Vec<String>, i64) {
    let (mut found, mut count) = (vec![], 0i64);
    for argv in lookup::commands(command) {
        let skip = argv.iter().take_while(|a| regex!(RE_ASSIGNED).match_at(&chars(a), 0).is_some()).count();
        let argv = &argv[skip..];
        if argv.is_empty() { continue }
        if inline && argv.len() >= 3 && SHELLS.contains(&basename(&argv[0])) && matches(regex!(RE_INLINE), &argv[1]) {
            let (inner, words) = programs(&argv[2], false);
            found.extend(inner);
            count += words;
            continue;
        }
        found.push(program(argv));
        count += argv.len() as i64;
    }
    found.truncate(RECORD_PROGRAMS as usize);
    (found, count)
}

/// `programs(command)`, for the parity probe.
pub fn programs_for_probe(command: &str) -> (Vec<String>, i64) { programs(command, true) }

/// `inline(command)`: the script of a command line that is only a shell started with one.
fn inline(command: &str) -> Option<String> {
    let found = lookup::commands(command);
    match found.as_slice() {
        [argv] if argv.len() == 3 && SHELLS.contains(&basename(&argv[0])) && matches(regex!(RE_INLINE), &argv[1]) => Some(argv[2].clone()),
        _ => None,
    }
}

fn shell_args(data: &Dict) -> Dict {
    let mut args = Dict::new();
    let command = match pick(data, &["command", "cmd"]) {
        Some(V::List(l)) => lookup::joined(l),
        Some(V::Str(c)) => c.clone(),
        _ => return args,
    };
    let (found, count) = programs(&command, true);
    args.insert("programs", V::List(found.into_iter().map(V::Str).collect()));
    args.insert("argc", int(count));
    args.insert("command_chars", int(len(&command) as i64));
    let script = inline(&command);
    let text = script.as_deref().unwrap_or(&command);
    let head: Vec<char> = text.find("<<").map_or(text, |i| &text[..i]).chars().take(RECORD_SKILL_SCAN as usize).collect();
    if let Some(m) = regex!(RE_SHELL_READ).match_at(&head, 0) {
        if regex!(RE_SED_SCRIPT).match_at(&head, 0).is_none() {
            let file: String = group(&head, &m, 1).unwrap().iter().collect();
            args.insert("path", s(place(&file, RECORD_PATH_MAX as usize)));
        }
    }
    if matches!(pick(data, &["run_in_background", "background"]), Some(V::Bool(true))) { args.insert("background", V::Bool(true)) }
    args
}

/// `patch_of(data)`: the patch of `["apply_patch", "<patch>"]` sent as a shell command.
fn patch_of(data: &Dict) -> Option<String> {
    match pick(data, &["command", "cmd"]) {
        Some(V::List(l)) if l.len() == 2 && l[0].str() == Some("apply_patch") => l[1].str().map(|p| p.to_string()),
        _ => None,
    }
}

fn path_of(data: &Dict) -> V { opt(first_text(data, PATH_KEYS).map(|t| place(t, RECORD_PATH_MAX as usize))) }

fn read_args(data: &Dict, response: Option<&V>) -> Dict {
    let mut args = Dict::new();
    args.insert("path", path_of(data));
    if let Some(V::Dict(r)) = response {
        let shape = match r.get("file") { Some(V::Dict(f)) => Some(f), _ => r.get("FileContent").and_then(|v| v.dict()) };
        if let Some(shape) = shape { args.insert("lines", opt_int(whole(pick(shape, &["numLines", "total_lines"])))) }
    }
    args
}

fn write_args(data: &Dict) -> Dict {
    let mut args = Dict::new();
    args.insert("path", path_of(data));
    if let Some(content) = first_text(data, NEW_KEYS) {
        args.insert("bytes", int(size(content) as i64));
        args.insert("lines", int(splitlines(content).len() as i64));
    }
    args
}

fn patch_args(patch: &str) -> Dict {
    let paths: Vec<&str> = patch.split('\n').flat_map(|line| PATCH_HEADERS.iter().filter_map(move |h| line.strip_prefix(h)).map(strip)).collect();
    let mut args = Dict::new();
    args.insert("paths", V::List(paths.iter().take(RECORD_LOOKUPS as usize).map(|p| s(place(p, RECORD_PATH_MAX as usize))).collect()));
    args.insert("files", int(paths.len() as i64));
    args.insert("bytes", int(size(patch) as i64));
    args
}

fn edit_args(data: &Dict) -> Dict {
    if let Some(V::Str(patch)) = data.get("command") {
        if first_text(data, PATH_KEYS).is_none_or(|t| t.is_empty()) { return patch_args(patch) }
    }
    let mut args = Dict::new();
    args.insert("path", path_of(data));
    let edits = match data.get("edits") { Some(V::List(l)) => Some(l), _ => None };
    let parts: Vec<&Dict> = match edits { Some(l) => l.iter().filter_map(|e| e.dict()).collect(), None => vec![data] };
    args.insert("old_bytes", int(parts.iter().map(|p| sizes(p, OLD_KEYS)).sum()));
    args.insert("new_bytes", int(parts.iter().map(|p| sizes(p, NEW_KEYS)).sum()));
    if let Some(l) = edits { args.insert("edits", int(l.len() as i64)) }
    if matches!(data.get("replace_all"), Some(V::Bool(true))) { args.insert("replace_all", V::Bool(true)) }
    args
}

/// `length(data, names)`: the length of the first of `names` that is a string.
fn length(data: &Dict, names: &[&str]) -> V { opt_int(first_text(data, names).map(|t| len(t) as i64)) }

fn search_args(data: &Dict) -> Dict {
    let mut args = Dict::new();
    args.insert("pattern_chars", length(data, &["pattern", "query", "regex"]));
    args.insert("path", path_of(data));
    args.insert("glob_chars", length(data, &["glob", "include"]));
    args
}

fn agent_args(data: &Dict) -> Dict {
    let mut args = Dict::new();
    args.insert("description_chars", length(data, &["description"]));
    if let Some(V::Str(p)) = data.get("prompt") { args.insert("prompt_chars", int(len(p) as i64)) }
    if matches!(pick(data, &["run_in_background", "background"]), Some(V::Bool(true))) { args.insert("background", V::Bool(true)) }
    args
}

fn web_args(data: &Dict) -> Dict {
    let mut args = Dict::new();
    args.insert("query_chars", length(data, &["query", "search_term", "q"]));
    if let Some(V::Str(u)) = data.get("url") {
        let head: String = u.chars().take(SCAN).collect();  // only the start of an address is read
        let mut found = url::parts(&head);
        if u.chars().count() > SCAN {  // the authority must end inside what was read: else the "host" can be the user part
            let more: String = u.chars().take(SCAN + 1).collect();
            if url::parts(&more).map(|(n, _, _)| n) != found.as_ref().map(|(n, _, _)| n.clone()) { found = None }
        }
        if let Some((_, host, _)) = found.filter(|(_, h, _)| !h.is_empty()) {
            args.insert("host", s(keep(&host, RECORD_TEXT_MAX as usize)));
        }
    }
    args
}

fn key_args(data: &Dict) -> Dict {
    let mut keys = Dict::new();
    for (name, value) in data.iter().take(20) {
        let length = match value { V::Str(t) => len(t), _ => dumps_len(value) };
        let ok = matches(regex!(RE_KEY), name) && !secret(name);
        keys.insert(if ok { name.clone() } else { format!("[{} chars]", len(name)) }, int(length as i64));
    }
    let mut args = Dict::new();
    args.insert("keys", V::Dict(keys));
    args
}

fn summary(kind: &str, data: &Dict, response: Option<&V>) -> Dict {
    match kind {
        "shell" => shell_args(data), "read" => read_args(data, response), "write" => write_args(data), "edit" => edit_args(data),
        "search" => search_args(data),
        "list" => { let mut a = Dict::new(); a.insert("path", path_of(data)); a }
        "skill" => { let mut a = Dict::new(); if let Some(V::Str(t)) = data.get("args") { a.insert("args_chars", int(len(t) as i64)) } a }
        "agent" => agent_args(data), "web" => web_args(data),
        _ => key_args(data),
    }
}

// --- how a tool call ended -----------------------------------------------------------------

fn outcome(event: &Dict, agent: &str, failed: bool, kind: &str) -> Dict {
    let mut facts = Dict::new();
    if failed {
        facts.insert("ok", V::Bool(false));
        let error = pick(event, &["error", "toolError"]);
        let text = error.and_then(|v| v.str());
        if let Some(e) = text.filter(|e| !e.is_empty()) { facts.insert("error_chars", int(len(e) as i64)) }
        if let Some(e) = text.filter(|_| kind == "shell") {
            if let Some(first) = splitlines(crate::pystr::head(e, SCAN + 1)).first() {
                let l = chars(strip(first));
                if let Some(m) = regex!(r"Exit code:? (\d{1,9})\Z").match_at(&l, 0) {
                    facts.insert("exit", int(int_of(&group(&l, &m, 1).unwrap().iter().collect::<String>())));
                }
            }
        }
        if matches!(pick(event, &["is_interrupt", "isInterrupt"]), Some(V::Bool(true))) { facts.insert("interrupted", V::Bool(true)) }
        return facts;
    }
    let response = pick(event, &["tool_response", "toolResult"]);
    let mut code = None;
    match response {
        Some(V::Dict(r)) => {
            code = whole(pick(r, &["exit_code", "exitCode"]));
            if matches!(r.get("interrupted"), Some(V::Bool(true))) { facts.insert("interrupted", V::Bool(true)) }
            if matches!(r.get("timed_out"), Some(V::Bool(true))) { facts.insert("ok", V::Bool(false)) }
        }
        Some(V::Str(t)) if kind == "edit" => code = lookup::header_exit(t),
        _ => {}
    }
    if let Some(c) = code { facts.insert("exit", int(c)) }
    if !facts.contains("ok") {
        facts.insert("ok", match code { Some(c) => V::Bool(c == 0), None if agent == "claude" || agent == "antigravity" => V::Bool(true), None => V::Null });
    }
    facts
}

// --- the end of a transcript ---------------------------------------------------------------

fn tail_lines(path: Option<&V>, limit: i64, entire: bool) -> Result<Vec<Vec<u8>>, Abort> {
    let Some(path) = path.and_then(|v| v.str()) else { return Ok(vec![]) };
    let path = expand_user(path)?;
    if !isabs(&path) { return Ok(vec![]) }
    let bytes = fs_bytes(&path).ok_or(Abort)?;
    use rustix::fs::{fstat, openat, FileType, Mode, OFlags, CWD};
    let Ok(fd) = openat(CWD, crate::paths::as_os(&bytes), OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC, Mode::empty()) else { return Ok(vec![]) };
    let Ok(st) = fstat(&fd) else { return Ok(vec![]) };
    if !FileType::from_raw_mode(st.st_mode as _).is_file() || (entire && st.st_size as i64 > limit) { return Ok(vec![]) }
    let start = (st.st_size as i64 - limit).max(0) as u64;
    let mut data = vec![0u8; limit as usize];
    let Ok(n) = rustix::io::pread(&fd, &mut data, start) else { return Ok(vec![]) };
    data.truncate(n);
    if entire && (n as i64) < st.st_size as i64 { return Ok(vec![]) }
    let mut lines: Vec<&[u8]> = data.split(|&b| b == b'\n').collect();
    if start > 0 { lines.remove(0); }
    Ok(lines.into_iter().rev().filter(|l| l.iter().any(|b| !b" \t\n\r\x0b\x0c".contains(b))).map(|l| l.to_vec()).collect())
}

fn parsed(line: &[u8]) -> Result<Dict, Abort> {
    match loads(line, false) { Ok(V::Dict(d)) => Ok(d), Ok(_) | Err(JErr::Value) => Ok(Dict::new()), Err(JErr::Depth) => Err(Abort) }
}

fn has(line: &[u8], what: &[u8]) -> bool { line.windows(what.len()).any(|w| w == what) }
fn is_str(v: Option<&V>, what: &str) -> bool { v.and_then(|v| v.str()) == Some(what) }

fn transcript_facts(path: Option<&V>, agent: &str) -> Result<Dict, Abort> {
    let mut facts = Dict::new();
    if agent == "antigravity" { return agy_transcript_facts(path) }
    if agent != "claude" && agent != "codex" { return Ok(facts) }
    for line in tail_lines(path, RECORD_TAIL, false)? {
        if agent == "claude" {
            if has(&line, b"\"cost-state\"") && !facts.contains("tokens_out") {
                let entry = parsed(&line)?;
                let usage: Vec<&Dict> = match entry.get("modelUsage") { Some(V::Dict(m)) => m.iter().filter_map(|(_, u)| u.dict()).collect(), _ => vec![] };
                if is_str(entry.get("type"), "cost-state") && !usage.is_empty() {
                    let total = |keys: &[&str]| -> V {
                        let found: Vec<Option<i64>> = usage.iter().flat_map(|u| keys.iter().filter_map(move |k| u.get(k).filter(|v| !v.is_null())).map(|v| count(Some(v)))).collect();
                        if found.contains(&None) { return V::Null }
                        let sum: i128 = found.iter().map(|x| x.unwrap() as i128).sum();
                        if sum <= RECORD_BIG as i128 { int(sum as i64) } else { V::Null }
                    };
                    facts.insert("tokens_in", total(&["inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"]));
                    facts.insert("tokens_cached", total(&["cacheReadInputTokens"]));
                    facts.insert("tokens_out", total(&["outputTokens"]));
                    if let Some(n) = number(entry.get("totalCostUSD")) {
                        let f = match n { Num::I(i) => i as f64, Num::F(f) => f };
                        facts.insert("cost_usd", V::Float(round6(f)));
                    }
                }
            } else if has(&line, b"\"assistant\"") && !facts.contains("model") {
                let entry = parsed(&line)?;
                let model = entry.get("message").and_then(|m| m.dict()).and_then(|m| m.get("model"));
                if let Some(V::Str(m)) = model {
                    if is_str(entry.get("type"), "assistant") && !m.is_empty() && !m.starts_with('<') { facts.insert("model", opt(label(model))) }
                }
            }
        } else if has(&line, b"\"token_count\"") && !facts.contains("tokens_out") {
            let entry = parsed(&line)?;
            let payload = entry.get("payload").and_then(|p| p.dict());
            let info = payload.filter(|p| is_str(p.get("type"), "token_count")).and_then(|p| p.get("info")).and_then(|i| i.dict());
            if let Some(total) = info.and_then(|i| i.get("total_token_usage")).and_then(|t| t.dict()) {
                facts.insert("tokens_in", opt_int(count(total.get("input_tokens"))));
                facts.insert("tokens_cached", opt_int(count(total.get("cached_input_tokens"))));
                facts.insert("tokens_out", opt_int(count(total.get("output_tokens"))));
            }
        } else if has(&line, b"\"turn_context\"") && !facts.contains("model") {
            let entry = parsed(&line)?;
            if let Some(p) = entry.get("payload").and_then(|p| p.dict()) {
                if let Some(V::Str(m)) = p.get("model") {
                    if is_str(entry.get("type"), "turn_context") && !m.is_empty() { facts.insert("model", opt(label(p.get("model")))) }
                }
            }
        }
        if facts.contains("model") && facts.contains("tokens_out") { break }
    }
    Ok(facts)
}

fn agy_transcript_facts(path: Option<&V>) -> Result<Dict, Abort> {
    let mut facts = Dict::new();
    let mut totals: [Option<i64>; 3] = [Some(0); 3];
    let mut seen = false;
    const KEYS: [&str; 3] = ["input_tokens", "cache_read_tokens", "output_tokens"];
    const SUMS: [(usize, &[usize]); 3] = [(0, &[0, 1]), (1, &[1]), (2, &[2])];
    for line in tail_lines(path, RECORD_AGY_TRANSCRIPT, true)? {
        if !has(&line, b"\"input_tokens\"") && !has(&line, b"\"output_tokens\"") && !has(&line, b"\"cache_read_tokens\"") && !has(&line, b"\"model\"") { continue }
        let entry = parsed(&line)?;
        if !facts.contains("model") {
            if let Some(V::Str(m)) = entry.get("model") { if !m.is_empty() { facts.insert("model", opt(label(entry.get("model")))) } }
        }
        let counts: Vec<Option<&V>> = KEYS.iter().map(|k| entry.get(k).filter(|v| !v.is_null())).collect();
        if counts.iter().all(|c| c.is_none()) { continue }
        seen = true;
        for (total, keys) in SUMS {
            for &key in keys {
                if let (Some(v), Some(sum)) = (counts[key], totals[total]) {
                    totals[total] = count(Some(v)).and_then(|x| { let n = sum as i128 + x as i128; (n <= RECORD_BIG as i128).then_some(n as i64) });
                }
            }
        }
    }
    if seen {
        for (i, name) in ["tokens_in", "tokens_cached", "tokens_out"].iter().enumerate() { facts.insert(*name, opt_int(totals[i])) }
    }
    Ok(facts)
}

// --- the record ----------------------------------------------------------------------------

fn tool_record(event: &Dict, agent: &str, failed: bool, brain: &mut dyn FnMut() -> Result<Option<Brain>, Abort>) -> Result<Dict, Abort> {
    let tool = pick(event, &["tool_name", "toolName"]).and_then(|v| v.str()).filter(|t| !t.is_empty()).unwrap_or("unknown").to_string();
    let mut data = match pick(event, &["tool_input", "toolInput"]) { Some(V::Dict(d)) => d.clone(), _ => Dict::new() };
    let response = pick(event, &["tool_response", "toolResult"]);
    let mut kind = tool_class(&tool, agent);
    if let Some(patch) = if kind == "shell" { patch_of(&data) } else { None } {
        kind = "edit";
        data = Dict::new();
        data.insert("command", s(patch));
    }
    let tool_label = label(Some(&V::Str(tool.clone())));
    let mut fields = Dict::new();
    fields.insert("tool", opt(tool_label.clone()));
    fields.insert("tool_class", s(kind));
    fields.insert("tool_use_id", opt(ident(pick(event, &["tool_use_id", "toolUseId"]))));
    for (k, v) in outcome(event, agent, failed, kind).iter() { fields.insert(k.clone(), v.clone()) }
    fields.insert("duration_ms", opt_int(whole(pick(event, &["duration_ms", "durationMs"]))));
    if kind == "skill" { fields.insert("skill", opt(label(data.get("skill")))) }
    if kind == "agent" {
        let empty = Dict::new();
        let result = response.and_then(|r| r.dict()).unwrap_or(&empty);
        let sub_type = pick(&data, &["subagent_type"]).filter(|v| v.truthy()).or_else(|| pick(result, &["subagent_type", "agentType"]));
        fields.insert("subagent_type", opt(label(sub_type)));
        fields.insert("sub_id", opt(ident(pick(result, &["agentId", "subagent_id"]))));
        fields.insert("sub_model", opt(label(result.get("resolvedModel"))));
        fields.insert("sub_tokens", opt_int(whole(result.get("totalTokens"))));
        fields.insert("sub_tool_calls", opt_int(whole(pick(result, &["totalToolUseCount", "tool_calls"]))));
        fields.insert("sub_duration_ms", opt_int(whole(pick(result, &["totalDurationMs", "duration_ms"]))));
    }
    let mut args = Dict::new();
    for (k, v) in summary(kind, &data, response).iter() { if !v.is_null() { args.insert(k.clone(), v.clone()) } }
    if !args.is_empty() { fields.insert("args", V::Dict(args)) }
    if ["shell", "read", "search"].contains(&kind) {
        if let Some(mut found) = brain()? {
            let (lookups, code, lines) = match lookup::tool_events(event, &mut found, kind) {
                Ok(mut l) => {
                    l.truncate(RECORD_LOOKUPS as usize);
                    let (code, lines) = if l.len() == 1 { lookup::outcome(event) } else { (None, None) };
                    (l, code, lines)
                }
                Err(_) => (vec![], None, None),
            };
            let single = lookups.len() == 1;
            let mut out = Vec::new();
            for mut item in lookups {
                if kind != "shell" { item.insert("tool", opt(tool_label.clone())) }
                if let Some(V::Str(q)) = item.get("query") { let q = crate::redact::query(q, QUERY_MAX); item.insert("query", s(q)) }
                if let Some(V::List(p)) = item.get("paths") {
                    let p: Vec<V> = p.iter().take(RECORD_LOOKUPS as usize).map(|x| s(place(x.str().unwrap_or(""), RECORD_PATH_MAX as usize))).collect();
                    item.insert("paths", V::List(p));
                }
                if single {
                    if let Some(c) = whole(code.as_ref()) { item.insert("exit", int(c)) }
                    if let Some(n) = lines { if !is_str(item.get("kind"), "read") { item.insert("hits", int(n)) } }
                }
                out.push(V::Dict(item));
            }
            if !out.is_empty() { fields.insert("lookup", V::List(out)) }
        }
    }
    Ok(fields)
}

pub fn build(event: &Dict, machine: &str, brain: &mut dyn FnMut() -> Result<Option<Brain>, Abort>) -> Result<Option<Dict>, Abort> {
    let agent = agent_of(event);
    let converted;
    let event = if agent == "antigravity" {
        match antigravity_event(event) { Some(e) => { converted = e; &converted } None => return Ok(None) }
    } else { event };
    let Some(V::Str(name)) = pick(event, &["hook_event_name", "hookEventName"]) else { return Ok(None) };
    let folded = py_lower(&name.replace('_', ""));
    let Some(&(_, kind)) = EVENTS.iter().find(|(k, _)| *k == folded) else { return Ok(None) };
    let cwd = event.get("cwd");
    let mut record = Dict::new();
    record.insert("v", int(RECORD_V));
    record.insert("ts", s(stamp()));
    record.insert("machine", s(machine));
    record.insert("agent", s(agent));
    let session = ident(pick(event, &["session_id", "sessionId"])).unwrap_or_else(|| "unknown".into());
    record.insert("session", s(session.clone()));
    record.insert("event", s(kind));
    record.insert("cwd", opt(cwd.and_then(|v| v.str()).map(|c| place(c, RECORD_PATH_MAX as usize))));
    record.insert("repo", opt(repo_of(cwd)?));
    let mut fields = Dict::new();
    match kind {
        "session_start" => {
            fields.insert("source", opt(label(event.get("source"))));
            fields.insert("model", opt(label(event.get("model"))));
            let files = crate::instructions::found(agent, cwd)?;
            fields.insert("instructions", if files.is_empty() { V::Null } else { V::List(files) });
        }
        "session_end" | "turn_end" => {
            fields.insert("reason", opt(label(event.get("reason"))));
            fields.insert("model", opt(label(event.get("model"))));
            let facts = transcript_facts(pick(event, &["transcript_path", "transcriptPath"]), agent)?;
            for (k, v) in facts.iter() { if fields.get(k).is_none_or(|x| x.is_null()) { fields.insert(k.clone(), v.clone()) } }
        }
        "prompt" => {
            if let Some(V::Str(prompt)) = event.get("prompt") {
                // only the start can match: a sentinel where the text was cut keeps \Z from matching there
                let mut start: Vec<char> = prompt.chars().take(200).collect();
                if start.len() == 200 && len(prompt) > 200 { start.push('\0') }
                let command = regex!(RE_COMMAND).match_at(&start, 0).map(|m| group(&start, &m, 1).unwrap().iter().collect::<String>());
                fields.insert("prompt_chars", int(len(prompt) as i64));
                fields.insert("command", opt(command.map(|c| if token(&c) { format!("[{} chars]", len(&c)) } else { c })));
            }
            fields.insert("model", opt(label(event.get("model"))));
        }
        "tool" => {
            let failed = folded == "posttoolusefailure";
            for (k, v) in tool_record(event, agent, failed, brain)?.iter() { fields.insert(k.clone(), v.clone()) }
            fields.insert("model", opt(label(event.get("model"))));
        }
        _ => {
            fields.insert("agent_id", opt(ident(pick(event, &["agent_id", "subagentId"]))));
            fields.insert("agent_type", opt(label(pick(event, &["agent_type", "subagentType"]))));
            if kind == "subagent_stop" {
                let facts = transcript_facts(event.get("agent_transcript_path"), agent)?;
                fields.insert("model", facts.get("model").cloned().unwrap_or(V::Null));
            }
        }
    }
    let inside = if agent == "grok" {
        (event.get("subagentType").is_some_and(|v| v.truthy()) && kind != "subagent_start").then(|| session.clone())
    } else if kind != "subagent_start" && kind != "subagent_stop" { ident(event.get("agent_id")) } else { None };
    if let Some(inside) = inside.filter(|i| !i.is_empty()) {
        fields.insert("in_subagent", V::Bool(true));
        fields.insert("agent_id", s(inside));
    }
    if !fields.contains("agent_type") { fields.insert("agent_type", opt(label(pick(event, &["agent_type", "subagentType"])))) }
    for (k, v) in fields.iter() { if !v.is_null() { record.insert(k.clone(), v.clone()) } }
    Ok(Some(record))
}

fn line_of(record: &Dict) -> Option<Vec<u8>> {
    let mut text = String::new();
    dumps(&V::Dict(record.clone()), &mut text);
    text.push('\n');
    let line = utf8_replace(&text);
    (line.len() <= RECORD_LINE_MAX as usize).then_some(line)
}

pub fn encode(record: &Dict) -> Option<Vec<u8>> {
    let mut record = record.clone();
    for drop in [None, Some("lookup"), Some("args"), Some("instructions"), Some("cwd")] {
        if let Some(d) = drop {
            if !record.contains(d) { continue }
            record.remove(d);
            record.insert("cut", V::Bool(true));
        }
        if let Some(line) = line_of(&record) { return Some(line) }
    }
    let mut small = Dict::new();
    for k in ["v", "ts", "machine", "agent", "session", "event"] { if let Some(v) = record.get(k) { small.insert(k, v.clone()) } }
    small.insert("cut", V::Bool(true));
    line_of(&small)
}
