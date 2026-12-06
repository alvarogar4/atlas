//! urllib.parse.urlsplit as log_record.web_args uses it (Python 3.13): the host with its port,
//! and the path. None where Python raises ValueError.
use crate::pyre::Regex;
use crate::pystr::py_lower;
use crate::python::NETLOC_BAD;

fn ipv4(s: &str) -> Option<u32> {
    if s.is_empty() || s.contains('/') { return None }
    let octets: Vec<&str> = s.split('.').collect();
    if octets.len() != 4 { return None }
    let mut v = 0u32;
    for o in octets {
        if o.is_empty() || !o.bytes().all(|b| b.is_ascii_digit()) || o.len() > 3 || (o != "0" && o.starts_with('0')) { return None }
        let n: u32 = o.parse().ok()?;
        if n > 255 { return None }
        v = v << 8 | n;
    }
    Some(v)
}

fn hextet(s: &str) -> bool { !s.is_empty() && s.len() <= 4 && s.bytes().all(|b| b.is_ascii_hexdigit()) }

fn ipv6(s: &str) -> bool {
    if s.contains('/') { return false }
    let (addr, scope) = match s.split_once('%') { Some((a, z)) => (a, Some(z)), None => (s, None) };
    if scope.is_some_and(|z| z.is_empty() || z.contains('%')) { return false }
    if addr.is_empty() || addr.chars().count() > 45 { return false }
    let mut parts: Vec<String> = addr.splitn(10, ':').map(String::from).collect();
    if parts.len() < 3 { return false }
    if parts.last().unwrap().contains('.') {
        let Some(v4) = ipv4(&parts.pop().unwrap()) else { return false };
        parts.push(format!("{:x}", v4 >> 16 & 0xFFFF));
        parts.push(format!("{:x}", v4 & 0xFFFF));
    }
    if parts.len() > 9 { return false }
    let mut skip = None;
    for i in 1..parts.len() - 1 {
        if parts[i].is_empty() { if skip.is_some() { return false } skip = Some(i) }
    }
    let (hi, lo) = if let Some(k) = skip {
        let (mut hi, mut lo) = (k, parts.len() - k - 1);
        if parts[0].is_empty() { hi -= 1; if hi > 0 { return false } }
        if parts.last().unwrap().is_empty() { lo -= 1; if lo > 0 { return false } }
        if 8 < hi + lo + 1 { return false }
        (hi, lo)
    } else {
        if parts.len() != 8 || parts[0].is_empty() || parts[7].is_empty() { return false }
        (8, 0)
    };
    parts[..hi].iter().all(|p| hextet(p)) && parts[parts.len() - lo..].iter().all(|p| hextet(p))
}

fn bracketed_host(host: &str) -> bool {
    if host.starts_with('v') {
        let c: Vec<char> = host.chars().collect();
        return Regex::new(r"\Av[a-fA-F0-9]+\..+\Z", false).match_at(&c, 0).is_some();
    }
    if ipv4(host).is_some() { return false }
    ipv6(host)
}

/// (host with ":port" when it has one, path), as web_args builds them; None on ValueError.
pub fn host_and_path(url: &str) -> Option<(String, String)> { parts(url).map(|(_, host, path)| (host, path)) }

/// (netloc, host with ":port", path) of urlsplit; None where it, or reading the port, raises ValueError.
pub fn parts(url: &str) -> Option<(String, String, String)> {
    let url = url.trim_start_matches(|c: char| (c as u32) <= 0x20);
    let mut url: String = url.chars().filter(|c| !matches!(c, '\t' | '\r' | '\n')).collect();
    if let Some(i) = url.find(':') {
        let first = url.chars().next().unwrap();
        if i > 0 && first.is_ascii_alphabetic() && url[..i].chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)) {
            url = url[i + 1..].to_string();
        }
    }
    let mut netloc = String::new();
    if url.starts_with("//") {
        let delim = ['/', '?', '#'].iter().filter_map(|c| url[2..].find(*c).map(|k| k + 2)).min().unwrap_or(url.len());
        netloc = url[2..delim].to_string();
        url = url[delim..].to_string();
        if netloc.contains('[') != netloc.contains(']') { return None }
        if netloc.contains('[') {
            let hostport = netloc.rsplit_once('@').map_or(netloc.as_str(), |(_, h)| h);
            let host = match hostport.split_once('[') {
                Some((before, rest)) => {
                    if !before.is_empty() { return None }
                    let (h, port) = rest.split_once(']').unwrap_or((rest, ""));
                    if !port.is_empty() && !port.starts_with(':') { return None }
                    h
                }
                None => hostport.split_once(':').map_or(hostport, |(h, _)| h),
            };
            if !bracketed_host(host) { return None }
        }
    }
    if let Some(i) = url.find('#') { url.truncate(i) }
    if let Some(i) = url.find('?') { url.truncate(i) }
    if !netloc.is_ascii() {
        let n: String = netloc.chars().filter(|c| !"@:#?".contains(*c)).collect();
        if n.chars().any(|c| NETLOC_BAD.binary_search(&(c as u32)).is_ok()) { return None }
    }
    // _hostinfo, hostname, port
    let info = netloc.rsplit_once('@').map_or(netloc.as_str(), |(_, h)| h);
    let (hostname, port) = match info.split_once('[') {
        Some((_, rest)) => { let (h, p) = rest.split_once(']').unwrap_or((rest, "")); (h, p.split_once(':').map_or("", |(_, p)| p)) }
        None => info.split_once(':').unwrap_or((info, "")),
    };
    let mut host = if hostname.is_empty() { String::new() } else {
        match hostname.split_once('%') { Some((h, z)) => format!("{}%{}", py_lower(h), z), None => py_lower(hostname) }
    };
    if !port.is_empty() {
        if !port.bytes().all(|b| b.is_ascii_digit()) || port.len() > 4300 { return None }
        let digits = port.trim_start_matches('0');
        if digits.len() > 5 { return None }
        let n: u32 = if digits.is_empty() { 0 } else { digits.parse().ok()? };
        if n > 65535 { return None }
        if n != 0 { host.push_str(&format!(":{n}")) }
    }
    Some((netloc, host, url))
}
