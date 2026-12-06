//! log_lookup.py: brain lookups in a tool call. `Err(Raise)` is where Python raises inside
//! tool_events, which the record's caller turns into "no lookups".
use crate::paths::{basename, exists, expand_user, isabs, isfile, join, realpath, relpath, Raise, R};
use crate::pyjson::{str_of, Dict, V};
use crate::pyre::{group, Regex};
use crate::pystr::{int_of, py_lower, splitlines};
use crate::python::{CHECKS, FILE_KEYS, HEADER_EXIT, LOOKUP_SCAN, READERS, SEARCHERS};
use crate::shlex::{self, Kind};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex { cell.get_or_init(|| Regex::new(pattern, false)) }
fn chars(s: &str) -> Vec<char> { s.chars().collect() }

pub struct Brain { pub root: String, qmd: String, obsidian: String, vaults: HashSet<String>, left: i64 }

impl Brain {
    pub fn new(path: &str, qmd: &str, obsidian: &str) -> R<Brain> {
        let root = realpath(path)?;
        let vaults = [basename(&root).to_string(), basename(path.trim_end_matches('/')).to_string()].into_iter().collect();
        Ok(Brain { root, qmd: qmd.into(), obsidian: obsidian.into(), vaults, left: CHECKS })
    }

    fn inside(&self, p: &str) -> bool { p.starts_with(&format!("{}/", self.root)) }

    /// `rel(path, cwd, guess)`; `cwd` is None when the event gave a folder that is not a string.
    pub fn rel(&mut self, path: &str, cwd: Option<&str>, guess: bool) -> R<Option<String>> {
        if self.left <= 0 { return Ok(None) }
        self.left -= 1;
        if let Some(rest) = path.strip_prefix("qmd://") {
            let tail = rest.split_once('/').map_or("", |(_, t)| t);
            let inside = realpath(&join(&self.root, tail))?;
            return Ok(if self.inside(&inside) && isfile(&inside) { Some(relpath(&inside, &self.root)?) } else { None });
        }
        let cwd = cwd.ok_or(Raise)?;
        let full = realpath(&join(cwd, &expand_user(path)?))?;
        if full == self.root || self.inside(&full) { return Ok(Some(relpath(&full, &self.root)?)) }
        if guess && !path.is_empty() && !isabs(path) && !path.starts_with('~') && !path.starts_with("..") && !exists(&join(cwd, path)) {
            let inside = realpath(&join(&self.root, path))?;
            if self.inside(&inside) && exists(&inside) { return Ok(Some(relpath(&inside, &self.root)?)) }
        }
        Ok(None)
    }
}

/// `lex(command, partial)`: the shell words and operators of a command line; Err where Python raises.
fn lex(command: &str, partial: bool) -> Result<Vec<(String, Kind)>, shlex::Unclosed> {
    let mut c = chars(command);
    if c.len() > LOOKUP_SCAN {
        c.truncate(LOOKUP_SCAN);
        let k = c.iter().rposition(|&x| x == ' ').map_or(0, |k| k + 1);
        c.truncate(k);
    }
    shlex::lex(&c, partial)
}

/// `words(command)`: the simple commands, for the lookups; none for a heredoc or a here-string.
fn words(command: &str) -> Result<Vec<Vec<String>>, shlex::Unclosed> {
    if command.contains("<<") { return Ok(vec![]) }
    commands_of(command, false)
}

/// `commands(command)`: the simple commands before the first `<<`, read up to an unclosed quote.
pub fn commands(command: &str) -> Vec<Vec<String>> { commands_of(command, true).unwrap_or_default() }

