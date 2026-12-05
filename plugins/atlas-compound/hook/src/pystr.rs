//! Python's answers about characters and strings: the tables come from the reference Python
//! (gen_tables.py), the helpers follow the str methods the hook's modules call.
//!
//! A string here is a Rust String. Python strings can also hold lone surrogates (a `\\ud800` in
//! the event's JSON, an undecodable byte in a file name). Each is written as a stand-in, a code
//! point every table says nothing about, as for a surrogate (see `Registry`); it turns back into
//! what Python makes of a surrogate where text becomes bytes.
use crate::tables::*;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

fn within(table: &[(u32, u32)], c: u32) -> bool {
    table.binary_search_by(|&(a, b)| if b < c { std::cmp::Ordering::Less } else if a > c { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal }).is_ok()
}

fn mapped(table: &[(u32, u32)], c: char) -> char {
    match table.binary_search_by(|&(a, _)| a.cmp(&(c as u32))) {
        Ok(i) => char::from_u32(table[i].1).unwrap_or(c),
        Err(_) => c,
    }
}

pub fn is_word(c: char) -> bool { within(WORD, c as u32) }
pub fn is_space(c: char) -> bool { within(SPACE, c as u32) }
pub fn is_digit(c: char) -> bool { within(DIGIT, c as u32) }
pub fn is_alpha(c: char) -> bool { within(ALPHA, c as u32) }
pub fn is_lower(c: char) -> bool { within(LOWER, c as u32) }
pub fn is_upper(c: char) -> bool { within(UPPER, c as u32) }
pub fn is_printable(c: char) -> bool { within(PRINTABLE, c as u32) }
pub fn is_linebreak(c: char) -> bool { within(LINEBREAK, c as u32) }
/// The value of a decimal digit (what `\d` matches), or None.
pub fn decimal(c: char) -> Option<u32> {
    let c = c as u32;
    let i = DECIMAL.partition_point(|&(_, b, _)| b < c);
    DECIMAL.get(i).filter(|&&(a, _, _)| a <= c).map(|&(a, _, v)| v + (c - a))
}
pub fn is_decimal(c: char) -> bool { decimal(c).is_some() }
/// `_sre.unicode_tolower` and the first character of `str.upper()`: what IGNORECASE folds by.
pub fn lower(c: char) -> char { mapped(TOLOWER, c) }
pub fn upper(c: char) -> char { mapped(TOUPPER, c) }
pub fn is_cased(c: char) -> bool { lower(c) != c || upper(c) != c }
pub fn fixes(c: char) -> &'static [u32] {
    match FIXES.binary_search_by(|&(a, _)| a.cmp(&(c as u32))) { Ok(i) => FIXES[i].1, Err(_) => &[] }
}

// --- lone surrogates ---------------------------------------------------------------------------

/// Which character stands for which surrogate. A stand-in is a code point no table says anything
/// about (planes 4 to 13, unassigned, and the private-use planes 15 and 16), as for a surrogate,
/// and one that no text the hook has read holds: the event, the config and every name the file
/// system gave are noted before a stand-in is picked, from the top of plane 16 down.
struct Registry { used: HashSet<u32>, by_surrogate: HashMap<u32, char>, by_char: HashMap<char, u32>, next: u32 }

static REGISTRY: Mutex<Option<Registry>> = Mutex::new(None);
const FIRST: u32 = 0x40000; // nothing below holds a stand-in

fn candidate(c: u32) -> bool { (FIRST..0xE0000).contains(&c) || (0xF0000..=0x10FFFF).contains(&c) }

fn with<T>(f: impl FnOnce(&mut Registry) -> T) -> T {
    let mut guard = REGISTRY.lock().unwrap_or_else(|e| e.into_inner());
    f(guard.get_or_insert_with(|| Registry { used: HashSet::new(), by_surrogate: HashMap::new(), by_char: HashMap::new(), next: 0x10FFFF }))
}

/// Forget every stand-in: for the parity probe, whose tasks are each one hook run.
pub fn reset_stand_ins() { *REGISTRY.lock().unwrap_or_else(|e| e.into_inner()) = None }

/// Characters a text holds that a stand-in must not be.
pub fn note(codes: impl IntoIterator<Item = u32>) {
    let codes: Vec<u32> = codes.into_iter().filter(|&c| candidate(c)).collect();
    if !codes.is_empty() { with(|r| r.used.extend(codes)) }
}

/// The stand-in of a surrogate, or None when every candidate is taken.
pub fn try_stand_in(surrogate: u32) -> Option<char> {
    with(|r| {
        if let Some(&c) = r.by_surrogate.get(&surrogate) { return Some(c) }
        while r.next >= FIRST {
            let c = r.next;
            r.next -= 1;
            if candidate(c) && !r.used.contains(&c) {
                let ch = char::from_u32(c)?;
                r.by_surrogate.insert(surrogate, ch);
                r.by_char.insert(ch, surrogate);
                return Some(ch);
            }
        }
        None
    })
}

