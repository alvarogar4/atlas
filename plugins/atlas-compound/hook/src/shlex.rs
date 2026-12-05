//! The part of Python's shlex the lookup parser uses: shlex.shlex(command, posix=True,
//! punctuation_chars=";&|()\n") with whitespace " \t\r", whitespace_split and no comments, and
//! shlex.join.

const PUNCT: &str = ";&|()\n";
const SPACE: &str = " \t\r";

#[derive(Clone, Copy, PartialEq)]
enum St { Space, Word, Punct, Quote(char), Escape, Eof }

pub struct Unclosed;

/// Every token, or Err where Python raises ValueError (no closing quotation, no escaped character).
pub fn tokens(text: &[char]) -> Result<Vec<String>, Unclosed> {
    let mut out = vec![];
    scan(text, &mut out)?;
    Ok(out)
}

/// The tokens before the place where Python raises ValueError, or every token.
pub fn tokens_partial(text: &[char]) -> Vec<String> {
    let mut out = vec![];
    let _ = scan(text, &mut out);
    out
}

fn scan(text: &[char], out: &mut Vec<String>) -> Result<(), Unclosed> {
    let (mut i, mut state, mut pushback): (usize, St, Vec<char>) = (0, St::Space, vec![]);
    loop {
        let mut quoted = false;
        let mut escaped_state = St::Word;
        let mut token = String::new();
        loop {
            let next = if let Some(c) = pushback.pop() { Some(c) } else if i < text.len() { i += 1; Some(text[i - 1]) } else { None };
            match state {
                St::Eof => { token.clear(); break }
                St::Space => match next {
                    None => { state = St::Eof; break }
                    Some(c) if SPACE.contains(c) => { if !token.is_empty() || quoted { break } }
                    Some('\\') => { escaped_state = St::Word; state = St::Escape }
                    Some(c) if PUNCT.contains(c) => { token.push(c); state = St::Punct }
                    Some(c) if c == '\'' || c == '"' => state = St::Quote(c),
                    Some(c) => { token.push(c); state = St::Word }
                },
                St::Quote(q) => {
                    quoted = true;
                    match next {
                        None => return Err(Unclosed),
                        Some(c) if c == q => state = St::Word,
                        Some('\\') if q == '"' => { escaped_state = state; state = St::Escape }
                        Some(c) => token.push(c),
                    }
                }
                St::Escape => match next {
                    None => return Err(Unclosed),
                    Some(c) => {
                        if let St::Quote(q) = escaped_state { if c != '\\' && c != q { token.push('\\') } }
                        token.push(c);
                        state = escaped_state;
                    }
                },
                St::Word | St::Punct => match next {
                    None => { state = St::Eof; break }
                    Some(c) if SPACE.contains(c) => { state = St::Space; if !token.is_empty() || quoted { break } }
                    Some(c) if state == St::Punct => {
                        if PUNCT.contains(c) { token.push(c) } else { pushback.push(c); state = St::Space; break }
                    }
                    Some(c) if c == '\'' || c == '"' => state = St::Quote(c),
                    Some('\\') => { escaped_state = St::Word; state = St::Escape }
                    Some(c) if !PUNCT.contains(c) => token.push(c),
                    Some(c) => { pushback.push(c); state = St::Space; if !token.is_empty() || quoted { break } }
                },
            }
        }
        if !quoted && token.is_empty() { return Ok(()) }
        out.push(token);
    }
}

/// `shlex.quote`.
pub fn quote(s: &str) -> String {
    if s.is_empty() { return "''".into() }
    if s.chars().all(|c| c.is_ascii_alphanumeric() || "_@%+=:,./-".contains(c)) { return s.to_string() }
    format!("'{}'", s.replace('\'', "'\"'\"'"))
}