/// `commands(command, partial)`: a `(` starts a command of its own; the words of `((..))` and
/// `name=(..)` dropped; an operator inside `[[ .. ]]` a word; the reading stops at a `case`.
fn commands_of(command: &str, partial: bool) -> Result<Vec<Vec<String>>, shlex::Unclosed> {
    let head = command.find("<<").map_or(command, |i| &command[..i]);
    // `current` and `outer` are indices into `found`, which keeps the commands in the order they
    // start; `live` is false for the words after a subshell, which Python keeps out of `found`
    let (mut found, mut live, mut current, mut outer, mut skip, mut test): (Vec<Vec<String>>, Vec<bool>, usize, Vec<usize>, i64, bool) =
        (vec![vec![]], vec![true], 0, vec![], 0, false);
    for (token, kind) in lex(head, partial)? {
        if kind == Kind::Word && token == "case" {
            if skip == 0 { found[current].push(token) }
            break;
        }
        if kind != Kind::Op || test {
            if kind == Kind::Word { test = token == "[[" || (test && token != "]]") }
            if skip == 0 { found[current].push(token) }
            continue;
        }
        let t = chars(&token);
        for (i, &c) in t.iter().enumerate() {
            if skip > 0 {
                skip += match c { '(' => 1, ')' => -1, _ => 0 };
            } else if c == '(' && (t.get(i + 1) == Some(&'(') || found[current].last().is_some_and(|w| w.ends_with('='))) {
                skip = 1;
            } else if c == '(' {
                outer.push(current);
                found.push(vec![]);
                live.push(true);
                current = found.len() - 1;
            } else if c == ')' && !outer.is_empty() {
                current = outer.pop().unwrap();
                if found[current].is_empty() {
                    found.push(vec![]);
                    live.push(false);
                    current = found.len() - 1;
                }
            } else {
                found.push(vec![]);
                live.push(true);
                current = found.len() - 1;
            }
        }
    }
    Ok(found.into_iter().zip(live).filter(|(argv, live)| *live && !argv.is_empty()).map(|(argv, _)| argv).collect())
}

const TAKES: &[&str] = &["-e", "-f", "-g", "-m", "-A", "-B", "-C", "-t", "--glob", "--type"];

fn first_operand<'a>(args: &'a [String], takes: &[&str]) -> (Option<&'a String>, &'a [String]) {
    let mut skip = false;
    for (i, a) in args.iter().enumerate() {
        if skip { skip = false; continue }
        if (a == "-e" || a == "--regexp") && i + 1 < args.len() { return (Some(&args[i + 1]), &args[i + 2..]) }
        if a.starts_with('-') { skip = takes.contains(&a.as_str()); continue }
        return (Some(a), &args[i + 1..]);
    }
    (None, &[])
}

fn item(kind: &str, tool: &str) -> Dict { let mut d = Dict::new(); d.insert("kind", V::Str(kind.into())); d.insert("tool", V::Str(tool.into())); d }
fn list(paths: Vec<String>) -> V { V::List(paths.into_iter().map(V::Str).collect()) }

static ASSIGN: OnceLock<Regex> = OnceLock::new();
static VARIABLE: OnceLock<Regex> = OnceLock::new();
static LINE_NO: OnceLock<Regex> = OnceLock::new();

