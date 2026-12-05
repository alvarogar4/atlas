//! The subset of Python's `re` that the hook's patterns use, with Python's semantics: a
//! backtracking matcher that tries alternatives and repeats in the order sre does, with \w, \s,
//! \d and \b as Python's str patterns read them, IGNORECASE as sre folds (lower-case both sides,
//! plus sre's extra case pairs), and fixed-width lookbehind. Patterns are the Python source text.
use crate::pystr::{fixes, is_cased, is_decimal, is_space, is_word, lower};

pub type Caps = Vec<Option<(usize, usize)>>;

#[derive(Clone, Copy, PartialEq)]
enum Cat { Word, NotWord, Space, NotSpace, Digit, NotDigit }

impl Cat {
    fn test(self, c: char) -> bool {
        match self {
            Cat::Word => is_word(c), Cat::NotWord => !is_word(c), Cat::Space => is_space(c),
            Cat::NotSpace => !is_space(c), Cat::Digit => is_decimal(c), Cat::NotDigit => !is_decimal(c),
        }
    }
}

#[derive(Clone)]
struct Set { negate: bool, fold: bool, chars: Vec<char>, ranges: Vec<(char, char)>, cats: Vec<Cat> }

#[derive(Clone)]
enum CharM { Any, AnyAll, Lit(char), LitFold(char), Set(Set) }

impl CharM {
    fn test(&self, c: char) -> bool {
        match self {
            CharM::Any => c != '\n',
            CharM::AnyAll => true,
            CharM::Lit(l) => c == *l,
            CharM::LitFold(l) => lower(c) == *l,
            CharM::Set(s) => {
                let c = if s.fold { lower(c) } else { c };
                let hit = s.chars.binary_search(&c).is_ok() || s.ranges.iter().any(|&(a, b)| a <= c && c <= b)
                    || s.cats.iter().any(|cat| cat.test(c));
                hit != s.negate
            }
        }
    }
}

#[derive(Clone, Copy)]
enum At { Begin, End, EndString, Boundary, NonBoundary }

enum Node {
    Char(CharM),
    Seq(Vec<Node>),
    Alt(Vec<Node>),
    Group(usize, Box<Node>),
    Repeat(Box<Node>, usize, usize, bool),
    Look { behind: bool, negate: bool, node: Box<Node>, width: usize },
    At(At),
}

pub struct Regex { root: Node, pub groups: usize, first: Option<Vec<CharM>> }

const INF: usize = usize::MAX;

// --- parsing -------------------------------------------------------------------------------------

struct Parser { s: Vec<char>, i: usize, groups: usize }

impl Parser {
    fn peek(&self) -> Option<char> { self.s.get(self.i).copied() }
    fn eat(&mut self, c: char) -> bool { if self.peek() == Some(c) { self.i += 1; true } else { false } }
    fn next(&mut self) -> char { let c = self.s[self.i]; self.i += 1; c }

    fn alt(&mut self, fold: bool, dotall: bool) -> Node {
        let mut alts = vec![self.seq(fold, dotall)];
        while self.eat('|') { alts.push(self.seq(fold, dotall)) }
        if alts.len() == 1 { alts.pop().unwrap() } else { Node::Alt(alts) }
    }

    fn seq(&mut self, fold: bool, dotall: bool) -> Node {
        let mut items = Vec::new();
        while let Some(c) = self.peek() {
            if c == '|' || c == ')' { break }
            let atom = self.atom(fold, dotall);
            let atom = self.quantified(atom);
            items.push(atom);
        }
        if items.len() == 1 { items.pop().unwrap() } else { Node::Seq(items) }
    }

    fn number(&mut self) -> String {
        let mut digits = String::new();
        while let Some(c) = self.peek() { if c.is_ascii_digit() { digits.push(c); self.i += 1 } else { break } }
        digits
    }

