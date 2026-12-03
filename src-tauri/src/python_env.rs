//! Environment hygiene for app-managed Python runtimes.
//!
//! Linux AppImages export `PYTHONHOME`, `PYTHONPATH`, and an `LD_LIBRARY_PATH`
//! that points at the AppImage's own bundled libraries. Those values must not
//! leak into the standalone Python/venv that Guitarist Tools provisions for the
//! extraction engine: Python would look for its standard library inside the
//! AppImage, and native tools such as ffmpeg would load incompatible copies of
//! system libraries.

use std::path::Path;
use std::process::Command;

/// Removes launcher environment variables that would poison app-managed runtimes.
pub fn sanitize(cmd: &mut Command) {
    cmd.env_remove("PYTHONHOME").env_remove("PYTHONPATH");

    #[cfg(target_os = "linux")]
    if let Some(app_dir) = std::env::var_os("APPDIR") {
        if let Some(library_path) = std::env::var_os("LD_LIBRARY_PATH") {
            let app_dir = Path::new(&app_dir);
            let filtered = filter_appimage_library_path(app_dir, &library_path.to_string_lossy());
            match filtered {
                Some(filtered) => {
                    cmd.env("LD_LIBRARY_PATH", filtered);
                }
                None => {
                    cmd.env_remove("LD_LIBRARY_PATH");
                }
            }
        }
    }
}

/// Creates a command for an app-managed runtime executable (Python or uv) with
/// launcher environment removed.
pub fn python_command(bin: &Path) -> Command {
    let mut cmd = Command::new(bin);
    sanitize(&mut cmd);
    cmd
}

/// Drops `LD_LIBRARY_PATH` entries that live under the AppImage mount.
///
/// Nix and system entries are kept; only the AppImage's bundled copies are
/// removed. Returns `None` when no usable entries remain.
#[cfg(target_os = "linux")]
fn filter_appimage_library_path(app_dir: &Path, value: &str) -> Option<String> {
    let kept: Vec<&str> = value
        .split(':')
        .filter(|entry| !entry.is_empty())
        .filter(|entry| !Path::new(entry).starts_with(app_dir))
        .collect();

    if kept.is_empty() {
        None
    } else {
        Some(kept.join(":"))
    }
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

    #[cfg(target_os = "linux")]
    mod appimage_library_path {
        use super::*;

        #[test]
        fn keeps_system_entries_and_drops_appimage_entries() {
            let app_dir = Path::new("/tmp/.mount_Guitarist/");
            let value = concat!(
                "/tmp/.mount_Guitarist/usr/lib:",
                "/nix/store/gcc/lib:",
                "/tmp/.mount_Guitarist/usr/lib/x86_64-linux-gnu/:",
                "/usr/lib"
            );

            assert_eq!(
                filter_appimage_library_path(app_dir, value).as_deref(),
                Some("/nix/store/gcc/lib:/usr/lib")
            );
        }

        #[test]
        fn drops_everything_when_only_appimage_entries_remain() {
            let app_dir = Path::new("/tmp/.mount_Guitarist");
            let value = "/tmp/.mount_Guitarist/usr/lib:/tmp/.mount_Guitarist/lib";

            assert_eq!(filter_appimage_library_path(app_dir, value), None);
        }

        #[test]
        fn keeps_entries_that_only_share_a_name_prefix() {
            let app_dir = Path::new("/tmp/.mount_Guitarist");
            let value = "/tmp/.mount_Guitarist-old/lib:/usr/lib";

            assert_eq!(
                filter_appimage_library_path(app_dir, value).as_deref(),
                Some("/tmp/.mount_Guitarist-old/lib:/usr/lib")
            );
        }

        #[test]
        fn returns_none_for_empty_path() {
            assert_eq!(
                filter_appimage_library_path(Path::new("/tmp/.mount_Guitarist"), ""),
                None
            );
        }
    }
}