pub fn shell_events(command: &str, cwd: Option<String>, brain: &mut Brain) -> R<Vec<Dict>> {
    let mut events = vec![];
    let mut here = cwd;
    let mut folders: HashMap<Option<String>, bool> = HashMap::new();
    let commands = match words(command) { Ok(c) => c, Err(_) => return Ok(events) };
    for argv in commands {
        let skip = argv.iter().take_while(|a| re(&ASSIGN, r"^\w+=").match_at(&chars(a), 0).is_some()).count();
        let argv = &argv[skip..];
        if argv.is_empty() { continue }
        let mut name = basename(&argv[0]).to_string();
        let mut args = &argv[1..];
        if name == "cd" && !args.is_empty() {
            here = Some(join(here.as_deref().ok_or(Raise)?, &expand_user(&args[0])?));
            continue;
        }
        let mut in_brain = |brain: &mut Brain, here: &Option<String>| -> R<bool> {
            if let Some(&known) = folders.get(here) { return Ok(known) }
            let found = brain.rel(here.as_deref().ok_or(Raise)?, Some("/"), false)?.is_some();
            folders.insert(here.clone(), found);
            Ok(found)
        };
        let is_qmd = (!brain.qmd.is_empty() && argv[0] == brain.qmd)
            || ((name == "qmd" || re(&VARIABLE, r"^\$\{?\w+\}?$").match_at(&chars(&argv[0]), 0).is_some()) && in_brain(brain, &here)?);
        if is_qmd && !args.is_empty() && ["query", "search", "vsearch", "get"].contains(&args[0].as_str()) {
            let sub = args[0].as_str();
            let (operand, _) = first_operand(&args[1..], &["-n", "-c", "--format", "--collection", "--min-score"]);
            if sub == "get" {
                let path = match operand {
                    Some(o) if !o.is_empty() && !o.starts_with('#') => {
                        let stripped: String = re(&LINE_NO, r":\d+\Z").sub(&chars(o), "").into_iter().collect();
                        brain.rel(&stripped, here.as_deref(), true)?
                    }
                    _ => None,
                };
                if let Some(p) = path.filter(|p| !p.is_empty()) { let mut e = item("read", "qmd"); e.insert("paths", list(vec![p])); events.push(e) }
                continue;
            }
            let rest = &args[1..];
            let mut named: Vec<&str> = (0..rest.len().saturating_sub(1)).filter(|&i| rest[i] == "-c" || rest[i] == "--collection").map(|i| rest[i + 1].as_str()).collect();
            named.extend(rest.iter().filter_map(|a| a.strip_prefix("--collection=")));
            if named.is_empty() || named.iter().any(|c| !brain.vaults.contains(*c)) { continue }
            let mut e = item(if sub == "search" { "qmd_search" } else { "qmd_query" }, "qmd");
            e.insert("query", V::Str(operand.map_or(String::new(), |o| o.replace("\\n", "\n"))));
            events.push(e);
            continue;
        }
        if (!brain.obsidian.is_empty() && argv[0] == brain.obsidian) || py_lower(&name) == "obsidian" {
            let sub = args.iter().find(|a| !a.contains('=') && !a.starts_with('-')).map_or("", |s| s.as_str());
            let mut opts: HashMap<&str, &str> = HashMap::new();
            for a in args.iter().filter(|a| a.contains('=')) { let (k, v) = a.split_once('=').unwrap(); opts.insert(k, v); }
            if !opts.get("vault").is_some_and(|v| brain.vaults.contains(*v)) { continue }
            if ["search", "search:context", "backlinks", "links", "tags", "tag", "read", "files", "outline"].contains(&sub) {
                let mut e = item(if sub == "read" { "read" } else { "obsidian" }, &format!("obsidian {sub}"));
                let nonempty = |k: &str| opts.get(k).copied().filter(|v| !v.is_empty());
                if let Some(q) = nonempty("query").or(nonempty("name")) { e.insert("query", V::Str(q.into())) }
                let path = if let Some(p) = nonempty("path") { brain.rel(p, here.as_deref(), true)? }
                    else if let Some(f) = nonempty("file") {
                        let f = if f.ends_with(".md") { f.to_string() } else { format!("{f}.md") };
                        let root = brain.root.clone();
                        brain.rel(&f, Some(&root), true)?
                    } else { None };
                if let Some(p) = path.filter(|p| !p.is_empty()) { e.insert("paths", list(vec![p])) }
                events.push(e);
            }
            continue;
        }
        if name == "git" && args.first().map(|a| a.as_str()) == Some("grep") { name = "grep".into(); args = &args[1..] }
        if SEARCHERS.contains(&name.as_str()) {
            let (mut pattern, rest) = first_operand(args, TAKES);
            let targets: Vec<&String> = if name == "find" || name == "fd" {
                let names: Vec<&String> = (0..args.len().saturating_sub(1)).filter(|&i| ["-name", "-iname", "-path"].contains(&args[i].as_str())).map(|i| &args[i + 1]).collect();
                let t = if name == "find" { args.iter().filter(|a| !a.starts_with('-')).take(1).collect() } else { rest.iter().collect() };
                pattern = if let Some(n) = names.first() { Some(*n) } else if name == "fd" { pattern } else { None };
                t
            } else { rest.iter().collect() };
            let touched = if targets.is_empty() { in_brain(brain, &here)? } else {
                let mut any = false;
                for t in targets { if brain.rel(t, here.as_deref(), false)?.is_some() { any = true; break } }
                any
            };
            if let Some(p) = pattern.filter(|p| touched && !p.is_empty()) { let mut e = item("grep", &name); e.insert("query", V::Str(p.clone())); events.push(e) }
            continue;
        }
        if READERS.contains(&name.as_str()) {
            if args.iter().any(|a| a.starts_with('>') || a == "-i" || a == "--in-place") { continue }
            let mut paths = vec![];
            for a in args.iter().filter(|a| a.ends_with(".md") && !a.starts_with('-')) {
                if let Some(p) = brain.rel(a, here.as_deref(), true)?.filter(|p| !p.is_empty()) { paths.push(p) }
            }
            if !paths.is_empty() { let mut e = item("read", &name); e.insert("paths", list(paths)); events.push(e) }
        }
    }
    Ok(events)
}

fn or<'a>(d: &'a Dict, keys: &[&str]) -> Option<&'a V> { keys.iter().filter_map(|k| d.get(k)).find(|v| v.truthy()) }