pub fn stand_in(surrogate: u32) -> char { try_stand_in(surrogate).unwrap_or('\u{FFFD}') }

/// The surrogate a character stands for, when it is a stand-in.
pub fn surrogate_of(c: char) -> Option<u32> {
    if (c as u32) < FIRST { return None }
    with(|r| r.by_char.get(&c).copied())
}

/// How Python orders two strings: code point by code point, a stand-in as the surrogate it stands for.
pub fn py_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let code = |c: char| surrogate_of(c).unwrap_or(c as u32);
    a.chars().map(code).cmp(b.chars().map(code))
}

/// `str.lower()`: the full mapping, and a capital sigma made final where Python makes it final.
pub fn py_lower(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let ignorable = |c: char| within(CASE_IGNORABLE, c as u32);
    let cased = |c: char| within(CASED, c as u32);
    let mut out = String::with_capacity(text.len());
    for (i, &c) in chars.iter().enumerate() {
        if c == '\u{3a3}' {
            let mut j = i;
            let mut before = None;
            while j > 0 { j -= 1; if !ignorable(chars[j]) { before = Some(chars[j]); break } }
            let mut last = before.is_some_and(cased);
            if last && i + 1 < chars.len() {
                last = match chars[i + 1..].iter().find(|&&x| !ignorable(x)) { None => true, Some(&x) => !cased(x) };
            }
            out.push(if last { '\u{3c2}' } else { '\u{3c3}' });
            continue;
        }
        match LOWER_FULL.binary_search_by(|&(a, _)| a.cmp(&(c as u32))) { Ok(k) => out.push_str(LOWER_FULL[k].1), Err(_) => out.push(c) }
    }
    out
}

/// `text.encode("utf-8", "replace")`: a surrogate becomes `?`.
pub fn utf8_replace(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len());
    for c in text.chars() {
        if surrogate_of(c).is_some() { out.push(b'?') } else { let mut b = [0; 4]; out.extend_from_slice(c.encode_utf8(&mut b).as_bytes()) }
    }
    out
}

/// `len(text.encode("utf-8", "replace"))`.
pub fn size(text: &str) -> usize { text.chars().map(|c| if surrogate_of(c).is_some() { 1 } else { c.len_utf8() }).sum() }

/// `bytes.decode("utf-8", "replace")`, or with "surrogateescape" (a bad byte becomes U+DC80+byte).
pub fn decode_utf8(bytes: &[u8], escape: bool) -> String {
    let mut out = String::with_capacity(bytes.len());
    for chunk in bytes.utf8_chunks() {
        out.push_str(chunk.valid());
        if escape {
            for &b in chunk.invalid() { out.push(stand_in(0xDC00 + b as u32)) }
        } else if !chunk.invalid().is_empty() {
            out.push('\u{FFFD}');
        }
    }
    out
}

/// A Python str as the bytes of a file name (os.fsencode): None when Python raises (a NUL, a
/// surrogate that surrogateescape cannot map back).
pub fn fs_bytes(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len());
    for c in text.chars() {
        if c == '\0' { return None }
        match surrogate_of(c) {
            Some(s) if (0xDC80..=0xDCFF).contains(&s) => out.push((s - 0xDC00) as u8),
            Some(_) => return None,
            None => { let mut b = [0; 4]; out.extend_from_slice(c.encode_utf8(&mut b).as_bytes()) }
        }
    }
    Some(out)
}

// --- str methods ---------------------------------------------------------------------------------

pub fn len(text: &str) -> usize { text.chars().count() }

/// `text[:n]`.
pub fn head(text: &str, n: usize) -> &str {
    match text.char_indices().nth(n) { Some((i, _)) => &text[..i], None => text }
}

pub fn strip(text: &str) -> &str { text.trim_matches(is_space) }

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

/// `repr(text)`.
pub fn repr(text: &str) -> String {
    let quote = if text.contains('\'') && !text.contains('"') { '"' } else { '\'' };
    let mut out = String::with_capacity(text.len() + 2);
    out.push(quote);
    for c in text.chars() {
        let code = surrogate_of(c).unwrap_or(c as u32);
        if c == quote || c == '\\' { out.push('\\'); out.push(c) }
        else if c == '\t' { out.push_str("\\t") }
        else if c == '\n' { out.push_str("\\n") }
        else if c == '\r' { out.push_str("\\r") }
        else if code < 0x20 || code == 0x7f { out.push_str(&format!("\\x{:02x}", code)) }
        else if code < 0x7f { out.push(c) }
        else if surrogate_of(c).is_none() && is_printable(c) { out.push(c) }
        else if code <= 0xff { out.push_str(&format!("\\x{:02x}", code)) }
        else if code <= 0xffff { out.push_str(&format!("\\u{:04x}", code)) }
        else { out.push_str(&format!("\\U{:08x}", code)) }
    }
    out.push(quote);
    out
}

