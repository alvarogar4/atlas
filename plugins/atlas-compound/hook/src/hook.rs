//! log_hook.py: read one event, append one line to <data>/logs/<machine>/<YYYY-MM>/<session>.jsonl.
use crate::config::Config;
use crate::lookup::Brain;
use crate::paths::{as_os, isdir, os};
use crate::pyjson::{loads, V};
use crate::python::INPUT_MAX;
use crate::record::{build, encode, stem, Abort};
use rustix::fd::OwnedFd;
use rustix::fs::{fchmod, fstat, mkdirat, openat, FileType, Mode, OFlags, CWD};
use rustix::io::Errno;
use std::io::Read;

const FOLDER: OFlags = OFlags::RDONLY.union(OFlags::DIRECTORY).union(OFlags::CLOEXEC);

/// `Path(path).mkdir(mode, parents=True, exist_ok=True)`, Python 3.13.
fn mkdir(path: &str, mode: u32, exist_ok: bool) -> Result<(), Abort> {
    let b = os(path)?;
    match rustix::fs::mkdir(as_os(&b), Mode::from_raw_mode(mode as _)) {
        Ok(()) => Ok(()),
        Err(Errno::NOENT) => {
            let parent = match path.rfind('/') { Some(0) => "/", Some(i) => &path[..i], None => "." };
            if parent == path { return Err(Abort) }
            mkdir(parent, 0o777, true)?;
            mkdir(path, mode, exist_ok)
        }
        Err(_) => if exist_ok && isdir(path) { Ok(()) } else { Err(Abort) },
    }
}

fn own(fd: &OwnedFd) -> Result<rustix::fs::Stat, Abort> {
    let st = fstat(fd).map_err(|_| Abort)?;
    if st.st_uid != rustix::process::geteuid().as_raw() { return Err(Abort) }
    Ok(st)
}

/// folder_below(data, parts, create=True): each folder opened from its parent, never through a link.
fn folder_below(data: &str, parts: &[&str]) -> Result<OwnedFd, Abort> {
    let mut fd = openat(CWD, as_os(&os(data)?), FOLDER, Mode::empty()).map_err(|_| Abort)?;
    own(&fd)?;
    for part in parts {
        match mkdirat(&fd, *part, Mode::from_raw_mode(0o700)) { Ok(()) | Err(Errno::EXIST) => {}, Err(_) => return Err(Abort) }
        fd = openat(&fd, *part, FOLDER | OFlags::NOFOLLOW, Mode::empty()).map_err(|_| Abort)?;
        let st = own(&fd)?;
        if st.st_mode as u32 & 0o077 != 0 { fchmod(&fd, Mode::from_raw_mode(0o700)).map_err(|_| Abort)?; }
    }
    Ok(fd)
}

/// append(): one write on an O_APPEND descriptor, into a regular file of the user's with one name.
/// The look at the last byte and the write hold an exclusive flock on the file, the one
/// log_hook.py takes: taken before the size is read, bounded by the deadline. An open that fails
/// with ENOENT while another hook creates the same file (macOS) is tried again, OPEN_TRIES in all.
fn append(dir: &OwnedFd, name: &str, line: &[u8]) -> Result<(), Abort> {
    let flags = OFlags::RDWR | OFlags::APPEND | OFlags::CREATE | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC;
    let name = os(name)?;
    let mut tries = crate::python::OPEN_TRIES;
    let fd = loop {
        match openat(dir, as_os(&name), flags, Mode::from_raw_mode(0o600)) {
            Ok(fd) => break fd,
            Err(Errno::NOENT) if tries > 1 => tries -= 1,
            Err(_) => return Err(Abort),
        }
    };
    if !FileType::from_raw_mode(fstat(&fd).map_err(|_| Abort)?.st_mode as _).is_file() { return Ok(()) }
    rustix::fs::flock(&fd, rustix::fs::FlockOperation::LockExclusive).map_err(|_| Abort)?;
    let st = fstat(&fd).map_err(|_| Abort)?;
    if !FileType::from_raw_mode(st.st_mode as _).is_file() || st.st_nlink != 1 || st.st_uid != rustix::process::geteuid().as_raw() { return Ok(()) }
    if st.st_mode as u32 & 0o077 != 0 { fchmod(&fd, Mode::from_raw_mode(0o600)).map_err(|_| Abort)?; }
    let mut out = Vec::with_capacity(line.len() + 1);
    if st.st_size > 0 {
        let mut last = [0u8; 1];
        let n = rustix::io::pread(&fd, &mut last, st.st_size as u64 - 1).map_err(|_| Abort)?;
        if n != 1 || last[0] != b'\n' { out.push(b'\n') }
    }
    out.extend_from_slice(line);
    let _ = rustix::io::write(&fd, &out);
    Ok(())
}

