//! atlas-log-hook <config file> <plugin folder> [<python>]: the native half of scripts/log-hook.sh.
//!
//! It does what log_hook.py does, and exits 0 whatever happens, printing nothing. It exits 3,
//! before it reads the event, when Python has to handle it instead: the config needs something
//! only Python can look up. log-hook.sh then starts the Python half with the event still unread.
//! Whether this build matches the plugin folder's sources is `scripts/build-hook.sh --check`'s job.
use atlas_log_hook::{hook, pystr::decode_utf8};
use std::os::unix::ffi::OsStrExt;
use std::time::Duration;

fn main() {
    std::panic::set_hook(Box::new(|_| std::process::exit(0)));
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    if !(3..=4).contains(&args.len()) || !args[1].as_bytes().starts_with(b"/") { std::process::exit(0) }
    // One deadline for all of it, as log_hook.py has: the session end runs in the foreground. It
    // starts first; until the event is being read, the event goes to Python when it strikes.
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(atlas_log_hook::python::DEADLINE));
        std::process::exit(if hook::READING.load(std::sync::atomic::Ordering::SeqCst) { 0 } else { 3 })
    });
    let config = decode_utf8(args[1].as_bytes(), true);
    // A deep event or a long command line recurses deeply, as it does in Python: a large stack.
    let (plugin, py) = (args[2].clone(), args.get(3).cloned());
    let run = move |config: String| matches!(hook::main(&config, &plugin, py.as_deref(), &mut std::io::stdin().lock()), Ok(hook::Outcome::Python));
    let handed_over = match std::thread::Builder::new().stack_size(512 << 20).spawn({ let config = config.clone(); let run = run.clone(); move || run(config) }) {
        Ok(handle) => handle.join().unwrap_or(false),
        Err(_) => run(config),
    };
    std::process::exit(if handed_over { 3 } else { 0 })
}
