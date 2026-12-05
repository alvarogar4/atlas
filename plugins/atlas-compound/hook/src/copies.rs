//! log_copies.py: which copy of atlas-compound logs an event, when an agent runs more than one.
//! `Err(Raise)` is where Python raises an exception that only `steps_aside` catches: the copy
//! then writes.
use crate::paths::{dirname, expanduser, isdir, join, os, realpath, R};
use crate::pyjson::{loads, Dict, V};
use crate::pyre::{group, Regex};
use crate::pystr::{decode_utf8, is_space, py_cmp, splitlines};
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

fn claude_copies(event: &Dict, me: &str) -> R<Vec<(String, String)>> {
    let home = folder("CLAUDE_CONFIG_DIR", "~/.claude");
    let Some(data) = load(&join(&join(&home, "plugins"), "installed_plugins.json"))? else { return Ok(vec![]) };
    let Some(V::Dict(plugins)) = data.get("plugins") else { return Ok(vec![]) };
    let mut found = Vec::new();
    for (key, items) in plugins.iter() {
        let V::List(items) = items else { continue };
        if key.split('@').next() != Some(COPIES_NAME) { continue }
        for entry in items.iter().filter_map(|e| e.dict()) {
            if let Some(V::Str(path)) = entry.get("installPath") {
                if !path.starts_with('/') { continue }
                let real = realpath(path)?;
                // a folder beside this one is the same install, updated: one of them runs
                if real != me && dirname(&real) == dirname(me) { continue }
                found.push((key.as_str(), entry, real));
            }
        }
    }
    if found.iter().all(|(_, _, path)| path == me) { return Ok(vec![]) }
    let project = match std::env::var_os("CLAUDE_PROJECT_DIR").map(|v| decode_utf8(std::os::unix::ffi::OsStrExt::as_bytes(v.as_os_str()), true)) {
        Some(p) if p.starts_with('/') => Some(p),
        _ => match event.get("cwd") { Some(V::Str(c)) if c.starts_with('/') => Some(c.clone()), _ => None },
    };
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

fn codex_copies(_event: &Dict, me: &str) -> R<Vec<(String, String)>> {
    let home = folder("CODEX_HOME", "~/.codex");
    let Some(raw) = read(&join(&home, "config.toml"))? else { return Ok(vec![]) };
    let needle = format!("\"{COPIES_NAME}@");
    if !raw.windows(needle.len()).any(|w| w == needle.as_bytes()) { return Ok(vec![]) }
    let text = decode_utf8(&raw, false);
    let mut enabled: Vec<(String, bool)> = Vec::new();
    let mut table: Option<String> = None;
    for line in splitlines(&text) {
        let c = chars(line);
        if let Some(m) = regex!(RE_COPIES_TABLE).match_at(&c, 0) {
            table = Some(group(&c, &m, 1).unwrap_or(&[]).iter().collect());
        } else if line.trim_start_matches(is_space).starts_with('[') {
            table = None;
        } else if let Some(t) = &table {
            if let Some(m) = regex!(RE_COPIES_ENABLED).match_at(&c, 0) {
                let on = group(&c, &m, 1).unwrap_or(&[]).iter().collect::<String>() == "true";
                match enabled.iter_mut().find(|(k, _)| k == t) { Some(e) => e.1 = on, None => enabled.push((t.clone(), on)) }
            }
        }
    }
    let mut copies = Vec::new();
    for (key, on) in enabled {
        let (name, market) = key.split_once('@').unwrap_or((&key, ""));
        if !on || name != COPIES_NAME || market.is_empty() || market == "." || market == ".." || market.contains('/') || market.contains('\0') { continue }
        let cache = join(&join(&join(&join(&home, "plugins"), "cache"), market), COPIES_NAME);
        // Codex runs one version of a marketplace's plugin: this one
        if me.starts_with(&format!("{}/", realpath(&cache)?)) { continue }
        let Ok(bytes) = os(&cache) else { continue };
        let Ok(dir) = std::fs::read_dir(crate::paths::as_os(&bytes)) else { continue };
        let mut versions: Vec<String> = dir.filter_map(|e| e.ok()).map(|e| decode_utf8(std::os::unix::ffi::OsStrExt::as_bytes(e.file_name().as_os_str()), true)).collect();
        versions.sort_by(|a, b| py_cmp(a, b));
        let mut newest: Option<(String, String)> = None;
        for version in versions {
            let path = join(&cache, &version);
            if valid(&version) && isdir(&path) && newest.as_ref().is_none_or(|(v, _)| version_key(&version) > version_key(v)) {
                newest = Some((version, path));
            }
        }
        // which cached version Codex runs is not in its config: the newest is taken
        if let Some((version, path)) = newest { copies.push((version, realpath(&path)?)) }
    }
    Ok(copies)
}

fn agy_copies(event: &Dict, _me: &str) -> R<Vec<(String, String)>> {
    let mut places = vec![expanduser("~/.gemini/config/plugins")];
    let cwd = vec![event.get("cwd").cloned().unwrap_or(V::Null)];
    let workspaces = match event.get("workspacePaths") { Some(V::List(l)) => l, _ => &cwd };
    for w in workspaces.iter().take(COPIES_WORKSPACES) {
        if let V::Str(w) = w { if w.starts_with('/') { places.push(join(&join(w, ".agents"), "plugins")) } }
    }
    let mut copies = Vec::new();
    for place in places {
        let path = join(&place, COPIES_NAME);
        if !isdir(&path) { continue }
        if let Some(version) = manifest_version(&path)? { copies.push((version, realpath(&path)?)) }
    }
    Ok(copies)
}

/// `steps_aside()`: whether this copy leaves the event to another enabled copy, a newer one or
/// one of the same version whose folder's real path sorts first.
pub fn steps_aside(event: &Dict, agent: &str, plugin: &str) -> bool {
    let run = || -> R<bool> {
        let me = realpath(plugin)?;
        let Some(mine) = manifest_version(&me)? else { return Ok(false) };
        let copies = match agent {
            "claude" | "grok" => claude_copies(event, &me)?,
            "codex" => codex_copies(event, &me)?,
            "antigravity" => agy_copies(event, &me)?,
            _ => return Ok(false),
        };
        let key = version_key(&mine);
        Ok(copies.iter().any(|(version, path)| *path != me && (version_key(version) > key || (version_key(version) == key && py_cmp(path, &me).is_lt()))))
    };
    run().unwrap_or(false)
}
