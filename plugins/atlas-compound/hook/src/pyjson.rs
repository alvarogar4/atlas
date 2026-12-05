//! JSON as Python's json module reads and writes it: `json.loads` on bytes (the encoding told
//! from the first bytes, surrogates passed through, NaN and Infinity read, integers of any size
//! up to 4,300 digits, nesting up to the interpreter's recursion limit, the last of two equal
//! keys wins in the first one's place), `json.dumps` of a record, the length of `json.dumps` of
//! a value, and `str()` of a value.
use crate::pystr::{float_repr, note, repr, try_stand_in};
use std::collections::HashSet;
use std::collections::HashMap;

/// Containers one json.loads may nest before Python raises RecursionError (measured on the
/// reference Python through the hook: 9,998 parse, 9,999 do not).
pub const DEPTH: usize = 9998;
/// Digits of an integer literal Python converts (sys.int_info.default_max_str_digits).
const INT_DIGITS: usize = 4300;

#[derive(Clone, Debug, PartialEq)]
pub enum Int { Small(i64), Big(bool, String) }

#[derive(Clone, Debug)]
pub enum V { Null, Bool(bool), Int(Int), Float(f64), Str(String), List(Vec<V>), Dict(Dict) }

#[derive(Clone, Debug, Default)]
pub struct Dict { items: Vec<(String, V)>, index: Option<HashMap<String, usize>> }

impl Dict {
    pub fn new() -> Dict { Dict::default() }
    fn find(&self, key: &str) -> Option<usize> {
        match &self.index { Some(ix) => ix.get(key).copied(), None => self.items.iter().position(|(k, _)| k == key) }
    }
    /// `d[key] = value`: a key already there keeps its place.
    pub fn insert(&mut self, key: impl Into<String>, value: V) {
        let key = key.into();
        match self.find(&key) {
            Some(i) => self.items[i].1 = value,
            None => {
                if let Some(ix) = &mut self.index { ix.insert(key.clone(), self.items.len()); }
                self.items.push((key, value));
                if self.index.is_none() && self.items.len() > 16 {
                    self.index = Some(self.items.iter().enumerate().map(|(i, (k, _))| (k.clone(), i)).collect());
                }
            }
        }
    }
    pub fn get(&self, key: &str) -> Option<&V> { self.find(key).map(|i| &self.items[i].1) }
    pub fn contains(&self, key: &str) -> bool { self.find(key).is_some() }
    pub fn remove(&mut self, key: &str) {
        if let Some(i) = self.find(key) {
            self.items.remove(i);
            if self.index.is_some() { self.index = Some(self.items.iter().enumerate().map(|(i, (k, _))| (k.clone(), i)).collect()) }
        }
    }
    pub fn iter(&self) -> impl Iterator<Item = &(String, V)> { self.items.iter() }
    pub fn len(&self) -> usize { self.items.len() }
    pub fn is_empty(&self) -> bool { self.items.is_empty() }
}

impl V {
    pub fn str(&self) -> Option<&str> { if let V::Str(s) = self { Some(s) } else { None } }
    pub fn dict(&self) -> Option<&Dict> { if let V::Dict(d) = self { Some(d) } else { None } }
    pub fn is_null(&self) -> bool { matches!(self, V::Null) }
    /// Python truthiness.
    pub fn truthy(&self) -> bool {
        match self {
            V::Null => false, V::Bool(b) => *b, V::Int(Int::Small(n)) => *n != 0, V::Int(Int::Big(..)) => true,
            V::Float(f) => *f != 0.0, V::Str(s) => !s.is_empty(), V::List(l) => !l.is_empty(), V::Dict(d) => !d.is_empty(),
        }
    }
}

#[derive(Debug, PartialEq)]
pub enum JErr { Value, Depth }

// --- bytes to text (json.detect_encoding, then decode with "surrogatepass") ----------------------

