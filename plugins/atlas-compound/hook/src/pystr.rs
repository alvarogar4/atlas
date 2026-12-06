//! Python's answers about characters and strings, for the str methods the hook's modules call.
//! The patterns both hooks share are compiled with re.ASCII, so the regex engine's classes are
//! ASCII; strip() and splitlines() keep Python's own sets, written out below.
//!
//! A string here is a Rust String. Python strings can also hold lone surrogates (an undecodable
//! byte in a file name): text that would hold one sets UNSURE, and the event goes to Python.

/// What `\w`, `\s` and `\d` match under re.ASCII.
pub fn is_word(c: char) -> bool { c.is_ascii_alphanumeric() || c == '_' }
pub fn is_space(c: char) -> bool { matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0b' | '\x0c') }
pub fn is_decimal(c: char) -> bool { c.is_ascii_digit() }
/// What IGNORECASE folds by under re.ASCII.
pub fn lower(c: char) -> char { c.to_ascii_lowercase() }
pub fn is_cased(c: char) -> bool { c.is_ascii_alphabetic() }
/// str.isspace(): the characters str.strip() drops.
pub fn is_str_space(c: char) -> bool {
    matches!(c as u32, 0x09..=0x0d | 0x1c..=0x20 | 0x85 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000)
}
/// The characters str.splitlines() splits at.
pub fn is_linebreak(c: char) -> bool { matches!(c as u32, 0x0a..=0x0d | 0x1c..=0x1e | 0x85 | 0x2028 | 0x2029) }

pub fn unsure() { crate::paths::UNSURE.store(true, std::sync::atomic::Ordering::SeqCst) }

/// `bytes.decode("utf-8", "replace")`; with `escape` ("surrogateescape", a bad byte becomes a
/// lone surrogate) a bad byte sets UNSURE instead.
pub fn decode_utf8(bytes: &[u8], escape: bool) -> String {
    if escape && std::str::from_utf8(bytes).is_err() { unsure() }
    String::from_utf8_lossy(bytes).into_owned()
}

/// A Python str as the bytes of a file name (os.fsencode): None when Python raises (a NUL).
pub fn fs_bytes(text: &str) -> Option<Vec<u8>> { if text.contains('\0') { None } else { Some(text.as_bytes().to_vec()) } }

// --- str methods ---------------------------------------------------------------------------------

pub fn len(text: &str) -> usize { text.chars().count() }

/// `text[:n]`.
pub fn head(text: &str, n: usize) -> &str {
    match text.char_indices().nth(n) { Some((i, _)) => &text[..i], None => text }
}

pub fn strip(text: &str) -> &str { text.trim_matches(is_str_space) }

/// `len(text.splitlines())`, and the first line.
pub fn splitlines(text: &str) -> Vec<&str> {
    let mut lines = Vec::new();
    let mut start = 0;
    let mut it = text.char_indices().peekable();
    while let Some((i, c)) = it.next() {
        if is_linebreak(c) {
            lines.push(&text[start..i]);
            let mut end = i + c.len_utf8();
            if c == '\r' { if let Some(&(j, '\n')) = it.peek() { it.next(); end = j + 1 } }
            start = end;
        }
    }
    if start < text.len() { lines.push(&text[start..]) }
    lines
}

/// `int(digits)` for a run that `\d` matched.
pub fn int_of(digits: &str) -> i64 { digits.chars().fold(0i64, |n, c| n * 10 + c.to_digit(10).unwrap_or(0) as i64) }
