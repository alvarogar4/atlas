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

fn unsure() { crate::paths::UNSURE.store(true, std::sync::atomic::Ordering::SeqCst) }

/// `str.lower()` of ASCII text; any other text goes to Python (UNSURE).
pub fn py_lower(text: &str) -> String {
    if !text.is_ascii() { unsure() }
    text.to_ascii_lowercase()
}

/// `text.encode("utf-8", "replace")`.
pub fn utf8_replace(text: &str) -> Vec<u8> { text.as_bytes().to_vec() }

/// `len(text.encode("utf-8", "replace"))`.
pub fn size(text: &str) -> usize { text.len() }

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

/// `repr(text)`.
pub fn repr(text: &str) -> String {
    let quote = if text.contains('\'') && !text.contains('"') { '"' } else { '\'' };
    let mut out = String::with_capacity(text.len() + 2);
    out.push(quote);
    for c in text.chars() {
        let code = c as u32;
        if c == quote || c == '\\' { out.push('\\'); out.push(c) }
        else if c == '\t' { out.push_str("\\t") }
        else if c == '\n' { out.push_str("\\n") }
        else if c == '\r' { out.push_str("\\r") }
        else if code < 0x20 || code == 0x7f { out.push_str(&format!("\\x{:02x}", code)) }
        else if code < 0x7f { out.push(c) }
        else { unsure(); out.push(c) }  // str.isprintable() is Python's
    }
    out.push(quote);
    out
}

/// `int(digits)` for a run that `\d` matched.
pub fn int_of(digits: &str) -> i64 { digits.chars().fold(0i64, |n, c| n * 10 + c.to_digit(10).unwrap_or(0) as i64) }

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
