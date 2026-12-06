//! posixpath as Python 3.13 has it (join, basename, dirname, normpath, expanduser, realpath,
//! relpath) and the os.path checks, on Python strings. `Raise` is an exception Python does not
//! catch where it happens (a NUL or an unencodable surrogate in a path given to the system).
use crate::pystr::{decode_utf8, fs_bytes};
use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;

#[derive(Debug)]
pub struct Raise;
pub type R<T> = Result<T, Raise>;

pub fn os(path: &str) -> R<Vec<u8>> { fs_bytes(path).ok_or(Raise) }
pub fn as_os(b: &[u8]) -> &OsStr { OsStr::from_bytes(b) }

pub fn isabs(p: &str) -> bool { p.starts_with('/') }

pub fn join(a: &str, b: &str) -> String {
    if b.starts_with('/') { b.to_string() } else if a.is_empty() || a.ends_with('/') { format!("{a}{b}") } else { format!("{a}/{b}") }
}

pub fn basename(p: &str) -> &str { &p[p.rfind('/').map_or(0, |i| i + 1)..] }

pub fn dirname(p: &str) -> String {
    let head = &p[..p.rfind('/').map_or(0, |i| i + 1)];
    if !head.is_empty() && head.chars().any(|c| c != '/') { head.trim_end_matches('/').to_string() } else { head.to_string() }
}

pub fn normpath(p: &str) -> String {
    if p.is_empty() { return ".".into() }
    let slashes = if p.starts_with("//") && !p.starts_with("///") { 2 } else if p.starts_with('/') { 1 } else { 0 };
    let mut comps: Vec<&str> = Vec::new();
    for comp in p.split('/') {
        if comp.is_empty() || comp == "." { continue }
        if comp != ".." || (slashes == 0 && comps.is_empty()) || comps.last() == Some(&"..") { comps.push(comp) }
        else if !comps.is_empty() { comps.pop(); }
    }
    let joined = "/".repeat(slashes) + &comps.join("/");
    if joined.is_empty() { ".".into() } else { joined }
}

/// `os.getcwd()`.
pub fn getcwd() -> R<String> {
    std::env::current_dir().map(|d| decode_utf8(d.as_os_str().as_bytes(), true)).map_err(|_| Raise)
}

/// The home folder as posixpath.expanduser finds it for `~`: $HOME, else the password database.
pub fn home() -> Option<String> {
    match std::env::var_os("HOME") {
        Some(h) => Some(decode_utf8(h.as_bytes(), true)),
        None => std::env::home_dir().map(|h| decode_utf8(h.as_os_str().as_bytes(), true)),
    }
}

/// `os.path.expanduser`, for `~` and `~/...` alone: a `~name` is left as it is. For the places
/// that only ever name the user's own home folder.
pub fn expanduser(p: &str) -> String {
    if p.starts_with('~') && !p.starts_with("~/") && p != "~" { return p.to_string() }
    expand_user(p).unwrap_or_else(|_| p.to_string())
}

/// `os.path.expanduser`: `~` from $HOME (else the password database), `~name` from the password
/// database by name, as Python's pwd.getpwnam reads it; a name it does not know is left as it is.
/// Err where Python raises (a NUL in the name, a surrogate the file system encoding cannot hold).
pub fn expand_user(p: &str) -> R<String> {
    if !p.starts_with('~') { return Ok(p.to_string()) }
    let i = p[1..].find('/').map_or(p.len(), |k| k + 1);
    let home = if i == 1 { home() } else {
        let name = os(&p[1..i])?;
        if name.contains(&0) { return Err(Raise) }  // pwd.getpwnam: "embedded null byte"
        home_of(&name)
    };
    Ok(match home {
        Some(h) => { let h = h.trim_end_matches('/'); let out = format!("{h}{}", &p[i..]); if out.is_empty() { "/".into() } else { out } }
        None => p.to_string(),
    })
}

use std::ffi::{c_char, c_int, CStr, CString};

#[repr(C)]
struct Passwd {
    pw_name: *mut c_char,
    pw_passwd: *mut c_char,
    pw_uid: u32,
    pw_gid: u32,
    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "freebsd", target_os = "dragonfly"))]
    pw_change: i64,
    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "freebsd", target_os = "dragonfly"))]
    pw_class: *mut c_char,
    pw_gecos: *mut c_char,
    pw_dir: *mut c_char,
    pw_shell: *mut c_char,
    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "freebsd", target_os = "dragonfly"))]
    pw_expire: i64,
    #[cfg(any(target_os = "freebsd", target_os = "dragonfly"))]
    pw_fields: c_int,
}

extern "C" {
    fn getpwnam_r(name: *const c_char, pwd: *mut Passwd, buf: *mut c_char, size: usize, result: *mut *mut Passwd) -> c_int;
    fn getpwuid_r(uid: u32, pwd: *mut Passwd, buf: *mut c_char, size: usize, result: *mut *mut Passwd) -> c_int;
}