fn utf8(b: &[u8]) -> Result<Vec<u32>, JErr> {
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    let cont = |x: Option<&u8>| x.copied().filter(|x| (0x80..=0xBF).contains(x)).ok_or(JErr::Value);
    while i < b.len() {
        let c = b[i];
        if c < 0x80 { out.push(c as u32); i += 1; continue }
        let (n, lo, hi, init) = match c {
            0xC2..=0xDF => (2, 0x80, 0xBF, (c & 0x1F) as u32),
            0xE0 => (3, 0xA0, 0xBF, 0), 0xE1..=0xEF => (3, 0x80, 0xBF, (c & 0x0F) as u32), // ED: surrogates pass
            0xF0 => (4, 0x90, 0xBF, 0), 0xF1..=0xF3 => (4, 0x80, 0xBF, (c & 0x07) as u32), 0xF4 => (4, 0x80, 0x8F, 4),
            _ => return Err(JErr::Value),
        };
        let second = b.get(i + 1).copied().filter(|x| (lo..=hi).contains(x)).ok_or(JErr::Value)?;
        let mut code = (init << 6) | (second & 0x3F) as u32;
        for k in 2..n { code = (code << 6) | (cont(b.get(i + k))? & 0x3F) as u32 }
        out.push(code);
        i += n;
    }
    Ok(out)
}

fn utf16(b: &[u8], big: bool) -> Result<Vec<u32>, JErr> {
    if b.len() % 2 != 0 { return Err(JErr::Value) }
    let units: Vec<u32> = b.chunks(2).map(|p| if big { (p[0] as u32) << 8 | p[1] as u32 } else { (p[1] as u32) << 8 | p[0] as u32 }).collect();
    let mut out = Vec::with_capacity(units.len());
    let mut i = 0;
    while i < units.len() {
        let u = units[i];
        if (0xD800..0xDC00).contains(&u) && i + 1 < units.len() && (0xDC00..0xE000).contains(&units[i + 1]) {
            out.push(0x10000 + ((u - 0xD800) << 10) + (units[i + 1] - 0xDC00));
            i += 2;
        } else {
            out.push(u);
            i += 1;
        }
    }
    Ok(out)
}

fn utf32(b: &[u8], big: bool) -> Result<Vec<u32>, JErr> {
    if b.len() % 4 != 0 { return Err(JErr::Value) }
    b.chunks(4).map(|p| {
        let v = if big { u32::from_be_bytes([p[0], p[1], p[2], p[3]]) } else { u32::from_le_bytes([p[0], p[1], p[2], p[3]]) };
        if v > 0x10FFFF { Err(JErr::Value) } else { Ok(v) }
    }).collect()
}

/// `bytes.decode(json.detect_encoding(b), "surrogatepass")`, as code points.
pub fn decode(b: &[u8]) -> Result<Vec<u32>, JErr> {
    if b.starts_with(&[0, 0, 0xFE, 0xFF]) { return utf32(&b[4..], true) }
    if b.starts_with(&[0xFF, 0xFE, 0, 0]) { return utf32(&b[4..], false) }
    if b.starts_with(&[0xFE, 0xFF]) { return utf16(&b[2..], true) }
    if b.starts_with(&[0xFF, 0xFE]) { return utf16(&b[2..], false) }
    if b.starts_with(&[0xEF, 0xBB, 0xBF]) { return utf8(&b[3..]) }
    if b.len() >= 4 {
        if b[0] == 0 { return if b[1] != 0 { utf16(b, true) } else { utf32(b, true) } }
        if b[1] == 0 { return if b[2] != 0 || b[3] != 0 { utf16(b, false) } else { utf32(b, false) } }
    } else if b.len() == 2 {
        if b[0] == 0 { return utf16(b, true) }
        if b[1] == 0 { return utf16(b, false) }
    }
    utf8(b)
}

// --- the parser (Python's C scanner) ---------------------------------------------------------------

/// `stand_in`: None on the first pass, which only finds out whether the text holds a surrogate.
struct P<'a, 'f> { s: &'a [u32], i: usize, depth: usize, surrogates: bool, stand_in: Option<&'f mut dyn FnMut(u32) -> Option<char>> }

fn ws(c: u32) -> bool { c == 0x20 || c == 0x09 || c == 0x0A || c == 0x0D }

