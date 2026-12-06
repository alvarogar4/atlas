//! JSON as Python's json module reads and writes it: `json.loads` of an event in UTF-8 (the last
//! of two equal keys wins in the first one's place; anything else Python reads differently is
//! JErr::Unsure), `json.dumps` of a record, the length of `json.dumps` of a value, and `str()` of
//! a value.
use crate::pystr::{float_repr, note, repr};
use std::collections::HashMap;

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

/// `Unsure`: input Python reads in a way this reader does not (another encoding than UTF-8, a
/// byte-order mark, a lone surrogate, NaN or Infinity, an integer past i64, nesting deeper than
/// DEPTH): the event goes to Python.
#[derive(Debug, PartialEq)]
pub enum JErr { Value, Unsure }

/// Containers this reader nests; a deeper event goes to Python.
pub const DEPTH: usize = 256;

/// The text of an event as code points: UTF-8 only.
fn decode(b: &[u8]) -> Result<Vec<u32>, JErr> {
    if b.starts_with(&[0xEF, 0xBB, 0xBF]) || b.first() == Some(&0) || b.get(1) == Some(&0) { return Err(JErr::Unsure) }
    Ok(std::str::from_utf8(b).map_err(|_| JErr::Unsure)?.chars().map(|c| c as u32).collect())
}

// --- the parser (Python's C scanner) ---------------------------------------------------------------

struct P<'a> { s: &'a [u32], i: usize, depth: usize }

fn ws(c: u32) -> bool { c == 0x20 || c == 0x09 || c == 0x0A || c == 0x0D }

impl P<'_> {
    fn skip(&mut self) { while self.i < self.s.len() && ws(self.s[self.i]) { self.i += 1 } }
    fn at(&self, lit: &str) -> bool { lit.chars().enumerate().all(|(k, c)| self.s.get(self.i + k) == Some(&(c as u32))) }

    fn push(&mut self, out: &mut String, c: u32) -> Result<(), JErr> {
        out.push(char::from_u32(c).ok_or(JErr::Unsure)?);
        Ok(())
    }

    fn value(&mut self) -> Result<V, JErr> {
        let c = *self.s.get(self.i).ok_or(JErr::Value)?;
        match c {
            0x22 => { self.i += 1; Ok(V::Str(self.string()?)) }
            0x7B | 0x5B => {
                self.depth += 1;
                if self.depth > DEPTH { return Err(JErr::Unsure) }
                let v = if c == 0x7B { self.object() } else { self.array() };
                self.depth -= 1;
                v
            }
            _ if self.at("null") => { self.i += 4; Ok(V::Null) }
            _ if self.at("true") => { self.i += 4; Ok(V::Bool(true)) }
            _ if self.at("false") => { self.i += 5; Ok(V::Bool(false)) }
            _ if self.at("NaN") || self.at("Infinity") || self.at("-Infinity") => Err(JErr::Unsure),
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
        if float {
            let f: f64 = text.parse().map_err(|_| JErr::Value)?;
            return if f.is_finite() { Ok(V::Float(f)) } else { Err(JErr::Unsure) };
        }
        Ok(V::Int(Int::Small(text.parse::<i64>().map_err(|_| JErr::Unsure)?)))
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

/// `json.loads(b)` of an event. Its characters past U+3FFFF are noted, so that no stand-in for a
/// file name the hook reads later is one of them.
pub fn loads(b: &[u8]) -> Result<V, JErr> {
    let text = decode(b)?;
    let mut p = P { s: &text, i: 0, depth: 0 };
    p.skip();
    let v = p.value()?;
    p.skip();
    if p.i != text.len() { return Err(JErr::Value) }
    note(text.iter().copied().filter(|&c| c >= 0x40000));
    Ok(v)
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