    fn quantified(&mut self, atom: Node) -> Node {
        let (min, max) = match self.peek() {
            Some('*') => { self.i += 1; (0, INF) }
            Some('+') => { self.i += 1; (1, INF) }
            Some('?') => { self.i += 1; (0, 1) }
            Some('{') => {
                let here = self.i;
                self.i += 1;
                if self.peek() == Some('}') { self.i = here; return atom }
                let lo = self.number();
                let hi = if self.eat(',') { self.number() } else { lo.clone() };
                if !self.eat('}') { self.i = here; return atom }
                (if lo.is_empty() { 0 } else { lo.parse().unwrap() }, if hi.is_empty() { INF } else { hi.parse().unwrap() })
            }
            _ => return atom,
        };
        let greedy = !self.eat('?');
        Node::Repeat(Box::new(atom), min, max, greedy)
    }

    fn atom(&mut self, fold: bool, dotall: bool) -> Node {
        let c = self.next();
        match c {
            '(' => self.group(fold, dotall),
            '[' => Node::Char(self.class(fold)),
            '.' => Node::Char(if dotall { CharM::AnyAll } else { CharM::Any }),
            '^' => Node::At(At::Begin),
            '$' => Node::At(At::End),
            '\\' => {
                let e = self.next();
                match e {
                    'b' => Node::At(At::Boundary), 'B' => Node::At(At::NonBoundary),
                    'A' => Node::At(At::Begin), 'Z' => Node::At(At::EndString),
                    _ => match self.cat(e) {
                        Some(cat) => Node::Char(CharM::Set(Set { negate: false, fold: false, chars: vec![], ranges: vec![], cats: vec![cat] })),
                        None => { let l = self.escaped(e); literal(l, fold) }
                    },
                }
            }
            '{' | '}' | ']' => literal(c, fold),
            '*' | '+' | '?' | ')' => panic!("bad pattern"),
            _ => literal(c, fold),
        }
    }

    fn cat(&self, e: char) -> Option<Cat> {
        Some(match e { 'w' => Cat::Word, 'W' => Cat::NotWord, 's' => Cat::Space, 'S' => Cat::NotSpace, 'd' => Cat::Digit, 'D' => Cat::NotDigit, _ => return None })
    }

    fn hex(&mut self, n: usize) -> char {
        let digits: String = (0..n).map(|_| self.next()).collect();
        char::from_u32(u32::from_str_radix(&digits, 16).unwrap()).unwrap()
    }

    fn escaped(&mut self, e: char) -> char {
        match e {
            'n' => '\n', 't' => '\t', 'r' => '\r', 'f' => '\x0c', 'v' => '\x0b', 'a' => '\x07',
            'x' => self.hex(2), 'u' => self.hex(4), 'U' => self.hex(8),
            c if c.is_ascii_alphanumeric() => panic!("escape not supported"),
            c => c,
        }
    }

    fn group(&mut self, fold: bool, dotall: bool) -> Node {
        if self.eat('?') {
            let c = self.next();
            let look = |p: &mut Parser, behind: bool, negate: bool| {
                let node = p.alt(fold, dotall);
                assert!(p.eat(')'));
                let width = if behind { width(&node).expect("lookbehind needs a fixed width") } else { 0 };
                assert!(!has_group(&node), "a group inside a lookaround is not supported");
                Node::Look { behind, negate, node: Box::new(node), width }
            };
            return match c {
                ':' => { let n = self.alt(fold, dotall); assert!(self.eat(')')); n }
                '=' => look(self, false, false),
                '!' => look(self, false, true),
                '<' => { let c = self.next(); look(self, true, c == '!') }
                _ => {
                    // scoped flags: (?i:...) or (?-i:...); only i and s are used
                    self.i -= 1;
                    let (mut f, mut d, mut on) = (fold, dotall, true);
                    loop {
                        match self.next() {
                            '-' => on = false,
                            'i' => f = on,
                            's' => d = on,
                            ':' => break,
                            _ => panic!("flags not supported"),
                        }
                    }
                    let n = self.alt(f, d);
                    assert!(self.eat(')'));
                    n
                }
            };
        }
        self.groups += 1;
        let index = self.groups;
        let n = self.alt(fold, dotall);
        assert!(self.eat(')'));
        Node::Group(index, Box::new(n))
    }