impl P<'_, '_> {
    fn skip(&mut self) { while self.i < self.s.len() && ws(self.s[self.i]) { self.i += 1 } }
    fn at(&self, lit: &str) -> bool { lit.chars().enumerate().all(|(k, c)| self.s.get(self.i + k) == Some(&(c as u32))) }

    fn push(&mut self, out: &mut String, c: u32) -> Result<(), JErr> {
        if (0xD800..0xE000).contains(&c) {
            self.surrogates = true;
            out.push(match &mut self.stand_in { Some(f) => f(c).ok_or(JErr::Value)?, None => '\u{FFFD}' });
        } else {
            out.push(char::from_u32(c).unwrap());
        }
        Ok(())
    }

    fn value(&mut self) -> Result<V, JErr> {
        let c = *self.s.get(self.i).ok_or(JErr::Value)?;
        match c {
            0x22 => { self.i += 1; Ok(V::Str(self.string()?)) }
            0x7B | 0x5B => {
                self.depth += 1;
                if self.depth > DEPTH { return Err(JErr::Depth) }
                let v = if c == 0x7B { self.object() } else { self.array() };
                self.depth -= 1;
                v
            }
            _ if self.at("null") => { self.i += 4; Ok(V::Null) }
            _ if self.at("true") => { self.i += 4; Ok(V::Bool(true)) }
            _ if self.at("false") => { self.i += 5; Ok(V::Bool(false)) }
            _ if self.at("NaN") => { self.i += 3; Ok(V::Float(f64::NAN)) }
            _ if self.at("Infinity") => { self.i += 8; Ok(V::Float(f64::INFINITY)) }
            _ if self.at("-Infinity") => { self.i += 9; Ok(V::Float(f64::NEG_INFINITY)) }
            _ => self.number(),
        }
    }

    fn digit(&self, k: usize) -> bool { self.s.get(k).is_some_and(|c| (0x30..=0x39).contains(c)) }

    fn number(&mut self) -> Result<V, JErr> {
        let start = self.i;
        let mut i = self.i;
        if self.s[i] == 0x2D { i += 1 }
        if !self.digit(i) { return Err(JErr::Value) }
        if self.s[i] == 0x30 { i += 1 } else { while self.digit(i) { i += 1 } }
        let mut float = false;
        if self.s.get(i) == Some(&0x2E) && self.digit(i + 1) { float = true; i += 2; while self.digit(i) { i += 1 } }
        if matches!(self.s.get(i), Some(&0x65) | Some(&0x45)) {
            let e = i;
            i += 1;
            if matches!(self.s.get(i), Some(&0x2B) | Some(&0x2D)) { i += 1 }
            let first = i;
            while self.digit(i) { i += 1 }
            if i > first { float = true } else { i = e }
        }
        self.i = i;
        let text: String = self.s[start..i].iter().map(|&c| c as u8 as char).collect();
        if float { return Ok(V::Float(text.parse().map_err(|_| JErr::Value)?)) }
        let (neg, digits) = match text.strip_prefix('-') { Some(d) => (true, d), None => (false, text.as_str()) };
        if digits.len() > INT_DIGITS { return Err(JErr::Value) }
        Ok(V::Int(match text.parse::<i64>() { Ok(n) => Int::Small(n), Err(_) => Int::Big(neg, digits.to_string()) }))
    }

    fn hex4(&self, at: usize) -> Result<u32, JErr> {
        let mut v = 0;
        for k in 0..4 { v = v * 16 + char::from_u32(*self.s.get(at + k).ok_or(JErr::Value)?).and_then(|c| c.to_digit(16)).ok_or(JErr::Value)? }
        Ok(v)
    }