/// `int(digits)` for a run that `\d` matched.
pub fn int_of(digits: &str) -> i64 { digits.chars().fold(0i64, |n, c| n * 10 + decimal(c).unwrap_or(0) as i64) }

/// `float.__repr__`: the shortest digits that read back as the same double and, of those, the
/// closest to it. Rust's shortest digits give the length; the correctly rounded digits of that
/// length are Python's when they read back, else their neighbour on the other side of the value
/// (the rounding interval of a power of two is wider above than below).
pub fn float_repr(x: f64) -> String {
    if x.is_nan() { return "nan".into() }
    if x.is_infinite() { return if x > 0.0 { "inf".into() } else { "-inf".into() } }
    if x == 0.0 { return if x.is_sign_negative() { "-0.0".into() } else { "0.0".into() } }
    let a = x.abs();
    let shortest = format!("{a:e}");
    let n = shortest.split('e').next().unwrap().chars().filter(|c| c.is_ascii_digit()).count();
    let split = |t: &str| -> (Vec<u8>, i32) {
        let (m, e) = t.split_once('e').unwrap();
        (m.bytes().filter(|b| b.is_ascii_digit()).map(|b| b - b'0').collect(), e.parse().unwrap())
    };
    let value = |d: &[u8], e: i32| -> f64 {
        format!("{}e{}", d.iter().map(|d| (b'0' + d) as char).collect::<String>(), e - d.len() as i32 + 1).parse().unwrap()
    };
    let (mut digits, mut exp) = split(&format!("{:.*e}", n - 1, a));
    if value(&digits, exp) != a {
        let up = value(&digits, exp) < a;
        let mut i = digits.len();
        loop {
            i -= 1;
            if up {
                if digits[i] == 9 { digits[i] = 0; if i == 0 { digits.insert(0, 1); digits.pop(); exp += 1; break } } else { digits[i] += 1; break }
            } else if digits[i] == 0 { digits[i] = 9 } else {
                digits[i] -= 1;
                if i == 0 && digits[0] == 0 { digits.remove(0); digits.push(9); exp -= 1 }
                break;
            }
        }
        if value(&digits, exp) != a { (digits, exp) = split(&shortest) }
    }
    let mut digits: String = digits.iter().map(|d| (b'0' + d) as char).collect();
    while digits.len() > 1 && digits.ends_with('0') { digits.pop(); }
    let point = exp + 1; // value = 0.DIGITS * 10^point
    let mut out = String::from(if x < 0.0 { "-" } else { "" });
    if point > -4 && point <= 16 {
        if point <= 0 {
            out.push_str("0.");
            out.push_str(&"0".repeat((-point) as usize));
            out.push_str(&digits);
        } else if point as usize >= digits.len() {
            out.push_str(&digits);
            out.push_str(&"0".repeat(point as usize - digits.len()));
            out.push_str(".0");
        } else {
            out.push_str(&digits[..point as usize]);
            out.push('.');
            out.push_str(&digits[point as usize..]);
        }
    } else {
        out.push_str(&digits[..1]);
        if digits.len() > 1 { out.push('.'); out.push_str(&digits[1..]); }
        out.push_str(&format!("e{}{:02}", if exp < 0 { '-' } else { '+' }, exp.abs()));
    }
    out
}

/// `round(x, 6)` for a finite float: the correctly rounded decimal (ties to even), read back.
pub fn round6(x: f64) -> f64 {
    let exact = format!("{:.1100}", x); // every finite double is exact in this many places
    let neg = exact.starts_with('-');
    let body = exact.trim_start_matches('-');
    let (int, frac) = body.split_once('.').unwrap();
    let (keep, rest) = frac.split_at(6);
    let mut digits: Vec<u8> = int.bytes().chain(keep.bytes()).map(|b| b - b'0').collect();
    let first = rest.as_bytes()[0] - b'0';
    let beyond = rest[1..].bytes().any(|b| b != b'0');
    let up = first > 5 || (first == 5 && (beyond || digits.last().map_or(false, |d| d % 2 == 1)));
    if up {
        let mut i = digits.len();
        loop {
            if i == 0 { digits.insert(0, 1); break }
            i -= 1;
            if digits[i] == 9 { digits[i] = 0 } else { digits[i] += 1; break }
        }
    }
    let n = digits.len();
    let text: String = digits[..n - 6].iter().map(|d| (b'0' + d) as char).collect::<String>() + "."
        + &digits[n - 6..].iter().map(|d| (b'0' + d) as char).collect::<String>();
    let value: f64 = text.parse().unwrap();
    if neg { -value } else { value }
}
