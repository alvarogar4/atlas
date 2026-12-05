//! compound_config.py as the hook reads it: one key at a time from the config file, never the
//! environment. `export`, spaces around the name, quotes around the value and byte-order marks
//! are allowed, the last line that sets a key wins, an empty value is no value.
use crate::paths::{home, isabs, realpath};
use crate::pyre::{group, Regex};
use crate::pystr::{decode_utf8, strip};
use crate::python::MACHINE;
use crate::record::Abort;

pub struct Config { lines: Vec<String> }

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
    /// The file's lines as text, or None when it cannot be used (not there, not a regular file,
    /// not readable): the log is off then, as it is for Python.
    pub fn load(path: &str) -> Option<Config> {
        let bytes = crate::paths::os(path).ok()?;
        let path = crate::paths::as_os(&bytes);
        let meta = std::fs::metadata(path).ok()?;
        if !meta.is_file() { return None }
        let data = std::fs::read(path).ok()?;
        let mut raw: Vec<&[u8]> = data.split(|&b| b == b'\n').collect();
        if raw.last() == Some(&&b""[..]) { raw.pop(); }
        let lines = raw.iter().map(|l| decode_utf8(l, false).trim_start_matches('\u{feff}').trim_end_matches('\r').to_string()).collect();
        Some(Config { lines })
    }

    pub fn read_key(&self, name: &str) -> Result<Option<String>, Abort> {
        let re = Regex::new(&format!(r"\s*(?:export\s+)?{name}\s*=(.*)"), false);
        let mut last = None;
        for line in &self.lines {
            let c: Vec<char> = line.chars().collect();
            if let Some(m) = re.match_at(&c, 0) { last = Some(group(&c, &m, 1).unwrap_or(&[]).iter().collect::<String>()) }
        }
        let Some(raw) = last else { return Ok(None) };
        let mut v = strip(&raw).replace('\r', "");
        let n = v.chars().count();
        if n >= 2 && (v.starts_with('"') || v.starts_with('\'')) && v.chars().next() == v.chars().last() {
            v = v.chars().skip(1).take(n - 2).collect();
        }
        if v == "~" || v.starts_with("~/") { v = format!("{}{}", path_home().ok_or(Abort)?, &v[1..]) }
        Ok(Some(v).filter(|v| !v.is_empty()))
    }

    /// The machine tag: ATLAS_MACHINE, else one made from the host name.
    pub fn machine(&self) -> Result<String, Abort> {
        if let Some(tag) = self.read_key("ATLAS_MACHINE")? {
            let c: Vec<char> = tag.chars().collect();
            return if Regex::new(MACHINE, false).match_at(&c, 0).is_some() { Ok(tag) } else { Err(Abort) };
        }
        let host = decode_utf8(rustix::system::uname().nodename().to_bytes(), true);
        let first: Vec<char> = host.split('.').next().unwrap_or("").to_lowercase().chars().collect();
        let tag: String = Regex::new("[^a-z0-9_-]+", false).sub(&first, "-").into_iter().collect();
        let tag: String = tag.trim_matches(['-', '_']).chars().take(32).collect();
        let tag = tag.trim_end_matches(['-', '_']);
        Ok(if tag.is_empty() { "machine".into() } else { tag.into() })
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
                let state = match std::env::var_os("XDG_STATE_HOME").filter(|x| !x.is_empty()) {
                    Some(x) => decode_utf8(std::os::unix::ffi::OsStrExt::as_bytes(x.as_os_str()), true),
                    None => format!("{}/.local/state", path_home().ok_or(Abort)?),
                };
                Ok(realpath(&format!("{state}/atlas/compound"))?)
            }
        }
    }
}
