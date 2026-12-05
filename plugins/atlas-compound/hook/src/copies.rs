//! log_copies.py: which copy of atlas-compound logs an event, when an agent runs more than one.
//! Only Claude Code's copies elect one writer; every copy of the other agents writes.
//! `Err(Raise)` is where Python raises an exception that only `steps_aside` catches: the copy
//! then writes.
use crate::paths::{dirname, expanduser, isdir, join, os, realpath, R};
use crate::pyjson::{loads, Dict, V};
use crate::pyre::Regex;
use crate::pystr::{decode_utf8, py_cmp};
use crate::python::*;
use std::collections::HashMap;
use std::sync::OnceLock;

macro_rules! regex {
    ($pattern:expr) => {{ static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| Regex::new($pattern, false)) }};
}

fn chars(s: &str) -> Vec<char> { s.chars().collect() }
fn valid(version: &str) -> bool { regex!(RE_COPIES_VERSION).match_at(&chars(version), 0).is_some() }

/// `read()`: a regular file of at most COPIES_CAP bytes, opened without waiting.
fn read(path: &str) -> R<Option<Vec<u8>>> {
    use rustix::fs::{fstat, openat, FileType, Mode, OFlags, CWD};
    let bytes = os(path)?;
    let Ok(fd) = openat(CWD, crate::paths::as_os(&bytes), OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC, Mode::empty()) else { return Ok(None) };
    let st = fstat(&fd).map_err(|_| crate::paths::Raise)?;
    if !FileType::from_raw_mode(st.st_mode as _).is_file() || st.st_size as u64 > COPIES_CAP as u64 { return Ok(None) }
    // os.read(fd, CAP + 1): what one read call gives
    let mut data = vec![0u8; COPIES_CAP + 1];
    let Ok(got) = rustix::io::read(&fd, &mut data) else { return Err(crate::paths::Raise) };
    data.truncate(got);
    Ok(Some(data))
}

/// `load()`: a record file's JSON object, or None.
fn load(path: &str) -> R<Option<Dict>> {
    Ok(match read(path)? { Some(raw) => match loads(&raw, false) { Ok(V::Dict(d)) => Some(d), _ => None }, None => None })
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Part { Num(usize, String), Text(String) }

/// `version_key()`: the parts between `.`, `+` and `-`, a number by its value and before any word.
fn version_key(text: &str) -> Vec<Part> {
    text.split(['.', '+', '-']).map(|p| {
        if !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()) {
            let digits = p.trim_start_matches('0');
            Part::Num(digits.len(), digits.to_string())
        } else { Part::Text(p.to_string()) }
    }).collect()
}

fn folder(env: &str, default: &str) -> String {
    match std::env::var_os(env).map(|v| decode_utf8(std::os::unix::ffi::OsStrExt::as_bytes(v.as_os_str()), true)) {
        Some(v) if v.starts_with('/') => v,
        _ => expanduser(default),
    }
}

/// `manifest_version()`: a copy's version, from the first manifest it has.
fn manifest_version(plugin: &str) -> R<Option<String>> {
    for name in COPIES_MANIFESTS {
        if let Some(data) = load(&join(plugin, name))? {
            return Ok(match data.get("version") { Some(V::Str(v)) if valid(v) => Some(v.clone()), _ => None });
        }
    }
    Ok(None)
}

fn env_abs(name: &str) -> Option<String> {
    match std::env::var_os(name).map(|v| decode_utf8(std::os::unix::ffi::OsStrExt::as_bytes(v.as_os_str()), true)) {
        Some(p) if p.starts_with('/') => Some(p),
        _ => None,
    }
}

/// `claude_copies()`: the copies Claude Code's records show as installed and enabled for the
/// project; a record of a folder beside `me` stands for `me`.
fn claude_copies(event: &Dict, me: &str) -> R<Vec<(String, String)>> {
    let project = match env_abs("CLAUDE_PROJECT_DIR") {
        Some(p) => Some(p),
        None => match event.get("cwd") { Some(V::Str(c)) if c.starts_with('/') => Some(c.clone()), _ => None },
    };
    let home = folder("CLAUDE_CONFIG_DIR", "~/.claude");
    let Some(data) = load(&join(&join(&home, "plugins"), "installed_plugins.json"))? else { return Ok(vec![]) };
    let Some(V::Dict(plugins)) = data.get("plugins") else { return Ok(vec![]) };
    let mut found = Vec::new();
    for (key, items) in plugins.iter() {
        if key.split('@').next() != Some(COPIES_NAME) { continue }
        let V::List(items) = items else { continue };
        for entry in items.iter() {
            let Some(entry) = entry.dict() else { continue };
            if let Some(V::Str(path)) = entry.get("installPath") {
                if !path.starts_with('/') { continue }
                let mut real = realpath(path)?;
                // a folder beside this one is the same install, updated: this one runs
                if real != me && dirname(&real) == dirname(me) { real = me.to_string() }
                found.push((key.as_str(), entry, real));
            }
        }
    }
    // no copy in another folder: nothing to compare, no settings to read
    if found.iter().all(|(_, _, path)| path == me) { return Ok(vec![]) }
    let mut files = vec![join(&home, "settings.json")];
    if let Some(p) = &project { files.push(join(&join(p, ".claude"), "settings.json")); files.push(join(&join(p, ".claude"), "settings.local.json")) }
    let mut enabled: HashMap<String, bool> = HashMap::new();
    for path in files {
        if let Some(settings) = load(&path)? {
            if let Some(V::Dict(switches)) = settings.get("enabledPlugins") {
                for (k, v) in switches.iter() { if let V::Bool(b) = v { enabled.insert(k.clone(), *b); } }
            }
        }
    }
    let mut copies = Vec::new();
    for (key, entry, path) in found {
        if enabled.get(key) != Some(&true) { continue }
        if matches!(entry.get("scope"), Some(V::Str(s)) if s == "project" || s == "local") {
            let Some(p) = &project else { continue };
            let Some(V::Str(where_)) = entry.get("projectPath") else { continue };
            if realpath(where_)? != realpath(p)? { continue }
        }
        // what is there, not what the record says
        let version = if isdir(&path) { manifest_version(&path)? } else { None };
        if let Some(version) = version { copies.push((version, path)) }
    }
    Ok(copies)
}

/// `steps_aside()`: whether this copy leaves the event to another copy the agent runs: only in
/// Claude Code with CLAUDE_PROJECT_DIR set, only when the records show this copy too, and only
/// for a newer copy or one of the same version whose folder's real path sorts first.
pub fn steps_aside(event: &Dict, agent: &str, plugin: &str) -> bool {
    if !COPIES_ELECTS.contains(&agent) || env_abs("CLAUDE_PROJECT_DIR").is_none() { return false }
    let run = || -> R<bool> {
        let me = realpath(plugin)?;
        let Some(mine) = manifest_version(&me)? else { return Ok(false) };
        let copies = claude_copies(event, &me)?;
        // the records do not show this copy, yet it runs: it writes
        if !copies.iter().any(|(_, path)| *path == me) { return Ok(false) }
        let key = version_key(&mine);
        Ok(copies.iter().any(|(version, path)| *path != me && (version_key(version) > key || (version_key(version) == key && py_cmp(path, &me).is_lt()))))
    };
    run().unwrap_or(false)
}