    fn string(&mut self) -> Result<String, JErr> {
        let mut out = String::new();
        loop {
            let c = *self.s.get(self.i).ok_or(JErr::Value)?;
            self.i += 1;
            match c {
                0x22 => return Ok(out),
                0x5C => {
                    let e = *self.s.get(self.i).ok_or(JErr::Value)?;
                    self.i += 1;
                    let ch = match e {
                        0x22 => 0x22, 0x5C => 0x5C, 0x2F => 0x2F, 0x62 => 0x08, 0x66 => 0x0C, 0x6E => 0x0A, 0x72 => 0x0D, 0x74 => 0x09,
                        0x75 => {
                            let mut v = self.hex4(self.i)?;
                            self.i += 4;
                            // a high surrogate followed by \u: joined when that one is a low surrogate
                            if (0xD800..0xDC00).contains(&v) && self.i + 6 < self.s.len() && self.s[self.i] == 0x5C && self.s[self.i + 1] == 0x75 {
                                let w = self.hex4(self.i + 2)?;
                                if (0xDC00..0xE000).contains(&w) { v = 0x10000 + ((v - 0xD800) << 10) + (w - 0xDC00); self.i += 6 }
                            }
                            v
                        }
                        _ => return Err(JErr::Value),
                    };
                    self.push(&mut out, ch)?;
                }
                c if c < 0x20 => return Err(JErr::Value),
                c => self.push(&mut out, c)?,
            }
        }
    }

    fn object(&mut self) -> Result<V, JErr> {
        self.i += 1;
        let mut d = Dict::new();
        self.skip();
        if self.s.get(self.i) == Some(&0x7D) { self.i += 1; return Ok(V::Dict(d)) }
        loop {
            if self.s.get(self.i) != Some(&0x22) { return Err(JErr::Value) }
            self.i += 1;
            let key = self.string()?;
            self.skip();
            if self.s.get(self.i) != Some(&0x3A) { return Err(JErr::Value) }
            self.i += 1;
            self.skip();
            let v = self.value()?;
            d.insert(key, v);
            self.skip();
            match self.s.get(self.i) {
                Some(&0x7D) => { self.i += 1; return Ok(V::Dict(d)) }
                Some(&0x2C) => { self.i += 1; self.skip() }
                _ => return Err(JErr::Value),
            }
        }
    }

    fn array(&mut self) -> Result<V, JErr> {
        self.i += 1;
        let mut l = Vec::new();
        self.skip();
        if self.s.get(self.i) == Some(&0x5D) { self.i += 1; return Ok(V::List(l)) }
        loop {
            l.push(self.value()?);
            self.skip();
            match self.s.get(self.i) {
                Some(&0x5D) => { self.i += 1; return Ok(V::List(l)) }
                Some(&0x2C) => { self.i += 1; self.skip() }
                _ => return Err(JErr::Value),
            }
        }
    }
}

fn parse_with(text: &[u32], stand_in: Option<&mut dyn FnMut(u32) -> Option<char>>) -> Result<(V, bool), JErr> {
    let mut p = P { s: text, i: 0, depth: 0, surrogates: false, stand_in };
    p.skip();
    let v = p.value()?;
    p.skip();
    if p.i != text.len() { return Err(JErr::Value) }
    Ok((v, p.surrogates))
}

/// Every character of the text that a stand-in could be, escapes included (a pair of escapes is one).
fn genuine(text: &[u32]) -> HashSet<u32> {
    let mut found: HashSet<u32> = text.iter().copied().filter(|&c| c >= 0x40000).collect();
    let hex = |k: usize| -> Option<u32> { (0..4).try_fold(0u32, |v, j| Some(v * 16 + char::from_u32(*text.get(k + j)?)?.to_digit(16)?)) };
    for k in 0..text.len().saturating_sub(11) {
        if text[k] == 0x5C && text[k + 1] == 0x75 && text[k + 6] == 0x5C && text[k + 7] == 0x75 {
            if let (Some(hi), Some(lo)) = (hex(k + 2), hex(k + 8)) {
                if (0xD800..0xDC00).contains(&hi) && (0xDC00..0xE000).contains(&lo) { found.insert(0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00)); }
            }
        }
    }
    found
}

