//! parity-probe: the selftest's view into the native hook's parts, never installed. It reads one
//! JSON task per line on stdin and writes one JSON answer per line, every non-ASCII character
//! and every lone surrogate as a \u escape, so Python reads back exactly the string Rust made.
use atlas_log_hook::pyjson::{dumps_len, loads, str_of, Dict, Int, V};
use atlas_log_hook::pyre::Regex;
use atlas_log_hook::pystr::{float_repr, round6, surrogate_of};
use atlas_log_hook::{lookup, paths, record, redact, url};
use std::io::{BufRead, Write};

fn esc(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match surrogate_of(c) {
            Some(u) => out.push_str(&format!("\\u{u:04x}")),
            None if c == '"' || c == '\\' => { out.push('\\'); out.push(c) }
            None if (c as u32) < 0x20 || (c as u32) > 0x7e => {
                let mut b = [0u16; 2];
                for u in c.encode_utf16(&mut b) { out.push_str(&format!("\\u{:04x}", u)) }
            }
            None => out.push(c),
        }
    }
    out.push('"');
}

fn write(v: &V, out: &mut String) {
    match v {
        V::Str(s) => esc(s, out),
        V::List(l) => { out.push('['); for (i, x) in l.iter().enumerate() { if i > 0 { out.push(',') } write(x, out) } out.push(']') }
        V::Dict(d) => { out.push('{'); for (i, (k, x)) in d.iter().enumerate() { if i > 0 { out.push(',') } esc(k, out); out.push(':'); write(x, out) } out.push('}') }
        V::Float(f) => out.push_str(&float_repr(*f)),
        other => { let mut t = String::new(); atlas_log_hook::pyjson::dumps(other, &mut t); out.push_str(&t) }
    }
}

fn s(x: impl Into<String>) -> V { V::Str(x.into()) }
fn n(x: usize) -> V { V::Int(Int::Small(x as i64)) }
fn list<T>(items: impl IntoIterator<Item = T>, f: impl Fn(T) -> V) -> V { V::List(items.into_iter().map(f).collect()) }
fn text(d: &Dict, k: &str) -> String { d.get(k).and_then(|v| v.str()).unwrap_or("").to_string() }
fn spans(c: &atlas_log_hook::pyre::Caps) -> V { list(c.iter(), |g| g.map_or(V::Null, |(a, b)| list([a, b], n))) }

fn answer(task: &Dict) -> V {
    let op = text(task, "op");
    let t = text(task, "text");
    let chars: Vec<char> = t.chars().collect();
    match op.as_str() {
        "redact" => s(redact::redact(&t)),
        "rule" => {
            let i = match task.get("index") { Some(V::Int(Int::Small(i))) => *i as usize, _ => 0 };
            s(redact::apply_rule(i, &t))
        }
        "keep" => s(redact::keep(&t, match task.get("limit") { Some(V::Int(Int::Small(i))) => *i as usize, _ => 0 })),
        "secret" => V::Bool(redact::secret(&t)),
        "token" => V::Bool(redact::token(&t)),
        "regex" => {
            let re = Regex::new(&text(task, "pattern"), matches!(task.get("dotall"), Some(V::Bool(true))));
            match text(task, "mode").as_str() {
                "match" => re.match_at(&chars, 0).map_or(V::Null, |c| spans(&c)),
                "findall" => list(re.find_all(&chars), |c| spans(&c)),
                _ => s(re.sub(&chars, &text(task, "template")).into_iter().collect::<String>()),
            }
        }
        "words" => match lookup::words_for_probe(&t) { Ok(w) => list(w, |c| list(c, s)), Err(_) => s("ValueError") },
        "commands" => list(lookup::commands(&t), |c| list(c, s)),
        "programs" => { let (found, count) = record::programs_for_probe(&t); V::List(vec![list(found, s), V::Int(Int::Small(count))]) }
        "place" => s(redact::place(&t, match task.get("limit") { Some(V::Int(Int::Small(i))) => *i as usize, _ => 0 })),
        "query" => s(redact::query(&t, match task.get("limit") { Some(V::Int(Int::Small(i))) => *i as usize, _ => 0 })),
        "loads" => {
            let bytes: Vec<u8> = match task.get("bytes") { Some(V::List(l)) => l.iter().map(|b| match b { V::Int(Int::Small(x)) => *x as u8, _ => 0 }).collect(), _ => vec![] };
            match loads(&bytes, true) {
                Ok(v) => { let mut d = Dict::new(); d.insert("str", s(str_of(&v))); d.insert("len", n(dumps_len(&v))); V::Dict(d) }
                Err(e) => s(format!("{e:?}")),
            }
        }
        "lower" => s(atlas_log_hook::pystr::py_lower(&t)),
        "url" => url::host_and_path(&t).map_or(V::Null, |(h, p)| list([h, p], s)),
        "realpath" => paths::realpath(&t).map_or(s("raise"), s),
        "relpath" => paths::relpath(&t, &text(task, "start")).map_or(s("raise"), s),
        "normpath" => s(paths::normpath(&t)),
        "expanduser" => paths::expand_user(&t).map_or(s("raise"), s),
        "float" => {
            let x = match task.get("value") { Some(V::Float(f)) => *f, Some(V::Int(Int::Small(i))) => *i as f64, _ => 0.0 };
            list([float_repr(x), float_repr(round6(x))], s)
        }
        _ => V::Null,
    }
}

fn main() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().split(b'\n') {
        let line = line.unwrap();
        atlas_log_hook::pystr::reset_stand_ins();
        let task = match loads(&line, true) { Ok(V::Dict(d)) => d, _ => Dict::new() };
        let mut text = String::new();
        write(&answer(&task), &mut text);
        writeln!(out, "{text}").unwrap();
    }
}
