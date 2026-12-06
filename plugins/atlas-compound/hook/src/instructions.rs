//! log_instructions.py: the instruction files an agent loads by itself when a session starts.
//! `Err(Abort)` is where Python raises an exception nothing catches: the hook logs nothing.
use crate::paths::{dirname, expanduser, isdir, isfile, join, normpath, os, as_os, realpath};
use crate::pyjson::{Dict, Int, V};
use crate::pyre::{group, Regex};
use crate::pystr::decode_utf8;
use crate::python::*;
use crate::record::Abort;
use crate::redact::place;
use std::os::unix::ffi::OsStrExt;
use std::sync::OnceLock;

macro_rules! regex {
    ($pattern:expr) => {{ static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| Regex::new($pattern, false)) }};
}

type Found = Vec<(&'static str, String)>;

/// `checkout()`: (the checkout's root, the main checkout's root), or (None, None).
fn checkout(cwd: &str) -> Result<(Option<String>, Option<String>), Abort> {
    let mut folder = normpath(cwd);
    for _ in 0..INSTR_LEVELS {
        let marker = join(&folder, ".git");
        let bytes = os(&marker).map_err(|_| Abort)?;
        if let Ok(st) = rustix::fs::lstat(as_os(&bytes)) {
            let mut main = None;
            if rustix::fs::FileType::from_raw_mode(st.st_mode as _).is_file() {
                let pointer: Vec<char> = crate::record::read_text_head(&bytes).chars().collect();
                if let Some(m) = regex!(RE_INSTR_POINTER).match_at(&pointer, 0) {
                    let text: String = group(&pointer, &m, 1).unwrap_or(&[]).iter().collect();
                    main = Some(text.trim_end_matches(['/', '\\']).to_string());
                }
            }
            let main = main.filter(|m| !m.is_empty()).unwrap_or_else(|| folder.clone());
            return Ok((Some(folder), Some(main)));
        }
        let parent = dirname(&folder);
        if parent == folder { return Ok((None, None)) }
        folder = parent;
    }
    Ok((None, None))
}

/// `walk()`: the folders from `cwd` up to `stop` (up to / with None), the session's folder first.
fn walk(cwd: &str, stop: Option<&str>) -> Vec<String> {
    let mut folders = Vec::new();
    let mut folder = normpath(cwd);
    for _ in 0..INSTR_LEVELS {
        folders.push(folder.clone());
        let parent = dirname(&folder);
        if Some(folder.as_str()) == stop || parent == folder { break }
        folder = parent;
    }
    folders
}

/// `rules()`: the .md files of a rules folder, by name, with the folders below it to `depth` levels,
/// at most INSTR_FOLDERS folders listed in all.
fn rules(folder: &str, depth: usize) -> Vec<String> {
    let mut budget = INSTR_FOLDERS;
    walk_rules(folder, depth, &mut budget)
}

fn walk_rules(folder: &str, depth: usize, budget: &mut usize) -> Vec<String> {
    if *budget == 0 { return vec![] }
    *budget -= 1;
    let Ok(bytes) = os(folder) else { return vec![] };
    let Ok(dir) = std::fs::read_dir(as_os(&bytes)) else { return vec![] };
    let mut names: Vec<String> = dir.filter_map(|e| e.ok()).map(|e| decode_utf8(e.file_name().as_bytes(), true)).collect();
    names.sort_by(|a, b| crate::pystr::py_cmp(a, b));
    names.truncate(INSTR_LISTED);
    let mut found = Vec::new();
    for name in names {
        let path = join(folder, &name);
        if name.ends_with(".md") && isfile(&path) { found.push(path) } else if depth > 0 && isdir(&path) { found.extend(walk_rules(&path, depth - 1, budget)) }
    }
    found
}

fn tagged(kind: &'static str, paths: Vec<String>) -> Found { paths.into_iter().map(|p| (kind, p)).collect() }

fn claude(cwd: &str, home: &str) -> Result<Found, Abort> {
    let (root, main) = checkout(cwd)?;
    let mut found: Found = INSTR_MANAGED.iter().map(|p| ("managed", p.to_string())).collect();
    found.push(("user", join(&join(home, ".claude"), "CLAUDE.md")));
    found.extend(tagged("user-rule", rules(&join(&join(home, ".claude"), "rules"), INSTR_DEPTH)));
    let mut folders = walk(cwd, None);
    folders.reverse();
    let names = [("project", "CLAUDE.md"), ("project", ".claude/CLAUDE.md"), ("project-local", "CLAUDE.local.md")];
    let mut tree: Found = folders.iter().flat_map(|f| names.iter().map(move |(k, n)| (*k, join(f, n)))).collect();
    // the walk may pass the user's own CLAUDE.md: it does not count
    let user = join(&join(home, ".claude"), "CLAUDE.md");
    if !tree.iter().any(|(_, p)| *p != user && isfile(p)) {
        tree = folders.iter().flat_map(|f| [("project", join(f, "AGENTS.md")), ("project", join(f, ".claude/AGENTS.md"))]).collect();
    }
    found.extend(tree);
    let top = root.unwrap_or_else(|| normpath(cwd));
    found.extend(tagged("rule", rules(&join(&join(&top, ".claude"), "rules"), INSTR_DEPTH)));
    let slug: String = main.unwrap_or_else(|| normpath(cwd)).chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    found.push(("memory", join(&join(&join(&join(&join(home, ".claude"), "projects"), &slug), "memory"), "MEMORY.md")));
    Ok(found)
}

fn codex(cwd: &str, home: &str) -> Result<Found, Abort> {
    let (root, _) = checkout(cwd)?;
    let codex_home = match std::env::var_os("CODEX_HOME").map(|v| decode_utf8(v.as_bytes(), true)) {
        Some(v) if v.starts_with('/') => v,
        _ => join(home, ".codex"),
    };
    let first = |folder: &str| [join(folder, "AGENTS.override.md"), join(folder, "AGENTS.md")].into_iter().find(|p| isfile(p));
    let mut found: Found = first(&codex_home).map(|p| ("user", p)).into_iter().collect();
    let stop = root.unwrap_or_else(|| normpath(cwd));
    let mut folders = walk(cwd, Some(&stop));
    folders.reverse();
    found.extend(folders.iter().filter_map(|f| first(f).map(|p| ("project", p))));
    Ok(found)
}

fn grok(cwd: &str, _home: &str) -> Result<Found, Abort> {
    let (root, _) = checkout(cwd)?;
    let top = root.unwrap_or_else(|| normpath(cwd));
    let mut folders = walk(cwd, Some(&top));
    folders.reverse();
    let mut found = Found::new();
    for f in &folders {
        for name in ["AGENTS.md", "Agents.md", "AGENT.md", "CLAUDE.md", "Claude.md"] { found.push(("project", join(f, name))) }
        found.push(("project-local", join(f, "CLAUDE.local.md")));
        found.extend(tagged("rule", rules(&join(&join(f, ".grok"), "rules"), 0)));
    }
    found.extend(tagged("rule", rules(&join(&join(&top, ".claude"), "rules"), 0)));
    found.extend(tagged("rule", rules(&join(&join(&top, ".cursor"), "rules"), 0)));
    Ok(found)
}

fn antigravity(cwd: &str, home: &str) -> Result<Found, Abort> {
    let (root, _) = checkout(cwd)?;
    let gemini = join(home, ".gemini");
    let mut found = Found::new();
    for folder in [gemini.clone(), join(&gemini, "config")] {
        for name in ["AGENTS.md", "GEMINI.md"] { found.push(("user", join(&folder, name))) }
    }
    found.extend(tagged("user-rule", rules(&join(&join(&gemini, "config"), "rules"), 0)));
    let stop = root.unwrap_or_else(|| normpath(cwd));
    for f in walk(cwd, Some(&stop)) {
        for name in ["AGENTS.md", "GEMINI.md", ".agents/AGENTS.md", ".agents/GEMINI.md"] { found.push(("project", join(&f, name))) }
        found.extend(tagged("rule", rules(&join(&join(&f, ".agents"), "rules"), 0)));
        found.extend(tagged("rule", rules(&join(&join(&f, ".agent"), "rules"), 0)));
    }
    Ok(found)
}

/// bytes.strip(): Python's ASCII whitespace, vertical tab included.
fn strip(b: &[u8]) -> &[u8] {
    let space = |c: &u8| b" \t\n\r\x0b\x0c".contains(c);
    let start = b.iter().position(|c| !space(c)).unwrap_or(b.len());
    let end = b.iter().rposition(|c| !space(c)).map_or(start, |i| i + 1);
    &b[start..end.max(start)]
}

/// `conditional()`: whether a rule's front matter has `paths:`.
fn conditional(head: &[u8]) -> bool {
    let mut lines = head.split(|&b| b == b'\n');
    if lines.next().map(strip) != Some(b"---") { return false }
    for line in lines {
        if strip(line) == b"---" { return false }
        if let Some(i) = line.iter().position(|&b| b == b':') { if strip(&line[..i]) == b"paths" { return true } }
    }
    false
}

fn shown(path: &str, root: Option<&str>, home: &str) -> String {
    for (base, mark) in [(root, ""), (Some(home), "~/")] {
        let Some(base) = base.filter(|b| !b.is_empty() && *b != "/") else { continue };
        if let Some(rest) = path.strip_prefix(&format!("{}/", base.trim_end_matches('/'))) { return format!("{mark}{rest}") }
    }
    path.to_string()
}

/// `within()`: whether what `path` leads to is read: a file under the first of `roots` (the
/// checkout or the session's folder, then the home folder, each as written and as resolved) that
/// holds `path` as written; out of them, the file itself, with no link on its way.
fn within(path: &str, real: &str, roots: &[(String, String)]) -> bool {
    let path = normpath(path);
    for (written, resolved) in roots {
        if path.starts_with(&format!("{written}/")) { return real.starts_with(&format!("{resolved}/")) }
    }
    real == path
}

/// `found()`: the instruction files `agent` loads at the start of a session in `cwd`.
pub fn found(agent: &str, cwd: Option<&V>) -> Result<Vec<V>, Abort> {
    let Some(cwd) = cwd.and_then(|v| v.str()).filter(|c| c.starts_with('/')) else { return Ok(vec![]) };
    let lister: fn(&str, &str) -> Result<Found, Abort> = match agent {
        "claude" => claude, "codex" => codex, "grok" => grok, "antigravity" => antigravity,
        _ => return Ok(vec![]),
    };
    let home = expanduser("~");
    let (root, _) = checkout(cwd)?;
    let mut roots = Vec::new();
    for written in [root.clone().unwrap_or_else(|| normpath(cwd)), normpath(&home)] {
        let resolved = realpath(&written).map_err(|_| Abort)?;
        if written != "/" && resolved != "/" { roots.push((written, resolved)) }
    }
    let mut files = Vec::new();
    let mut seen: Vec<(u64, u64)> = Vec::new();
    use rustix::fs::{fstat, openat, FileType, Mode, OFlags, CWD};
    for (kind, path) in lister(cwd, &home)? {
        if files.len() >= INSTR_FILES { break }
        // The file a link leads to is found first, then opened without following a link.
        let real = realpath(&path).map_err(|_| Abort)?;
        let bytes = os(&real).map_err(|_| Abort)?;
        let Ok(fd) = openat(CWD, as_os(&bytes), OFlags::RDONLY | OFlags::NONBLOCK | OFlags::NOFOLLOW | OFlags::CLOEXEC, Mode::empty()) else { continue };
        let Ok(st) = fstat(&fd) else { continue };
        let id = (st.st_dev as u64, st.st_ino as u64);
        if !FileType::from_raw_mode(st.st_mode as _).is_file() || seen.contains(&id) { continue }
        let size = st.st_size as u64;
        let mut data = vec![0u8; if size <= INSTR_READ_MAX as u64 { INSTR_READ_MAX } else { 4096 }];
        let Ok(n) = rustix::io::read(&fd, &mut data) else { continue };
        data.truncate(n);
        if (kind == "rule" || kind == "user-rule") && agent == "claude" && conditional(&data[..data.len().min(4096)]) { continue }
        seen.push(id);
        let mut entry = Dict::new();
        entry.insert("kind", V::Str(kind.to_string()));
        entry.insert("path", V::Str(place(&shown(&normpath(&path), root.as_deref(), &home), INSTR_PATH_MAX)));
        // a link to some other file (a key named CLAUDE.md), or out of its folder: nothing of what it leads to
        if !real.ends_with(".md") || !within(&path, &real, &roots) { files.push(V::Dict(entry)); continue }
        entry.insert("bytes", V::Int(Int::Small(size as i64)));
        if size <= INSTR_READ_MAX as u64 && data.len() as u64 == size { entry.insert("sha", V::Str(crate::sha256::hex(&data)[..16].to_string())) }
        files.push(V::Dict(entry));
    }
    Ok(files)
}
