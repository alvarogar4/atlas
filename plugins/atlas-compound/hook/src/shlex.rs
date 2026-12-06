//! log_lookup.lex(): the shell words and operators of a command line, each with its kind, and
//! shlex.quote for shlex.join.

use crate::python::OPERATOR;

#[derive(Clone, Copy, PartialEq)]
pub enum Kind { Op, Word, Quoted }

pub struct Unclosed;

/// Every token, or Err where Python raises ValueError (no closing quotation, no escaped
/// character); with `partial`, the tokens before that place.
pub fn lex(c: &[char], partial: bool) -> Result<Vec<(String, Kind)>, Unclosed> {
    let mut found = vec![];
    match scan(c, &mut found) {
        Err(e) if !partial => Err(e),
        _ => Ok(found),
    }
}

fn scan(c: &[char], found: &mut Vec<(String, Kind)>) -> Result<(), Unclosed> {
    let n = c.len();
    // `last` is the character a plain word ended with so far, '\0' for none (Python's "").
    let (mut word, mut kind, mut i, mut last): (String, Option<Kind>, usize, char) = (String::new(), None, 0, '\0');
    while i < n {
        let ch = c[i];
        if ch == '\\' {
            if c.get(i + 1) == Some(&'\n') { i += 2; continue }
            if c.get(i + 1) == Some(&'\r') && c.get(i + 2) == Some(&'\n') { i += 3; continue }
            if i + 1 >= n { return Err(Unclosed) }
            word.push(c[i + 1]);
            kind = Some(Kind::Quoted);
            last = '\0';
            i += 2;
        } else if ch == '\'' || (ch == '$' && c.get(i + 1) == Some(&'\'')) {
            let ansi = ch == '$';
            i += if ansi { 2 } else { 1 };
            loop {
                if i >= n { return Err(Unclosed) }
                if c[i] == '\'' { break }
                if ansi && c[i] == '\\' && i + 1 < n {
                    if c[i + 1] != '\'' { word.push('\\') }
                    i += 1;
                }
                word.push(c[i]);
                i += 1;
            }
            kind = Some(Kind::Quoted);
            last = '\0';
            i += 1;
        } else if ch == '"' {
            i += 1;
            loop {
                if i >= n { return Err(Unclosed) }
                if c[i] == '"' { break }
                if c[i] == '\\' && i + 1 < n && "\"\\$`\n".contains(c[i + 1]) {
                    i += 1;
                    if c[i] == '\n' { i += 1; continue }
                }
                word.push(c[i]);
                i += 1;
            }
            kind = Some(Kind::Quoted);
            last = '\0';
            i += 1;
        } else if ch == ' ' || ch == '\t' || ch == '\r' {
            if let Some(k) = kind { found.push((std::mem::take(&mut word), k)) }
            kind = None;
            last = '\0';
            i += 1;
        } else if ch == '#' && kind.is_none() {
            i = c[i..].iter().position(|&x| x == '\n').map_or(n, |k| i + k);
        } else if OPERATOR.contains(ch) && !("&|".contains(ch) && (last == '<' || last == '>')) && !(ch == '&' && c.get(i + 1) == Some(&'>')) {
            if let Some(k) = kind { found.push((std::mem::take(&mut word), k)) }
            let mut end = i;
            while end < n && OPERATOR.contains(c[end]) { end += 1 }
            found.push((c[i..end].iter().collect(), Kind::Op));
            kind = None;
            last = '\0';
            i = end;
        } else {
            word.push(ch);
            kind = Some(kind.unwrap_or(Kind::Word));
            last = ch;
            i += 1;
        }
    }
    if let Some(k) = kind { found.push((word, k)) }
    Ok(())
}

/// `shlex.quote`.
pub fn quote(s: &str) -> String {
    if s.is_empty() { return "''".into() }
    if s.chars().all(|c| c.is_ascii_alphanumeric() || "_@%+=:,./-".contains(c)) { return s.to_string() }
    format!("'{}'", s.replace('\'', "'\"'\"'"))
}