    fn class(&mut self, fold: bool) -> CharM {
        let negate = self.eat('^');
        let (mut chars, mut ranges, mut cats) = (Vec::new(), Vec::new(), Vec::new());
        let mut first = true;
        loop {
            let c = self.next();
            if c == ']' && !first { break }
            first = false;
            let lo = if c == '\\' {
                let e = self.next();
                if let Some(cat) = self.cat(e) { cats.push(cat); continue }
                if e == 'b' { '\x08' } else { self.escaped(e) }
            } else { c };
            if self.peek() == Some('-') && self.s.get(self.i + 1) != Some(&']') {
                self.i += 1;
                let h = self.next();
                let hi = if h == '\\' { let e = self.next(); self.escaped(e) } else { h };
                ranges.push((lo, hi));
            } else {
                chars.push(lo);
            }
        }
        let cased = fold && (chars.iter().any(|&c| is_cased(lower(c))) || ranges.iter().any(|&(a, b)| (a..=b).any(is_cased)));
        if cased {
            // sre's charset under IGNORECASE: the lower-case form of every member, plus its extra
            // case pairs; a character is tested by its own lower-case form.
            let mut folded = Vec::new();
            for c in chars.iter().copied().chain(ranges.iter().flat_map(|&(a, b)| a..=b)) {
                let l = lower(c);
                folded.push(l);
                folded.extend(fixes(l).iter().filter_map(|&x| char::from_u32(x)));
            }
            folded.sort();
            folded.dedup();
            return CharM::Set(Set { negate, fold: true, chars: folded, ranges: vec![], cats });
        }
        chars.sort();
        CharM::Set(Set { negate, fold: false, chars, ranges, cats })
    }
}

fn literal(c: char, fold: bool) -> Node {
    if !fold || !is_cased(c) { return Node::Char(CharM::Lit(c)) }
    let l = lower(c);
    let extra = fixes(l);
    if extra.is_empty() { return Node::Char(CharM::LitFold(l)) }
    let mut chars: Vec<char> = std::iter::once(l).chain(extra.iter().filter_map(|&x| char::from_u32(x))).collect();
    chars.sort();
    Node::Char(CharM::Set(Set { negate: false, fold: true, chars, ranges: vec![], cats: vec![] }))
}

/// The characters a match can start with (None: any), and whether the pattern can match empty.
fn firsts(n: &Node) -> (Option<Vec<CharM>>, bool) {
    match n {
        Node::Char(m) => (Some(vec![m.clone()]), false),
        Node::Group(_, inner) => firsts(inner),
        Node::Look { .. } | Node::At(_) => (Some(vec![]), true),
        Node::Repeat(inner, min, _, _) => { let (f, nullable) = firsts(inner); (f, nullable || *min == 0) }
        Node::Alt(alts) => {
            let mut all = Some(vec![]);
            let mut nullable = false;
            for a in alts {
                let (f, n) = firsts(a);
                nullable |= n;
                all = match (all, f) { (Some(mut x), Some(y)) => { x.extend(y); Some(x) } _ => None };
            }
            (all, nullable)
        }
        Node::Seq(items) => {
            let mut all = Some(vec![]);
            for item in items {
                let (f, n) = firsts(item);
                all = match (all, f) { (Some(mut x), Some(y)) => { x.extend(y); Some(x) } _ => None };
                if !n { return (all, false) }
            }
            (all, true)
        }
    }
}

fn has_group(n: &Node) -> bool {
    match n {
        Node::Group(..) => true,
        Node::Seq(v) | Node::Alt(v) => v.iter().any(has_group),
        Node::Repeat(inner, ..) => has_group(inner),
        Node::Look { node, .. } => has_group(node),
        Node::Char(_) | Node::At(_) => false,
    }
}

fn width(n: &Node) -> Option<usize> {
    match n {
        Node::Char(_) => Some(1),
        Node::Seq(v) => v.iter().map(width).sum(),
        Node::Alt(v) => { let w = width(&v[0])?; v.iter().all(|x| width(x) == Some(w)).then_some(w) }
        Node::Group(_, n) => width(n),
        Node::Repeat(n, a, b, _) => if a == b { width(n).map(|w| w * a) } else { None },
        Node::Look { .. } | Node::At(_) => Some(0),
    }
}