pub enum Outcome { Done, Python }

/// Set when the event starts to be read: until then the event can still go to Python.
pub static READING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// main(): everything Python does after its own start, in the same order.
pub fn main(config_path: &str, plugin: &str, input: &mut dyn Read) -> Result<Outcome, Abort> {
    let config = Config::new(config_path);
    if config.read_key("ATLAS_COMPOUND_LOG")?.as_deref() != Some("1") { return Ok(Outcome::Done) }
    if config.needs_python() { return Ok(Outcome::Python) }
    let mut raw = Vec::new();
    READING.store(true, std::sync::atomic::Ordering::SeqCst);
    input.take(INPUT_MAX as u64 + 1).read_to_end(&mut raw).map_err(|_| Abort)?;
    if raw.len() > INPUT_MAX { return Ok(Outcome::Done) }
    let Ok(V::Dict(event)) = loads(&raw, true) else { return Ok(Outcome::Done) };
    drop(raw);
    if crate::copies::steps_aside(&event, crate::record::agent_of(&event), plugin) { return Ok(Outcome::Done) }
    let machine = config.machine()?;
    let mut brain = || -> Result<Option<Brain>, Abort> {
        let Some(folder) = config.read_key("ATLAS_BRAIN_PATH")? else { return Ok(None) };
        if !isdir(&folder) { return Ok(None) }
        let qmd = config.read_key("ATLAS_QMD_CMD")?.unwrap_or_default();
        let obsidian = config.read_key("ATLAS_OBSIDIAN_CMD")?.unwrap_or_default();
        Ok(Some(Brain::new(&folder, &qmd, &obsidian)?))
    };
    let Some(record) = build(&event, &machine, &mut brain)? else { return Ok(Outcome::Done) };
    let Some(line) = encode(&record) else { return Ok(Outcome::Done) };
    let ts = record.get("ts").and_then(|v| v.str()).unwrap_or("");
    let month: String = ts.chars().take(7).collect();
    let name = format!("{}.jsonl", stem(record.get("session").and_then(|v| v.str()).unwrap_or("")));
    let root = config.log_root()?;
    mkdir(&root, 0o700, true)?;
    let dir = folder_below(&root, &["logs", &machine, &month])?;
    append(&dir, &name, &line)
        .map(|_| Outcome::Done)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Many writers appending to one file at once, as the hooks of one session do: every line
    /// whole, none empty, the count exact (16 threads, each opening the file for every line).
    #[test]
    fn concurrent_appends_leave_no_empty_line() {
        let folder = std::env::temp_dir().join(format!("atlas-hook-append-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let dir = std::sync::Arc::new(openat(CWD, &folder, FOLDER, Mode::empty()).unwrap());
        let writers: Vec<_> = (0..16).map(|w| {
            let dir = dir.clone();
            std::thread::spawn(move || for seq in 0..200 {
                let mut line = format!("{{\"w\":{w},\"seq\":{seq},\"pad\":\"").into_bytes();
                line.resize(2900, b'x');
                line.extend_from_slice(b"\"}\n");
                append(&dir, "a.jsonl", &line).unwrap();
            })
        }).collect();
        for w in writers { w.join().unwrap() }
        let data = std::fs::read(folder.join("a.jsonl")).unwrap();
        std::fs::remove_dir_all(&folder).unwrap();
        let lines: Vec<&[u8]> = data.split(|&b| b == b'\n').collect();
        assert_eq!(lines.last().map(|l| l.len()), Some(0), "ends with a newline");
        let lines = &lines[..lines.len() - 1];
        assert_eq!(lines.iter().filter(|l| l.is_empty()).count(), 0, "no empty line");
        assert_eq!(lines.len(), 3200, "16 writers x 200 lines");
        assert!(lines.iter().all(|l| l.len() == 2902), "every line whole");
    }
}