/// `shlex.join(str(c) for c in command)`.
pub fn joined(parts: &[V]) -> String { parts.iter().map(|p| shlex::quote(&str_of(p))).collect::<Vec<_>>().join(" ") }

pub fn tool_events(event: &Dict, brain: &mut Brain, kind: &str) -> R<Vec<Dict>> {
    let empty = Dict::new();
    let data = match or(event, &["tool_input", "toolInput"]) { None => &empty, Some(V::Dict(d)) => d, Some(_) => return Ok(vec![]) };
    let event_cwd = match event.get("cwd").filter(|v| v.truthy()) { Some(V::Str(s)) => Some(s.clone()), Some(_) => None, None => Some(crate::paths::getcwd()?) };
    brain.left = CHECKS;
    if kind == "shell" {
        let command = match or(data, &["command", "cmd"]) {
            None => String::new(),
            Some(V::Str(s)) => s.clone(),
            Some(V::List(l)) => joined(l),
            Some(_) => return Err(Raise),
        };
        let cwd = match or(data, &["cwd", "workdir"]) { Some(V::Str(s)) => Some(s.clone()), Some(_) => None, None => event_cwd };
        return shell_events(&command, cwd, brain);
    }
    if kind == "read" {
        let path = match FILE_KEYS.iter().filter_map(|k| data.get(k)).find(|v| v.truthy()) { None => String::new(), Some(V::Str(s)) => s.clone(), Some(_) => return Err(Raise) };
        let found = brain.rel(&path, event_cwd.as_deref(), true)?;
        return Ok(match found {
            Some(p) if !p.is_empty() && p.ends_with(".md") => {
                let tool = or(event, &["tool_name", "toolName"]).map_or(String::new(), str_of);
                let mut e = item("read", &tool);
                e.insert("paths", list(vec![p]));
                vec![e]
            }
            _ => vec![],
        });
    }
    if kind == "search" {
        let where_ = match data.get("path").filter(|v| v.truthy()) { Some(V::Str(s)) => s.clone(), Some(_) => return Err(Raise), None => event_cwd.clone().ok_or(Raise)? };
        if brain.rel(&where_, event_cwd.as_deref(), false)?.is_none() { return Ok(vec![]) }
        let tool = or(event, &["tool_name", "toolName"]).map_or(String::new(), str_of);
        let mut e = item("grep", &tool);
        let query = data.get("pattern").filter(|v| v.truthy()).or_else(|| data.get("query").filter(|v| v.truthy()));
        e.insert("query", V::Str(query.map_or(String::new(), str_of)));
        return Ok(vec![e]);
    }
    Ok(vec![])
}

static EXIT: OnceLock<Regex> = OnceLock::new();

pub fn header_exit(response: &str) -> Option<i64> {
    let head: String = response.chars().take(400).collect();
    let (head, _) = head.split_once("\nOutput:")?;
    let h = chars(head);
    let m = re(&EXIT, HEADER_EXIT).search(&h, 0, false)?;
    Some(int_of(&group(&h, &m, 1)?.iter().collect::<String>()))
}

/// (exit code as the event gives it, number of output lines).
pub fn outcome(event: &Dict) -> (Option<V>, Option<i64>) {
    let response = match event.get("tool_response") { Some(v) if !v.is_null() => Some(v), _ => event.get("toolResult") };
    let Some(V::Dict(r)) = response else { return (None, None) };
    let get = |a: &str, b: &str| r.get(a).or_else(|| r.get(b)).cloned();
    let mut code = get("exit_code", "exitCode");
    if r.get("returnCodeInterpretation").and_then(|v| v.str()) == Some("No matches found") { code = Some(V::Int(crate::pyjson::Int::Small(1))) }
    let out = get("stdout", "output");
    let text = match &out {
        Some(V::List(items)) => {
            let bytes: Option<Vec<u8>> = items.iter().map(|b| match b {
                V::Bool(x) => Some(*x as u8),
                V::Int(crate::pyjson::Int::Small(n)) if (0..256).contains(n) => Some(*n as u8),
                _ => None,
            }).collect();
            bytes.map(|b| crate::pystr::decode_utf8(&b, false))
        }
        Some(V::Str(s)) => Some(s.clone()),
        _ => None,
    };
    (code, text.map(|t| splitlines(&t).len() as i64))
}

/// words(), for the parity probe.
pub fn words_for_probe(command: &str) -> Result<Vec<Vec<String>>, shlex::Unclosed> { words(command) }
