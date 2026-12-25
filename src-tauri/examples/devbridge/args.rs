//! Command line and the data-directory guard.

use std::path::{Component, Path, PathBuf};

/// Written into every data directory the bridge creates; an existing directory without it is refused.
pub const MARKER: &str = ".ultranote-devbridge";

/// Shown for `--help` and after a usage error.
pub const USAGE: &str = "\
devbridge: serves the real Ultranote backend to a browser on 127.0.0.1. Development only, macOS only.

  --data-dir DIR     required: a new, empty or earlier devbridge directory (never anything under a Library folder)
  --port N           bridge port (default: any free one)
  --origin-port N    port of the front end that may call the bridge (repeatable)
  --ready-file FILE  write { port, token, instance, pid } there as JSON once the bridge answers
  --exit-with-stdin  quit cleanly when standard input closes
  --network          let the backend reach the internet (default: refused, as if the Mac were offline)";

/// Parsed command line.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Args {
    /// `--data-dir`, as given.
    pub data_dir: PathBuf,
    /// `--port`; 0 picks a free one.
    pub port: u16,
    /// `--origin-port`s.
    pub origin_ports: Vec<u16>,
    /// `--ready-file`.
    pub ready_file: Option<PathBuf>,
    /// `--exit-with-stdin`.
    pub exit_with_stdin: bool,
    /// `--network`.
    pub network: bool,
}

/// Parses the arguments after the program name.
pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Args, String> {
    let mut out = Args::default();
    let mut it = args.into_iter();
    let mut data_dir = None;
    while let Some(a) = it.next() {
        let mut value = |name: &str| it.next().ok_or(format!("{name} needs a value"));
        let port = |v: String, name: &str| {
            v.parse::<u16>()
                .map_err(|_| format!("{name}: {v:?} is not a port"))
        };
        match a.as_str() {
            "--data-dir" => data_dir = Some(PathBuf::from(value("--data-dir")?)),
            "--port" => out.port = port(value("--port")?, "--port")?,
            "--origin-port" => out
                .origin_ports
                .push(port(value("--origin-port")?, "--origin-port")?),
            "--ready-file" => out.ready_file = Some(PathBuf::from(value("--ready-file")?)),
            "--exit-with-stdin" => out.exit_with_stdin = true,
            "--network" => out.network = true,
            // Read by AppKit from the command line, not by the bridge (see sandbox.rs).
            "-NSAppSleepDisabled" => {
                value("-NSAppSleepDisabled")?;
            }
            other => return Err(format!("unknown argument {other:?}")),
        }
    }
    out.data_dir = data_dir.ok_or("--data-dir is required")?;
    Ok(out)
}

/// Checks and creates the data directory, returning its canonical path.
///
/// The app tightens the permissions of everything in its data directory and writes vaults there, so a wrong path is
/// costly: only an absolute path outside every `Library` folder is accepted, and only when it is new, empty, or was
/// made by the bridge before (it holds [`MARKER`]).
pub fn prepare_data_dir(given: &Path, home: &Path) -> Result<PathBuf, String> {
    let shown = given.display();
    if !given.is_absolute() {
        return Err(format!("--data-dir must be an absolute path, not {shown}"));
    }
    if given.components().any(|c| c == Component::ParentDir) {
        return Err(format!("--data-dir must not contain \"..\": {shown}"));
    }
    let resolved = resolve(given)?;
    if in_library(given) || in_library(&resolved) {
        return Err(format!(
            "--data-dir must not be inside a Library folder: {}",
            resolved.display()
        ));
    }
    let home = resolve(home)?;
    if home.starts_with(&resolved) {
        return Err(format!(
            "--data-dir must not be the home folder or contain it: {}",
            resolved.display()
        ));
    }
    let marker = resolved.join(MARKER);
    if resolved.exists() && !marker.is_file() {
        let mut entries = std::fs::read_dir(&resolved)
            .map_err(|e| format!("--data-dir {}: {e}", resolved.display()))?;
        if entries.next().is_some() {
            return Err(format!(
                "--data-dir {} holds files the bridge did not make; choose a new or empty folder",
                resolved.display()
            ));
        }
    }
    std::fs::create_dir_all(&resolved).map_err(|e| format!("{}: {e}", resolved.display()))?;
    std::fs::write(
        &marker,
        "Made by src-tauri/examples/devbridge. Safe to delete.\n",
    )
    .map_err(|e| format!("{}: {e}", marker.display()))?;
    Ok(resolved)
}

/// `true` when any folder on the path is called `Library` (macOS file names ignore case).
fn in_library(path: &Path) -> bool {
    path.components().any(|c| {
        c.as_os_str()
            .to_string_lossy()
            .eq_ignore_ascii_case("library")
    })
}

/// Canonicalises the part of `path` that exists, so a link can not lead somewhere else, and keeps the rest.
fn resolve(path: &Path) -> Result<PathBuf, String> {
    let mut rest = Vec::new();
    let mut at = path;
    loop {
        match std::fs::canonicalize(at) {
            Ok(mut p) => {
                p.extend(rest.iter().rev());
                return Ok(p);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && !at.is_symlink() => {
                let (Some(parent), Some(name)) = (at.parent(), at.file_name()) else {
                    return Err(format!("{}: {e}", path.display()));
                };
                rest.push(name);
                at = parent;
            }
            Err(e) => return Err(format!("{}: {e}", at.display())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_arguments() {
        let v = |s: &str| s.split_whitespace().map(str::to_owned).collect::<Vec<_>>();
        let a = parse(v(
            "--data-dir /tmp/x --port 7 --origin-port 1 --origin-port 2 --network",
        ))
        .unwrap();
        assert_eq!(a.data_dir, PathBuf::from("/tmp/x"));
        assert_eq!((a.port, a.origin_ports), (7, vec![1, 2]));
        assert!(a.network && !a.exit_with_stdin);
        assert!(parse(v("--port 7")).is_err());
        assert!(parse(v("--data-dir")).is_err());
        assert!(parse(v("--data-dir /tmp/x --port banana")).is_err());
        assert!(parse(v("--data-dir /tmp/x --what")).is_err());
    }

    #[test]
    fn refuses_unsafe_data_directories() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        std::fs::create_dir_all(home.join("Library/Application Support")).unwrap();
        std::fs::create_dir_all(home.join("Documents")).unwrap();
        std::fs::write(home.join("Documents/letter.txt"), "x").unwrap();
        let no = |p: PathBuf| prepare_data_dir(&p, &home).unwrap_err();
        assert!(no(home.join("Library/x")).contains("Library"));
        assert!(no(home.join("LIBRARY/x")).contains("Library"));
        assert!(no(home.join("Documents")).contains("did not make"));
        assert!(no(home.clone()).contains("home folder"));
        assert!(no(tmp.path().to_path_buf()).contains("home folder"));
        assert!(no(home.join("Documents/../x")).contains(".."));
        assert!(no(PathBuf::from("relative")).contains("absolute"));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(home.join("Library"), home.join("link")).unwrap();
            assert!(no(home.join("link/x")).contains("Library"));
        }
        assert!(!home.join("Library/x").exists());
    }

    #[test]
    fn accepts_new_empty_and_own_directories() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        std::fs::create_dir_all(&home).unwrap();
        let dir = tmp.path().join("a/b");
        let made = prepare_data_dir(&dir, &home).unwrap();
        std::fs::write(made.join("vault"), "x").unwrap();
        assert_eq!(prepare_data_dir(&dir, &home).unwrap(), made);
    }
}
