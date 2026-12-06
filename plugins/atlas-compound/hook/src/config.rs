//! compound_config.py as the hook reads it: one key at a time from the config file, never the
//! environment. `export`, spaces around the name, quotes around the value and byte-order marks
//! are allowed, the last line that sets a key wins, an empty value is no value.
use crate::paths::{home, isabs, realpath};
use crate::pyre::{group, Regex};
use crate::pystr::{decode_utf8, note, strip};
use crate::python::{MACHINE, MACHINE_ID};
use crate::record::Abort;

/// The config file, by its path: read again for every key, as compound_config does, so a file
/// replaced while an event is handled gives the same answers it gives Python.
pub struct Config { path: String }

/// What `str(Path.home())` gives: None where Python raises RuntimeError.
fn path_home() -> Option<String> {
    let h = home()?;
    let h = h.trim_end_matches('/');
    let h = if h.is_empty() { "/" } else { h };
    if h.starts_with('~') { return None }
    let root = if h.starts_with("//") && !h.starts_with("///") { "//" } else if h.starts_with('/') { "/" } else { "" };
    let parts: Vec<&str> = h.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
    let text = format!("{root}{}", parts.join("/"));
    Some(if text.is_empty() { ".".into() } else { text })
}

impl Config {
    pub fn new(path: &str) -> Config { Config { path: path.to_string() } }

    /// The file's lines as text (`_raw` and `_text`), or None when it cannot be used (not a
    /// regular file, not readable): the log is off then, as it is for Python. No file: no lines.
    fn lines(&self) -> Option<Vec<String>> {
        let bytes = crate::paths::os(&self.path).ok()?;
        let path = crate::paths::as_os(&bytes);
        let meta = match std::fs::metadata(path) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && std::fs::symlink_metadata(path).is_err() => return Some(vec![]),
            Err(_) => return None,
        };
        if !meta.is_file() { return None }
        let data = std::fs::read(path).ok()?;
        let mut raw: Vec<&[u8]> = data.split(|&b| b == b'\n').collect();
        if raw.last() == Some(&&b""[..]) { raw.pop(); }
        let lines: Vec<String> = raw.iter().map(|l| decode_utf8(l, false).trim_start_matches('\u{feff}').trim_end_matches('\r').to_string()).collect();
        note(lines.iter().flat_map(|l| l.chars().map(|c| c as u32)));
        Some(lines)
    }

    /// `read_key(name, env=False)`: every line that sets the key is read in order (a value that
    /// cannot be read raises, as in Python), the last one wins, an empty value is None.
    pub fn read_key(&self, name: &str) -> Result<Option<String>, Abort> {
        let re = Regex::new(&format!(r"\s*(?:export\s+)?{name}\s*=(.*)"), false);
        let mut last = None;
        for line in self.lines().ok_or(Abort)? {
            let c: Vec<char> = line.chars().collect();
            let Some(m) = re.match_at(&c, 0) else { continue };
            let raw: String = group(&c, &m, 1).unwrap_or(&[]).iter().collect();
            let mut v = strip(&raw).replace('\r', "");
            let n = v.chars().count();
            if n >= 2 && (v.starts_with('"') || v.starts_with('\'')) && v.chars().next() == v.chars().last() {
                v = v.chars().skip(1).take(n - 2).collect();
            }
            if v == "~" || v.starts_with("~/") { v = format!("{}{}", path_home().ok_or(Abort)?, &v[1..]) }
            last = Some(v);
        }
        Ok(last.filter(|v| !v.is_empty()))
    }

    /// The machine tag: ATLAS_MACHINE, else the one kept in <state folder>/machine-id
    /// (compound_config.machine_id), read as Python reads it: opened without waiting, a regular
    /// file only, its first 64 bytes. None when that file does not exist yet: only Python makes
    /// it, so the event goes to Python. Anything else that is not a tag: nothing is logged.
    pub fn machine(&self) -> Result<Option<String>, Abort> {
        use rustix::fs::{fstat, open, FileType, Mode, OFlags};
        use std::io::Read;
        use std::os::unix::ffi::{OsStrExt, OsStringExt};
        let valid = |tag: String| {
            let c: Vec<char> = tag.chars().collect();
            if Regex::new(MACHINE, false).match_at(&c, 0).is_some() { Ok(Some(tag)) } else { Err(Abort) }
        };
        if let Some(tag) = self.read_key("ATLAS_MACHINE")? { return valid(tag) }
        let mut path = match std::env::var_os("XDG_STATE_HOME").filter(|x| x.as_bytes().starts_with(b"/")) {
            Some(x) => x.into_vec(),
            None => format!("{}/.local/state", path_home().ok_or(Abort)?).into_bytes(),
        };
        path.extend_from_slice(format!("/atlas/compound/{MACHINE_ID}").as_bytes());
        let fd = match open(std::ffi::OsStr::from_bytes(&path), OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC, Mode::empty()) {
            Ok(fd) => fd,
            Err(rustix::io::Errno::NOENT) => return Ok(None),
            Err(_) => return Err(Abort),
        };
        if FileType::from_raw_mode(fstat(&fd).map_err(|_| Abort)?.st_mode) != FileType::RegularFile { return Err(Abort) }
        let mut bytes = Vec::new();
        std::fs::File::from(fd).take(64).read_to_end(&mut bytes).map_err(|_| Abort)?;
        let text: String = bytes.iter().map(|&b| if b < 0x80 { b as char } else { '\u{fffd}' }).collect();
        valid(strip(&text).to_string())
    }

    /// The data folder's `ATLAS_COMPOUND_DATA` when it names another user's home (`~name/...`):
    /// only Python can look that up, so the native hook leaves the event to it.
    pub fn needs_python(&self) -> bool {
        matches!(self.read_key("ATLAS_COMPOUND_DATA"), Ok(Some(v)) if v.starts_with('~'))
    }

    /// `os.path.realpath(log_root())`: ATLAS_COMPOUND_DATA, else the state folder.
    pub fn log_root(&self) -> Result<String, Abort> {
        match self.read_key("ATLAS_COMPOUND_DATA")? {
            Some(v) => { if !isabs(&v) { return Err(Abort) } Ok(realpath(&v)?) }
            None => {
                let state = match std::env::var_os("XDG_STATE_HOME").filter(|x| std::os::unix::ffi::OsStrExt::as_bytes(x.as_os_str()).starts_with(b"/")) {
                    Some(x) => decode_utf8(std::os::unix::ffi::OsStrExt::as_bytes(x.as_os_str()), true),
                    None => format!("{}/.local/state", path_home().ok_or(Abort)?),
                };
                Ok(realpath(&format!("{state}/atlas/compound"))?)
            }
        }
    }
}
