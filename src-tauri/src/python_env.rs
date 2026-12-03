//! Environment hygiene for app-managed Python runtimes.
//!
//! Linux AppImages built with linuxdeploy export `PYTHONHOME` and `PYTHONPATH`
//! for the AppImage's own bundled interpreter. Those values must not leak into
//! the standalone Python/venv that Guitarist Tools provisions for the extraction
//! engine, otherwise Python looks for its standard library inside the AppImage.

use std::path::Path;
use std::process::Command;

/// Removes Python environment variables injected by GUI launchers.
pub fn sanitize(cmd: &mut Command) {
    cmd.env_remove("PYTHONHOME").env_remove("PYTHONPATH");
}

/// Creates a command for an app-managed runtime executable (Python or uv) with
/// launcher environment removed.
pub fn python_command(bin: &Path) -> Command {
    let mut cmd = Command::new(bin);
    sanitize(&mut cmd);
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_launcher_python_variables() {
        let cmd = python_command(Path::new("python"));
        let removed: Vec<String> = cmd
            .get_envs()
            .filter(|(_, value)| value.is_none())
            .map(|(key, _)| key.to_string_lossy().into_owned())
            .collect();

        assert!(removed.iter().any(|key| key == "PYTHONHOME"));
        assert!(removed.iter().any(|key| key == "PYTHONPATH"));
    }
}