/// `json.loads(b)`. `shared`: the text's strings may be written out or used as paths (the event),
/// so its lone surrogates get the hook's stand-ins, and its characters are noted so that no later
/// stand-in is one of them. Otherwise (a transcript line, whose strings are only compared and
/// counted) a surrogate gets a stand-in of its own that no character of the text is.
pub fn loads(b: &[u8], shared: bool) -> Result<V, JErr> {
    let text = decode(b)?;
    let (v, surrogates) = parse_with(&text, None)?;
    let seen = genuine(&text);
    if shared { note(seen.iter().copied()) }
    if !surrogates { return Ok(v) }
    if shared { return parse_with(&text, Some(&mut try_stand_in)).map(|r| r.0) }
    let mut own: std::collections::HashMap<u32, char> = Default::default();
    let mut next = 0x10FFFFu32;
    let mut local = |s: u32| -> Option<char> {
        if let Some(&c) = own.get(&s) { return Some(c) }
        while next >= 0x40000 {
            let c = next;
            next -= 1;
            if !seen.contains(&c) && !(0xE0000..0xF0000).contains(&c) { let ch = char::from_u32(c)?; own.insert(s, ch); return Some(ch) }
        }
        None
    };
    parse_with(&text, Some(&mut local)).map(|r| r.0)
}

// --- writing -------------------------------------------------------------------------------------

fn escape_into(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""), '\\' => out.push_str("\\\\"), '\n' => out.push_str("\\n"), '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"), '\x08' => out.push_str("\\b"), '\x0c' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

fn int_text(n: &Int) -> String { match n { Int::Small(v) => v.to_string(), Int::Big(neg, d) => format!("{}{}", if *neg { "-" } else { "" }, d) } }

fn float_json(f: f64) -> String {
    if f.is_nan() { "NaN".into() } else if f.is_infinite() { if f > 0.0 { "Infinity".into() } else { "-Infinity".into() } } else { float_repr(f) }
}

/// `json.dumps(v, ensure_ascii=False, separators=(",", ":"))`.
pub fn dumps(v: &V, out: &mut String) {
    match v {
        V::Null => out.push_str("null"), V::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        V::Int(n) => out.push_str(&int_text(n)), V::Float(f) => out.push_str(&float_json(*f)),
        V::Str(s) => escape_into(out, s),
        V::List(l) => {
            out.push('[');
            for (i, x) in l.iter().enumerate() { if i > 0 { out.push(',') } dumps(x, out) }
            out.push(']');
        }
        V::Dict(d) => {
            out.push('{');
            for (i, (k, x)) in d.iter().enumerate() { if i > 0 { out.push(',') } escape_into(out, k); out.push(':'); dumps(x, out) }
            out.push('}');
        }
    }
}

fn str_len(s: &str) -> usize {
    2 + s.chars().map(|c| match c { '"' | '\\' | '\n' | '\r' | '\t' | '\x08' | '\x0c' => 2, c if (c as u32) < 0x20 => 6, _ => 1 }).sum::<usize>()
}

/// `len(json.dumps(v, ensure_ascii=False))`, with the default separators `, ` and `: `.
pub fn dumps_len(v: &V) -> usize {
    match v {
        V::Null => 4, V::Bool(b) => if *b { 4 } else { 5 }, V::Int(n) => int_text(n).len(), V::Float(f) => float_json(*f).len(),
        V::Str(s) => str_len(s),
        V::List(l) => 2 + l.iter().map(dumps_len).sum::<usize>() + 2 * l.len().saturating_sub(1),
        V::Dict(d) => 2 + d.iter().map(|(k, x)| str_len(k) + 2 + dumps_len(x)).sum::<usize>() + 2 * d.len().saturating_sub(1),
    }
}

/// `repr(v)`.
pub fn repr_of(v: &V) -> String {
    match v {
        V::Str(s) => repr(s),
        V::List(l) => format!("[{}]", l.iter().map(repr_of).collect::<Vec<_>>().join(", ")),
        V::Dict(d) => format!("{{{}}}", d.iter().map(|(k, x)| format!("{}: {}", repr(k), repr_of(x))).collect::<Vec<_>>().join(", ")),
        _ => str_of(v),
    }
}

/// `str(v)`.
pub fn str_of(v: &V) -> String {
    match v {
        V::Null => "None".into(), V::Bool(b) => if *b { "True".into() } else { "False".into() },
        V::Int(n) => int_text(n), V::Float(f) => float_repr(*f), V::Str(s) => s.clone(),
        _ => repr_of(v),
    }
}
