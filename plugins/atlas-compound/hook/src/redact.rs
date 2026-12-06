//! redact.py (skills/setup/tools): credentials out of a string. The rules themselves are in
//! python.rs, generated from redact.RULES; this file is the code around them, line for line.
use crate::pyre::{expand, group, Regex};
use crate::python::{NET, RULES, SCAN};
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

/// One rule alone, for the parity probe.
pub fn apply_rule(index: usize, text: &str) -> String { apply(&compiled()[index], chars(text)).into_iter().collect() }
