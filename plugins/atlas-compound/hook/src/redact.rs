//! log_redact.py: what the log may keep of a string. The rules themselves are in python.rs,
//! generated from log_redact.RULES; this file is the code around them, line for line.
use crate::pyre::{expand, group, Caps, Regex};
use crate::python::{BREAKS, INNER, MARK, MARKED, QUOTES, RE_LOCAL_NAME, RE_OTHER_HOME, RE_TILDE_USER, RULES, SCAN, TOKENS, USER_PART};
use std::sync::OnceLock;

pub enum Repl { Text(&'static str), Header, Word, Size }
pub enum Check { None, Mixed, Opaque, Needs(&'static str) }

type S = Vec<char>;

fn chars(s: &str) -> S { s.chars().collect() }

/// The values the checks get are runs of ASCII letters, digits and signs (what their rules match).
pub fn mixed(t: &[char]) -> bool { t.iter().any(|c| c.is_ascii_digit()) && t.iter().any(|c| c.is_ascii_alphabetic()) }

pub fn opaque(t: &[char]) -> bool {
    let run = |p: &[char]| p.len() >= 20 && p.iter().any(|c| c.is_ascii_digit()) && p.iter().any(|c| c.is_ascii_lowercase()) && p.iter().any(|c| c.is_ascii_uppercase());
    let parts: Vec<&[char]> = t.split(|&c| c == '/').collect();
    let projects: Vec<char> = "projects".chars().collect();
    // A folder in Claude Code's `projects/` named with a leading `-` is a path with `/` made `-`.
    parts.iter().enumerate().any(|(i, p)| if i > 0 && parts[i - 1] == projects.as_slice() && p.first() == Some(&'-') {
        p.split(|&c| c == '-').any(run)
    } else { run(p) })
}

fn header(text: &[char], m: &Caps) -> S {
    let g = |i| group(text, m, i).filter(|g: &&[char]| !g.is_empty());
    let quote = g(2).or(g(4)).or(g(6)).unwrap_or(&[]);
    let mut out: S = group(text, m, 1).unwrap_or(&[]).to_vec();
    out.extend_from_slice(quote);
    out.extend_from_slice(g(3).or(g(5)).or(g(7)).or(g(8)).unwrap_or(&[]));
    if !quote.is_empty() { out.push(' ') }
    out.extend(MARK.chars());
    out.extend_from_slice(quote);
    out
}

fn quoting(text: &[char]) -> Vec<char> {
    // '\0' stands for "no quote"
    let (mut inside, mut state, mut escapes, mut skip, mut last) = (Vec::with_capacity(text.len()), '\0', false, false, '\0');
    for &c in text {
        inside.push(state);
        if skip { skip = false }
        else if c == '\\' && (state != '\'' || escapes) { skip = true }
        else if state != '\0' { if c == state { state = '\0' } }
        else if QUOTES.contains(c) { state = c; escapes = last == '$' }
        last = c;
    }
    inside
}

fn starts(text: &[char], i: usize, what: &[char]) -> bool { text.len() >= i + what.len() && &text[i..i + what.len()] == what }

fn word_end(text: &[char], start: usize, outer: char, whole: bool) -> usize {
    let n = text.len();
    let (mut i, mut outer, mut quote, mut escapes, mut depth, mut closed): (usize, char, S, bool, usize, isize) = (start, outer, vec![], false, 0, -2);
    while i < n {
        let c = text[i];
        if !quote.is_empty() {
            if starts(text, i, &quote) { i += quote.len(); quote.clear() }
            else if outer != '\0' && c == outer { closed = i as isize; i += 1; quote.clear(); outer = '\0' }
            else { i += if c == '\\' && (quote != ['\''] || escapes || outer == '"') { 2 } else { 1 } }
        } else if c == '\\' {
            if outer == '"' && starts(text, i, &['\\', '"']) { quote = vec!['\\', '"'] }
            i += 2;
        } else if outer != '\0' && c == outer { closed = i as isize; i += 1; outer = '\0' }
        else if QUOTES.contains(c) { quote = vec![c]; escapes = i > start && text[i - 1] == '$'; i += 1 }
        else if c == '(' && (depth > 0 || i == start || text[i - 1] == '$') { depth += 1; i += 1 }
        else if c == ')' && depth > 0 { depth -= 1; i += 1 }
        else if BREAKS.contains(c) && depth == 0 && !(whole && outer != '\0') { break }
        else { i += 1 }
    }
    let i = i.min(n);
    if i as isize == closed + 1 { closed as usize } else { i }
}

struct Words { re: Regex, size: bool, needs: Option<Regex> }

fn is_marked() -> &'static Regex { static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| Regex::new(MARKED, false)) }
fn inner() -> &'static Regex { static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| Regex::new(INNER, false)) }

impl Words {
    fn apply(&self, text: S) -> S {
        let first = self.needs.as_ref().map(|n| n.search(&text, 0, false));
        if matches!(first, Some(None)) || self.re.search(&text, 0, false).is_none() { return text }
        let first_end = first.flatten().map(|c| c[0].unwrap().1);
        let inside = quoting(&text);
        let (mut out, mut last): (S, usize) = (Vec::new(), 0);
        for m in self.re.find_all(&text) {
            let (mstart, start) = m[0].unwrap();
            if mstart < last || start >= text.len() || first_end.is_some_and(|e| mstart < e) || is_marked().match_at(&text, start).is_some() { continue }
            let outer = inside[start];
            let whole = outer != '\0' && mstart >= 1 && text[mstart - 1] == outer && inside[mstart - 1] == '\0'
                && !inner().is_match(&text[(mstart - 1).saturating_sub(8)..mstart - 1]);
            let end = word_end(&text, start, outer, whole);
            if end > start {
                out.extend_from_slice(&text[last..start]);
                if self.size { out.extend(format!("[{} chars]", end - start).chars()) } else { out.extend(MARK.chars()) }
                last = end;
            }
        }
        out.extend_from_slice(&text[last..]);
        out
    }
}

enum Rule { Sub(Regex, &'static Repl, &'static Check), Words(Words) }

fn compiled() -> &'static Vec<Rule> {
    static C: OnceLock<Vec<Rule>> = OnceLock::new();
    C.get_or_init(|| RULES.iter().map(|(_, pattern, repl, check)| {
        let re = Regex::new(pattern, true);
        match repl {
            Repl::Word | Repl::Size => Rule::Words(Words { re, size: matches!(repl, Repl::Size), needs: match check { Check::Needs(p) => Some(Regex::new(p, false)), _ => None } }),
            _ => Rule::Sub(re, repl, check),
        }
    }).collect())
}

fn apply(rule: &Rule, text: S) -> S {
    match rule {
        Rule::Words(w) => w.apply(text),
        Rule::Sub(re, repl, check) => re.sub_with(&text, |m| {
            let whole = || group(&text, m, 0).unwrap().to_vec();
            if let Repl::Header = repl { return header(&text, m) }
            let Repl::Text(t) = repl else { unreachable!() };
            let checked = group(&text, m, re.groups).unwrap_or(&[]);
            let ok = match check { Check::Mixed => mixed(checked), Check::Opaque => opaque(checked), _ => true };
            if ok { expand(&text, m, t) } else { whole() }
        }),
    }
}

pub fn redact_chars(mut text: S) -> S {
    for rule in compiled() { text = apply(rule, text) }
    text
}

pub fn redact(text: &str) -> String { redact_chars(chars(text)).into_iter().collect() }

/// Whether a name holds a secret: a rule that knows a token by its shape finds one, or the user
/// part of an address.
pub fn token(text: &str) -> bool {
    let original = chars(text);
    let mut out = apply(&compiled()[USER_PART], original.clone());
    for rule in &compiled()[TOKENS..] { out = apply(rule, out) }
    out != original
}

pub fn secret(text: &str) -> bool { let c = chars(text); redact_chars(c.clone()) != c }

/// `keep(text, limit)` for a string.
pub fn keep(text: &str, limit: usize) -> String {
    let mut t = chars(text);
    let cut = t.len() > SCAN;
    if cut {
        t.truncate(SCAN);
        let k = t.iter().rposition(|&c| c == ' ' || c == '\n' || c == '\t').map_or(0, |k| k + 1);
        t.truncate(k);
    }
    let t = redact_chars(t);
    if cut || t.len() > limit {
        let mut out: String = t[..t.len().min(limit.saturating_sub(1))].iter().collect();
        out.push('…');
        out
    } else {
        t.into_iter().collect()
    }
}

/// `place(path, limit)`: a path from `~` under the home folder, with no user's name past it.
pub fn place(path: &str, limit: usize) -> String {
    let home = crate::paths::expanduser("~");
    let home = home.trim_end_matches('/');
    let mut path = path.to_string();
    if home.starts_with('/') && (path == home || path.starts_with(&format!("{home}/"))) {
        path = format!("~{}", &path[home.len()..]);
    } else if path.starts_with('~') && path != "~" && !path.starts_with("~/") {
        path = match path.find('/') { Some(i) => format!("~*{}", &path[i..]), None => "~*".to_string() };
    } else {
        let c = chars(&path);
        if let Some(m) = other_home().match_at(&c, 0) {
            let end = m[0].unwrap().1;
            path = format!("{}*{}", group(&c, &m, 1).unwrap().iter().collect::<String>(), c[end..].iter().collect::<String>());
        }
    }
    if home.starts_with('/') {
        let slug: String = format!("/{}", home.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>());
        let mut out = String::new();
        let mut i = 0;
        while let Some(k) = path[i..].find(&slug) {
            let found = i + k;
            let after = found + slug.len();
            out.push_str(&path[i..found]);
            out.push_str(if after == path.len() || path[after..].starts_with(['-', '/']) { "/~" } else { &slug });
            i = after;
        }
        out.push_str(&path[i..]);
        path = out;
    }
    keep(&path, limit)
}

/// One rule alone, for the parity probe.
pub fn apply_rule(index: usize, text: &str) -> String { apply(&compiled()[index], chars(text)).into_iter().collect() }

fn other_home() -> &'static Regex { static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| Regex::new(RE_OTHER_HOME, false)) }

/// `OTHER_HOME.search(text)`: a home folder, anyone's.
pub fn home_path(text: &str) -> bool { other_home().is_match(&chars(text)) }

/// `identity(text)`: no name of a user of this computer: the home folder as `~`, another home
/// folder with `*` for its name, the login name and the host name's first label, as words, `*`.
pub fn identity(text: &str) -> String {
    static TILDE: OnceLock<Regex> = OnceLock::new();
    static LOCAL: OnceLock<Regex> = OnceLock::new();
    let home = crate::paths::expanduser("~");
    let home = home.trim_end_matches('/');
    let mut text = text.to_string();
    if home.starts_with('/') {
        let mut out = String::new();
        let mut i = 0;
        while let Some(k) = text[i..].find(home) {
            let found = i + k;
            let after = found + home.len();
            out.push_str(&text[i..found]);
            let next = text[after..].chars().next();
            out.push_str(if next.is_none_or(|c| !(c.is_ascii_alphanumeric() || "_.-".contains(c))) { "~" } else { home });
            i = after;
        }
        out.push_str(&text[i..]);
        text = out;
    }
    let c = chars(&text);
    let c = other_home().sub_with(&c, |m| { let mut g = group(&c, m, 1).unwrap().to_vec(); g.push('*'); g });
    let mut c = TILDE.get_or_init(|| Regex::new(RE_TILDE_USER, false)).sub(&c, "~*");
    let host = crate::pystr::decode_utf8(rustix::system::uname().nodename().to_bytes(), true);
    let mut names = [crate::paths::login().unwrap_or_default(), host.split('.').next().unwrap_or("").to_string()];
    names.sort_by_key(|n| std::cmp::Reverse(n.chars().count()));  // stable, as Python's sorted
    for name in names {
        if LOCAL.get_or_init(|| Regex::new(RE_LOCAL_NAME, false)).match_at(&chars(&name), 0).is_none() { continue }
        let word = name.replace('.', "\\.").replace('-', "\\-");
        c = Regex::new(&format!("(?i)(?<![A-Za-z0-9_]){word}(?![A-Za-z0-9_])"), false).sub(&c, "*");
    }
    c.into_iter().collect()
}

/// `query(text, limit)`: a brain lookup's search phrase, keep() of identity(), cut first as keep() cuts.
pub fn query(text: &str, limit: usize) -> String {
    let mut t = chars(text);
    if t.len() > SCAN {
        t.truncate(SCAN);
        let k = t.iter().rposition(|&c| c == ' ' || c == '\n' || c == '\t').map_or(0, |k| k + 1);
        t.truncate(k);
        t.push('…');
    }
    keep(&identity(&t.into_iter().collect::<String>()), limit)
}
