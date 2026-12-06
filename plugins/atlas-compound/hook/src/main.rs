//! atlas-log-hook <config file> <plugin folder>: the native half of scripts/log-hook.sh.
//!
//! It does what log_hook.py does, and exits 0 whatever happens, printing nothing. It exits 3,
//! before it reads the event, when Python has to handle it instead: the plugin folder's sources
//! are not the ones it was built from (a plugin update), or the config needs something only
//! Python can look up. log-hook.sh then starts the Python half with the event still unread.
use atlas_log_hook::{hook, pystr::decode_utf8};
use std::io::Write;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::Path;
use std::time::Duration;

/// The files this build was made from, by their path in the plugin folder.
const SOURCES: &[(&str, &[u8])] = &[
    (".claude-plugin/plugin.json", include_bytes!("../../.claude-plugin/plugin.json")),
    ("scripts/log_hook.py", include_bytes!("../../scripts/log_hook.py")),
    ("scripts/log_record.py", include_bytes!("../../scripts/log_record.py")),
    ("scripts/log_redact.py", include_bytes!("../../scripts/log_redact.py")),
    ("scripts/log_lookup.py", include_bytes!("../../scripts/log_lookup.py")),
    ("scripts/log_copies.py", include_bytes!("../../scripts/log_copies.py")),
    ("scripts/log_instructions.py", include_bytes!("../../scripts/log_instructions.py")),
    ("skills/setup/tools/compound_config.py", include_bytes!("../../skills/setup/tools/compound_config.py")),
    ("hook/Cargo.toml", include_bytes!("../Cargo.toml")),
    ("hook/Cargo.lock", include_bytes!("../Cargo.lock")),
    ("hook/gen.py", include_bytes!("../gen.py")),
    ("hook/src/main.rs", include_bytes!("main.rs")),
    ("hook/src/lib.rs", include_bytes!("lib.rs")),
    ("hook/src/config.rs", include_bytes!("config.rs")),
    ("hook/src/copies.rs", include_bytes!("copies.rs")),
    ("hook/src/hook.rs", include_bytes!("hook.rs")),
    ("hook/src/instructions.rs", include_bytes!("instructions.rs")),
    ("hook/src/lookup.rs", include_bytes!("lookup.rs")),
    ("hook/src/paths.rs", include_bytes!("paths.rs")),
    ("hook/src/pyjson.rs", include_bytes!("pyjson.rs")),
    ("hook/src/pyre.rs", include_bytes!("pyre.rs")),
    ("hook/src/pystr.rs", include_bytes!("pystr.rs")),
    ("hook/src/python.rs", include_bytes!("python.rs")),
    ("hook/src/record.rs", include_bytes!("record.rs")),
    ("hook/src/redact.rs", include_bytes!("redact.rs")),
    ("hook/src/sha256.rs", include_bytes!("sha256.rs")),
    ("hook/src/shlex.rs", include_bytes!("shlex.rs")),
    ("hook/src/tables.rs", include_bytes!("tables.rs")),
    ("hook/src/url.rs", include_bytes!("url.rs")),
];

/// Whether every source in the plugin folder is a regular file with this build's bytes. Opened
/// without waiting (a named pipe there must not stall the hook), read no further than its size.
fn built_from(plugin: &Path) -> bool {
    use rustix::fs::{fstat, open, FileType, Mode, OFlags};
    SOURCES.iter().all(|(path, bytes)| {
        let Ok(fd) = open(plugin.join(path), OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC, Mode::empty()) else { return false };
        let Ok(st) = fstat(&fd) else { return false };
        if !FileType::from_raw_mode(st.st_mode as _).is_file() || st.st_size as u64 != bytes.len() as u64 { return false }
        let mut now = vec![0u8; bytes.len()];
        let mut got = 0;
        while got < now.len() {
            match rustix::io::read(&fd, &mut now[got..]) { Ok(0) | Err(_) => return false, Ok(n) => got += n }
        }
        now == *bytes
    })
}

/// This build's own identity: a hash of the sources it was made from, worked out by the compiler
/// (several megabytes of them: past the step count the compiler warns about by default).
#[allow(long_running_const_eval)]
const BUILD: u64 = {
    let mut h = 0xcbf29ce484222325u64;
    let mut i = 0;
    while i < SOURCES.len() {
        let b = SOURCES[i].1;
        let mut k = 0;
        while k < b.len() { h = (h ^ b[k] as u64).wrapping_mul(0x100000001b3); k += 1 }
        i += 1;
    }
    h
};

/// What the file system says about the sources: device, inode, size, change and modification
/// times. A write or a replacement changes the change time, which nothing can set back.
fn stamp(plugin: &Path) -> Option<String> {
    let mut out = String::new();
    for (path, _) in SOURCES {
        let m = std::fs::metadata(plugin.join(path)).ok()?;
        out.push_str(&format!("{path} {} {} {} {}.{} {}.{}\n", m.dev(), m.ino(), m.size(), m.ctime(), m.ctime_nsec(), m.mtime(), m.mtime_nsec()));
    }
    Some(out)
}

/// Whether the plugin folder holds the sources this build was made from. Reading every source
/// costs more than the rest of the hook, so a check that passed leaves the files' stamp next to
/// the binary (`sources-<hash of the folder's path>`), and while the stamp is the same the files
/// are not read again. The stamp is taken before the files are read: a file that changes during
/// the check leaves a stamp that no longer matches.
fn fresh(plugin: &Path) -> bool {
    let Some(now) = stamp(plugin) else { return false };
    let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) else { return built_from(plugin) };
    let hash = plugin.as_os_str().as_bytes().iter().fold(0xcbf29ce484222325u64, |h, &b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    // the stamp names this build too: another build put in this one's place checks the folder again
    let record = dir.join(format!("sources-{hash:016x}-{BUILD:016x}"));
    if std::fs::read(&record).is_ok_and(|r| r == now.as_bytes()) { return true }
    if !built_from(plugin) { return false }
    let tmp = dir.join(format!(".sources-{hash:016x}-{BUILD:016x}.{}", std::process::id()));
    let written = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)
        .and_then(|mut f| f.write_all(now.as_bytes()));
    if written.is_err() || std::fs::rename(&tmp, &record).is_err() { let _ = std::fs::remove_file(&tmp); }
    true
}

fn main() {
    std::panic::set_hook(Box::new(|_| std::process::exit(0)));
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    if args.len() != 3 || !args[1].as_bytes().starts_with(b"/") { std::process::exit(0) }
    // One deadline for all of it, as log_hook.py has: the session end runs in the foreground. It
    // starts first; until the event is being read, the event goes to Python when it strikes.
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(atlas_log_hook::python::DEADLINE));
        std::process::exit(if hook::READING.load(std::sync::atomic::Ordering::SeqCst) { 0 } else { 3 })
    });
    if !fresh(Path::new(&args[2])) { std::process::exit(3) }
    let config = decode_utf8(args[1].as_bytes(), true);
    let plugin = decode_utf8(args[2].as_bytes(), true);
    // A deep event or a long command line recurses deeply, as it does in Python: a large stack.
    let run = |config: String, plugin: String| matches!(hook::main(&config, &plugin, &mut std::io::stdin().lock()), Ok(hook::Outcome::Python));
    let handed_over = match std::thread::Builder::new().stack_size(512 << 20).spawn({ let (config, plugin) = (config.clone(), plugin.clone()); move || run(config, plugin) }) {
        Ok(handle) => handle.join().unwrap_or(false),
        Err(_) => run(config, plugin),
    };
    std::process::exit(if handed_over { 3 } else { 0 })
}