impl Regex {
    /// `re.compile(pattern)`, with `re.S` when `dotall`.
    pub fn new(pattern: &str, dotall: bool) -> Regex {
        let mut s: Vec<char> = pattern.chars().collect();
        let mut fold = false;
        if s.starts_with(&['(', '?', 'i', ')']) { fold = true; s.drain(..4); }
        let mut p = Parser { s, i: 0, groups: 0 };
        let root = p.alt(fold, dotall);
        assert!(p.i == p.s.len(), "unbalanced pattern");
        let (first, nullable) = firsts(&root);
        Regex { first: if nullable { None } else { first }, root, groups: p.groups }
    }

    /// `re.match(text, pos)`: anchored at pos.
    pub fn match_at(&self, text: &[char], pos: usize) -> Option<Caps> { self.attempt(text, pos, false) }

    /// `re.search(text, pos)`; `must_advance`: an empty match at pos does not count (sub, finditer).
    pub fn search(&self, text: &[char], pos: usize, must_advance: bool) -> Option<Caps> {
        // a start where no first character of the pattern stands cannot match: skip it, as sre does
        let can_start = |p: usize| match &self.first { None => true, Some(f) => p < text.len() && f.iter().any(|m| m.test(text[p])) };
        let mut caps: Caps = vec![None; self.groups + 1];
        (pos..=text.len()).filter(|&p| can_start(p)).find(|&p| self.run_at(text, p, must_advance && p == pos, &mut caps)).map(|_| caps)
    }

    pub fn is_match(&self, text: &[char]) -> bool { self.search(text, 0, false).is_some() }

    fn attempt(&self, text: &[char], pos: usize, nonempty: bool) -> Option<Caps> {
        let mut caps: Caps = vec![None; self.groups + 1];
        self.run_at(text, pos, nonempty, &mut caps).then_some(caps)
    }

    /// One attempt at `pos`; on a match `caps` holds it (a failed attempt leaves them all None).
    fn run_at(&self, text: &[char], pos: usize, nonempty: bool, caps: &mut Caps) -> bool {
        let m = Matcher { text };
        let mut end = None;
        if m.run(&self.root, pos, caps, &mut |p, _| { if nonempty && p == pos { return false } end = Some(p); true }) {
            caps[0] = Some((pos, end.unwrap()));
            true
        } else {
            false
        }
    }

    /// Every match, as finditer gives them.
    pub fn find_all(&self, text: &[char]) -> Vec<Caps> {
        let (mut out, mut pos, mut must) = (Vec::new(), 0, false);
        while pos <= text.len() {
            match self.search(text, pos, must) {
                Some(c) => { let (b, e) = c[0].unwrap(); must = b == e; pos = e; out.push(c) }
                None => break,
            }
        }
        out
    }

    /// `re.sub` with a function.
    pub fn sub_with(&self, text: &[char], mut repl: impl FnMut(&Caps) -> Vec<char>) -> Vec<char> {
        let mut out = Vec::with_capacity(text.len());
        let mut last = 0;
        for c in self.find_all(text) {
            let (b, e) = c[0].unwrap();
            out.extend_from_slice(&text[last..b]);
            out.extend(repl(&c));
            last = e;
        }
        out.extend_from_slice(&text[last..]);
        out
    }

    /// `re.sub` with a template (`\1` is a group, an unmatched group is empty).
    pub fn sub(&self, text: &[char], template: &str) -> Vec<char> { self.sub_with(text, |c| expand(text, c, template)) }
}

pub fn group<'a>(text: &'a [char], c: &Caps, i: usize) -> Option<&'a [char]> { c.get(i).copied().flatten().map(|(a, b)| &text[a..b]) }

/// `m.expand(template)`.
pub fn expand(text: &[char], c: &Caps, template: &str) -> Vec<char> {
    let t: Vec<char> = template.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < t.len() {
        if t[i] == '\\' && i + 1 < t.len() && t[i + 1].is_ascii_digit() {
            let mut n = t[i + 1].to_digit(10).unwrap() as usize;
            i += 2;
            if i < t.len() && t[i].is_ascii_digit() { n = n * 10 + t[i].to_digit(10).unwrap() as usize; i += 1 }
            if let Some(g) = group(text, c, n) { out.extend_from_slice(g) }
        } else {
            out.push(t[i]);
            i += 1;
        }
    }
    out
}

