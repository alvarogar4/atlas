//! redact.py (skills/setup/tools): credentials out of a string. The rules themselves are in
//! python.rs, generated from redact.RULES; this file is the code around them, line for line.
use crate::pyre::{expand, group, Regex};
use crate::python::{NET, RE_LOCAL_NAME, RE_OTHER_HOME, RE_TILDE_USER, RULES, SCAN, TOKENS, USER_PART};
use std::sync::OnceLock;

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

struct Rule { re: Regex, repl: &'static str, check: &'static Check, needs: Option<Regex> }

fn compiled() -> &'static Vec<Rule> {
    static C: OnceLock<Vec<Rule>> = OnceLock::new();
    C.get_or_init(|| RULES.iter().map(|(_, pattern, repl, check)| Rule {
        re: Regex::new(pattern, true), repl: *repl, check,
        needs: match check { Check::Needs(p) => Some(Regex::new(p, false)), _ => None },
    }).collect())
}

fn apply(rule: &Rule, text: S) -> S {
    // A `needs` rule replaces only after the first place its program stands.
    let first_end = match &rule.needs {
        Some(needs) => match needs.search(&text, 0, false) { Some(c) => c[0].unwrap().1, None => return text },
        None => 0,
    };
    rule.re.sub_with(&text, |m| {
        let ok = match rule.check {
            Check::Mixed => mixed(group(&text, m, rule.re.groups).unwrap_or(&[])),
            Check::Opaque => opaque(group(&text, m, rule.re.groups).unwrap_or(&[])),
            Check::Needs(_) => m[0].unwrap().0 >= first_end,
            Check::None => true,
        };
        if ok { expand(&text, m, rule.repl) } else { group(&text, m, 0).unwrap().to_vec() }
    })
}

pub fn redact_chars(mut text: S, net: bool) -> S {
    let rules = compiled();
    for rule in if net { &rules[..] } else { &rules[..rules.len() - NET] } { text = apply(rule, text) }
    text
}

pub fn redact(text: &str, net: bool) -> String { redact_chars(chars(text), net).into_iter().collect() }

/// Whether a name holds a secret: a rule that knows a token by its shape finds one, or the user
/// part of an address.
pub fn token(text: &str) -> bool {
    let original = chars(text);
    let mut out = apply(&compiled()[USER_PART], original.clone());
    for rule in &compiled()[TOKENS..] { out = apply(rule, out) }
    out != original
}

pub fn secret(text: &str) -> bool { let c = chars(text); redact_chars(c.clone(), true) != c }

/// `keep(text, limit)` for a string.
pub fn keep(text: &str, limit: usize) -> String {
    let mut t = chars(text);
    let cut = t.len() > SCAN;
    if cut {
        t.truncate(SCAN);
        let k = t.iter().rposition(|&c| c == ' ' || c == '\n' || c == '\t').map_or(0, |k| k + 1);
        t.truncate(k);
    }
    let t = redact_chars(t, true);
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
