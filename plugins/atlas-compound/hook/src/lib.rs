//! The native build of atlas-compound's session and tool-call log hook. Every module ports one
//! Python module of the plugin (named in its first line); the parity selftest (hook/selftest.py)
//! checks that the two write the same bytes.
pub mod config;
pub mod copies;
pub mod hook;
pub mod instructions;
pub mod lookup;
pub mod paths;
pub mod pyjson;
pub mod pyre;
pub mod pystr;
pub mod python;
pub mod record;
pub mod redact;
pub mod sha256;
pub mod shlex;
pub mod tables;
pub mod url;
