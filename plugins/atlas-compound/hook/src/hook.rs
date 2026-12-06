//! log_hook.py: read one event, append one line to <data>/logs/<machine>/<YYYY-MM>/<session>.jsonl.
use crate::config::Config;
use crate::lookup::Brain;
use crate::paths::{as_os, isdir, os, UNSURE};
use crate::pyjson::{loads, JErr, V};
use crate::python::INPUT_MAX;
use crate::record::{build, encode, route, stem, Abort, Route};
use rustix::fs::{openat, Mode, OFlags, CWD};
use rustix::io::Errno;
use std::io::{Read, Write};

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

/// append(): an O_APPEND descriptor, the exclusive flock log_hook.py takes too, the whole line
/// written. An open that fails with ENOENT while another hook creates the same file (macOS) is
/// tried again, OPEN_TRIES in all.
fn append(path: &str, line: &[u8]) -> Result<(), Abort> {
    let flags = OFlags::WRONLY | OFlags::APPEND | OFlags::CREATE | OFlags::CLOEXEC;
    let name = os(path)?;
    let mut tries = crate::python::OPEN_TRIES;
    let fd = loop {
        match openat(CWD, as_os(&name), flags, Mode::from_raw_mode(0o600)) {
            Ok(fd) => break fd,
            Err(Errno::NOENT) if tries > 1 => tries -= 1,
            Err(_) => return Err(Abort),
        }
    };
    rustix::fs::flock(&fd, rustix::fs::FlockOperation::LockExclusive).map_err(|_| Abort)?;
    std::fs::File::from(fd).write_all(line).map_err(|_| Abort)
}

pub enum Outcome { Done, Python }

/// Set when the event starts to be read: until then the event can still go to Python.
pub static READING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The event goes to log_hook.py on the interpreter log-hook.sh read from the config, with the
/// bytes read so far on its stdin; it writes the record. No interpreter: nothing is logged.
fn hand_off(py: Option<&std::ffi::OsStr>, plugin: &std::ffi::OsStr, config: &str, raw: &[u8]) -> Result<Outcome, Abort> {
    use std::os::unix::ffi::OsStrExt;
    use std::process::{Command, Stdio};
    let Some(py) = py.filter(|p| p.as_bytes().starts_with(b"/")) else { return Ok(Outcome::Done) };
    let mut script = plugin.to_os_string();
    script.push("/scripts/log_hook.py");
    let mut child = Command::new(py).arg("-I").arg("-S").arg(script).arg(config).current_dir("/")
        .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|_| Abort)?;
    if let Some(mut stdin) = child.stdin.take() { let _ = stdin.write_all(raw); }
    let _ = child.wait();
    Ok(Outcome::Done)
}

/// main(): everything Python does after its own start, in the same order, for a tool call or a
/// prompt; any other event, and any input this hook reads differently from Python, goes to Python.
pub fn main(config_path: &str, plugin: &std::ffi::OsStr, py: Option<&std::ffi::OsStr>, input: &mut dyn Read) -> Result<Outcome, Abort> {
    let config = Config::new(config_path);
    if config.read_key("ATLAS_COMPOUND_LOG")?.as_deref() != Some("1") { return Ok(Outcome::Done) }
    if config.needs_python() { return Ok(Outcome::Python) }
    // The machine tag, before the event is read: with none kept yet, Python makes it.
    let Some(machine) = config.machine()? else { return Ok(Outcome::Python) };
    let mut raw = Vec::new();
    READING.store(true, std::sync::atomic::Ordering::SeqCst);
    input.take(INPUT_MAX as u64 + 1).read_to_end(&mut raw).map_err(|_| Abort)?;
    if raw.len() > INPUT_MAX { return Ok(Outcome::Done) }
    let event = match loads(&raw) {
        Ok(V::Dict(event)) => event,
        Err(JErr::Unsure) => return hand_off(py, plugin, config_path, &raw),
        _ => return Ok(Outcome::Done),
    };
    match route(&event) {
        Route::Native => {}
        Route::Python => return hand_off(py, plugin, config_path, &raw),
        Route::Nothing => return Ok(Outcome::Done),
    }
    let mut brain = || -> Result<Option<Brain>, Abort> {
        let Some(folder) = config.read_key("ATLAS_BRAIN_PATH")? else { return Ok(None) };
        if !isdir(&folder) { return Ok(None) }
        let qmd = config.read_key("ATLAS_QMD_CMD")?.unwrap_or_default();
        let obsidian = config.read_key("ATLAS_OBSIDIAN_CMD")?.unwrap_or_default();
        Ok(Some(Brain::new(&folder, &qmd, &obsidian)?))
    };
    let built = build(&event, &machine, &mut brain);
    if UNSURE.load(std::sync::atomic::Ordering::SeqCst) { return hand_off(py, plugin, config_path, &raw) }
    let Some(record) = built? else { return Ok(Outcome::Done) };
    let Some(line) = encode(&record) else { return Ok(Outcome::Done) };
    let ts = record.get("ts").and_then(|v| v.str()).unwrap_or("");
    let month: String = ts.chars().take(7).collect();
    let name = format!("{}.jsonl", stem(record.get("session").and_then(|v| v.str()).unwrap_or("")));
    let mut folder = config.log_root()?;
    mkdir(&folder, 0o700, true)?;
    for part in ["logs", &machine, &month] {
        folder = format!("{folder}/{part}");
        mkdir(&folder, 0o700, true)?;
    }
    append(&format!("{folder}/{name}"), &line).map(|_| Outcome::Done)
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
        let path = folder.join("a.jsonl").to_str().unwrap().to_string();
        let writers: Vec<_> = (0..16).map(|w| {
            let path = path.clone();
            std::thread::spawn(move || for seq in 0..200 {
                let mut line = format!("{{\"w\":{w},\"seq\":{seq},\"pad\":\"").into_bytes();
                line.resize(2900, b'x');
                line.extend_from_slice(b"\"}\n");
                append(&path, &line).unwrap();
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
