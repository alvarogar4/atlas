//! Python's answers about characters and strings: the tables come from the reference Python
//! (gen_tables.py), the helpers follow the str methods the hook's modules call.
//!
//! A string here is a Rust String. Python strings can also hold lone surrogates (a `\ud800` in
//! the event's JSON, an undecodable byte in a file name). Those are written as code points of a
//! block of an unassigned plane (`surrogate_base`), which every table says nothing about, as for
//! a surrogate; they turn back into what Python makes of a surrogate where text becomes bytes.
use crate::tables::*;
use std::sync::atomic::{AtomicU32, Ordering};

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

static BASE: AtomicU32 = AtomicU32::new(0x40000);

/// The first of the 2,048 code points that stand for U+D800..U+DFFF.
pub fn surrogate_base() -> u32 { BASE.load(Ordering::Relaxed) }
pub fn set_surrogate_base(base: u32) { BASE.store(base, Ordering::Relaxed) }
/// Every block a stand-in may use: planes 4 to 13, which Unicode has not assigned.
pub fn candidate_bases() -> impl Iterator<Item = u32> { (0x40000u32..0xE0000).step_by(0x800) }
pub fn stand_in(surrogate: u32) -> char { char::from_u32(surrogate_base() + (surrogate - 0xD800)).unwrap() }
/// The surrogate a character stands for, when it is a stand-in.
pub fn surrogate_of(c: char) -> Option<u32> {
    let (c, base) = (c as u32, surrogate_base());
    (c >= base && c < base + 0x800).then(|| 0xD800 + (c - base))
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

/// The digits of a positive finite double rounded to `n` significant digits (ties to even, on
/// the exact value), and the power of ten of the first one.
fn significant(x: f64, n: usize) -> (Vec<u8>, i32) {
    let exact = format!("{:.800e}", x); // a double has at most 767 significant digits: this is exact
    let (mantissa, exp) = exact.split_once('e').unwrap();
    let mut exp: i32 = exp.parse().unwrap();
    let all: Vec<u8> = mantissa.bytes().filter(|b| *b != b'.').map(|b| b - b'0').collect();
    let mut digits = all[..n].to_vec();
    let next = all[n];
    let beyond = all[n + 1..].iter().any(|&d| d != 0);
    if next > 5 || (next == 5 && (beyond || digits[n - 1] % 2 == 1)) {
        let mut i = n;
        loop {
            if i == 0 { digits.insert(0, 1); digits.pop(); exp += 1; break }
            i -= 1;
            if digits[i] == 9 { digits[i] = 0 } else { digits[i] += 1; break }
        }
    }
    (digits, exp)
}

/// `float.__repr__`: the shortest digits that read back as the same double (the closest of them).
pub fn float_repr(x: f64) -> String {
    if x.is_nan() { return "nan".into() }
    if x.is_infinite() { return if x > 0.0 { "inf".into() } else { "-inf".into() } }
    if x == 0.0 { return if x.is_sign_negative() { "-0.0".into() } else { "0.0".into() } }
    let (digits, exp) = (1..=17).map(|n| significant(x.abs(), n)).find(|(d, e)| {
        let text = format!("{}e{}", d.iter().map(|d| (b'0' + d) as char).collect::<String>(), e - d.len() as i32 + 1);
        text.parse::<f64>().ok() == Some(x.abs())
    }).unwrap();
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