/// One field of a password database entry, as CPython's pwd module reads it: `ask` fills the
/// entry, `field` picks the field; None when there is no entry or the field is empty.
fn passwd(ask: impl Fn(&mut Passwd, &mut [c_char], &mut *mut Passwd) -> c_int, field: fn(&Passwd) -> *mut c_char) -> Option<String> {
    let mut size = 16 * 1024;
    while size <= 1 << 20 {
        let mut buf = vec![0 as c_char; size];
        // SAFETY: every pointer is to a live, writable buffer of the given size, and the struct
        // matches the platform's `struct passwd`; a field is read only when an entry was found.
        let (mut entry, mut found): (Passwd, *mut Passwd) = unsafe { (std::mem::zeroed(), std::ptr::null_mut()) };
        let rc = ask(&mut entry, &mut buf, &mut found);
        if rc == 34 /* ERANGE */ { size *= 4; continue }
        if rc != 0 || found.is_null() || field(&entry).is_null() { return None }
        let text = unsafe { CStr::from_ptr(field(&entry)) };
        return Some(decode_utf8(text.to_bytes(), true));
    }
    None
}

/// The `pw_dir` of a user by name, through getpwnam_r as CPython's pwd module calls it.
fn home_of(name: &[u8]) -> Option<String> {
    let name = CString::new(name).ok()?;
    // SAFETY: as in passwd(); `name` is a NUL-terminated string that outlives the call.
    passwd(|e, buf, found| unsafe { getpwnam_r(name.as_ptr(), e, buf.as_mut_ptr(), buf.len(), found) }, |e| e.pw_dir)
}

/// `pwd.getpwuid(os.getuid()).pw_name`: this process's login name, None when the database has no entry.
pub fn login() -> Option<String> {
    let uid = rustix::process::getuid().as_raw();
    // SAFETY: as in passwd().
    passwd(|e, buf, found| unsafe { getpwuid_r(uid, e, buf.as_mut_ptr(), buf.len(), found) }, |e| e.pw_name)
}

/// `os.path.realpath(p)` (not strict): links are followed as far as they lead, a part that is
/// not there is kept as written.
pub fn realpath(filename: &str) -> R<String> {
    enum Part { Name(String), Done(String) }
    let mut rest: Vec<Part> = filename.split('/').rev().map(|s| Part::Name(s.to_string())).collect();
    let mut count = rest.len();
    let mut path = if filename.starts_with('/') { "/".to_string() } else { getcwd()? };
    let mut seen: std::collections::HashMap<String, Option<String>> = Default::default();
    while count > 0 {
        let name = match rest.pop().unwrap() {
            Part::Done(link) => { seen.insert(link, Some(path.clone())); continue }
            Part::Name(n) => n,
        };
        count -= 1;
        if name.is_empty() || name == "." { continue }
        if name == ".." {
            path = path[..path.rfind('/').unwrap()].to_string();
            if path.is_empty() { path = "/".into() }
            continue;
        }
        let newpath = if path == "/" { format!("/{name}") } else { format!("{path}/{name}") };
        let bytes = os(&newpath)?;
        let target = match rustix::fs::lstat(as_os(&bytes)) {
            Err(_) => { path = newpath; continue }
            Ok(st) if !rustix::fs::FileType::from_raw_mode(st.st_mode as _).is_symlink() => { path = newpath; continue }
            Ok(_) => {
                if let Some(known) = seen.get(&newpath) {
                    match known { Some(p) => { path = p.clone(); continue } None => { path = newpath; continue } }
                }
                match std::fs::read_link(as_os(&bytes)) {
                    Ok(t) => decode_utf8(t.as_os_str().as_bytes(), true),
                    Err(_) => { path = newpath; continue }
                }
            }
        };
        if target.starts_with('/') { path = "/".into() }
        seen.insert(newpath.clone(), None);
        rest.push(Part::Done(newpath));
        let parts: Vec<&str> = target.split('/').collect();
        count += parts.len();
        for p in parts.into_iter().rev() { rest.push(Part::Name(p.to_string())) }
    }
    Ok(path)
}

/// `os.path.abspath`.
pub fn abspath(p: &str) -> R<String> { Ok(normpath(&if isabs(p) { p.to_string() } else { join(&getcwd()?, p) })) }

/// `os.path.relpath(path, start)`.
pub fn relpath(path: &str, start: &str) -> R<String> {
    if path.is_empty() { return Err(Raise) }
    let s = abspath(start)?;
    let p = abspath(path)?;
    let (s, p) = (s.trim_start_matches('/'), p.trim_start_matches('/'));
    let sl: Vec<&str> = if s.is_empty() { vec![] } else { s.split('/').collect() };
    let pl: Vec<&str> = if p.is_empty() { vec![] } else { p.split('/').collect() };
    let i = sl.iter().zip(&pl).take_while(|(a, b)| a == b).count();
    let mut rel: Vec<&str> = vec![".."; sl.len() - i];
    rel.extend_from_slice(&pl[i..]);
    Ok(if rel.is_empty() { ".".into() } else { rel.join("/") })
}

fn stat(p: &str) -> Option<rustix::fs::Stat> { fs_bytes(p).and_then(|b| rustix::fs::stat(as_os(&b)).ok()) }
fn kind(st: &rustix::fs::Stat) -> rustix::fs::FileType { rustix::fs::FileType::from_raw_mode(st.st_mode as _) }
pub fn exists(p: &str) -> bool { stat(p).is_some() }
pub fn isdir(p: &str) -> bool { stat(p).is_some_and(|s| kind(&s).is_dir()) }
pub fn isfile(p: &str) -> bool { stat(p).is_some_and(|s| kind(&s).is_file()) }