// --- matching ------------------------------------------------------------------------------------

type K<'k> = &'k mut dyn FnMut(usize, &mut Caps) -> bool;

struct Matcher<'t> { text: &'t [char] }

impl<'t> Matcher<'t> {
    fn run(&self, node: &Node, pos: usize, caps: &mut Caps, k: K) -> bool {
        let text = self.text;
        match node {
            Node::Char(m) => pos < text.len() && m.test(text[pos]) && k(pos + 1, caps),
            Node::Seq(items) => self.seq(items, pos, caps, k),
            Node::Alt(alts) => alts.iter().any(|a| self.run(a, pos, caps, k)),
            Node::Group(i, inner) => {
                let i = *i;
                self.run(inner, pos, caps, &mut |p, c| {
                    let saved = c[i];
                    c[i] = Some((pos, p));
                    if k(p, c) { true } else { c[i] = saved; false }
                })
            }
            Node::Repeat(inner, min, max, greedy) => {
                if let Node::Char(m) = &**inner {
                    self.repeat_one(m, *min, *max, *greedy, pos, caps, k)
                } else {
                    self.repeat(inner, *min, *max, *greedy, 0, pos, None, caps, k)
                }
            }
            Node::Look { behind, negate, node, width } => {
                // the hook's lookarounds hold no group: they cannot change the captures
                let found = if *behind {
                    pos >= *width && self.run(node, pos - width, caps, &mut |p, _| p == pos)
                } else {
                    self.run(node, pos, caps, &mut |_, _| true)
                };
                found != *negate && k(pos, caps)
            }
            Node::At(at) => {
                let ok = match at {
                    At::Begin => pos == 0,
                    At::End => pos == text.len() || (pos + 1 == text.len() && text[pos] == '\n'),
                    At::EndString => pos == text.len(),
                    At::Boundary | At::NonBoundary => {
                        if text.is_empty() { false } else {
                            let that = pos > 0 && is_word(text[pos - 1]);
                            let this = pos < text.len() && is_word(text[pos]);
                            (this != that) == matches!(at, At::Boundary)
                        }
                    }
                };
                ok && k(pos, caps)
            }
        }
    }

    fn seq(&self, items: &[Node], pos: usize, caps: &mut Caps, k: K) -> bool {
        match items.split_first() {
            None => k(pos, caps),
            Some((first, rest)) => self.run(first, pos, caps, &mut |p, c| self.seq(rest, p, c, k)),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn repeat_one(&self, m: &CharM, min: usize, max: usize, greedy: bool, pos: usize, caps: &mut Caps, k: K) -> bool {
        let text = self.text;
        if greedy {
            let mut n = 0;
            while n < max && pos + n < text.len() && m.test(text[pos + n]) { n += 1 }
            if n < min { return false }
            (min..=n).rev().any(|c| k(pos + c, caps))
        } else {
            let mut n = 0;
            while n < min { if pos + n < text.len() && m.test(text[pos + n]) { n += 1 } else { return false } }
            loop {
                if k(pos + n, caps) { return true }
                if n < max && pos + n < text.len() && m.test(text[pos + n]) { n += 1 } else { return false }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn repeat(&self, inner: &Node, min: usize, max: usize, greedy: bool, count: usize, pos: usize, last: Option<usize>,
              caps: &mut Caps, k: K) -> bool {
        if count < min {
            return self.run(inner, pos, caps, &mut |p, c| self.repeat(inner, min, max, greedy, count + 1, p, last, c, k));
        }
        let more = count < max && last != Some(pos); // sre's zero-width protection
        if greedy {
            (more && self.run(inner, pos, caps, &mut |p, c| self.repeat(inner, min, max, greedy, count + 1, p, Some(pos), c, k)))
                || k(pos, caps)
        } else {
            k(pos, caps) || (more && self.run(inner, pos, caps, &mut |p, c| self.repeat(inner, min, max, greedy, count + 1, p, Some(pos), c, k)))
        }
    }
}
