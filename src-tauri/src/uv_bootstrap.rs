//! Self-contained Astral `uv` bootstrapper for zero-prerequisite Python provisioning.
//!
//! Ensures users installing the desktop bundle NEVER have to pre-install system Python,
//! Homebrew, winget, or Xcode Command Line Tools. On first engine setup, downloads Astral's
//! standalone `uv` binary into `<app_data_dir>/bin/` and provisions an isolated relocatable
//! Python 3.12 runtime inside `<app_data_dir>/python/`.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use tauri::{AppHandle, Emitter};

use crate::storage::DesktopStorage;

const UV_RELEASE_BASE: &str = "https://github.com/astral-sh/uv/releases/latest/download";
const MANAGED_PYTHON_VERSION: &str = "3.12";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UvAssetSpec {
    pub archive_name: &'static str,
    pub binary_name: &'static str,
    pub is_zip: bool,
}

/// Returns the Astral `uv` release asset spec for the specified OS and CPU architecture.
pub fn resolve_uv_asset(os: &str, arch: &str) -> Option<UvAssetSpec> {
    match (os, arch) {
        ("macos", "aarch64") => Some(UvAssetSpec {
            archive_name: "uv-aarch64-apple-darwin.tar.gz",
            binary_name: "uv",
            is_zip: false,
        }),
        ("macos", "x86_64") => Some(UvAssetSpec {
            archive_name: "uv-x86_64-apple-darwin.tar.gz",
            binary_name: "uv",
            is_zip: false,
        }),
        ("windows", "x86_64") => Some(UvAssetSpec {
            archive_name: "uv-x86_64-pc-windows-msvc.zip",
            binary_name: "uv.exe",
            is_zip: true,
        }),
        ("windows", "aarch64") => Some(UvAssetSpec {
            archive_name: "uv-aarch64-pc-windows-msvc.zip",
            binary_name: "uv.exe",
            is_zip: true,
        }),
        ("linux", "x86_64") => Some(UvAssetSpec {
            archive_name: "uv-x86_64-unknown-linux-gnu.tar.gz",
            binary_name: "uv",
            is_zip: false,
        }),
        ("linux", "aarch64") => Some(UvAssetSpec {
            archive_name: "uv-aarch64-unknown-linux-gnu.tar.gz",
            binary_name: "uv",
            is_zip: false,
        }),
        _ => None,
    }
}

pub fn uv_binary_path(storage: &DesktopStorage) -> PathBuf {
    let name = if cfg!(target_os = "windows") { "uv.exe" } else { "uv" };
    storage.data_dir().join("bin").join(name)
}

pub fn managed_python_dir(storage: &DesktopStorage) -> PathBuf {
    storage.data_dir().join("python")
}

/// Finds an already-available `uv` binary (app-local cache first, then PATH).
pub fn find_existing_uv(storage: &DesktopStorage, path_env: &str) -> Option<PathBuf> {
    let local = uv_binary_path(storage);
    if local.is_file() && probe_uv(&local, path_env) {
        return Some(local);
    }

    let mut candidates = vec![PathBuf::from(if cfg!(target_os = "windows") {
        "uv.exe"
    } else {
        "uv"
    })];
    #[cfg(not(target_os = "windows"))]
    if let Ok(home) = std::env::var("HOME") {
        candidates.push(PathBuf::from(&home).join(".local/bin/uv"));
        candidates.push(PathBuf::from(&home).join(".cargo/bin/uv"));
    }

    candidates
        .into_iter()
        .find(|cand| (!cand.is_absolute() || cand.is_file()) && probe_uv(cand, path_env))
}

/// Ensures Astral's standalone `uv` binary exists, downloading it automatically if absent.
pub fn ensure_uv_binary(
    app: &AppHandle,
    storage: &DesktopStorage,
    path_env: &str,
) -> Result<PathBuf, String> {
    if let Some(existing) = find_existing_uv(storage, path_env) {
        return Ok(existing);
    }

    let spec = resolve_uv_asset(std::env::consts::OS, std::env::consts::ARCH).ok_or_else(|| {
        format!(
            "No standalone uv archive available for {}/{}",
            std::env::consts::OS,
            std::env::consts::ARCH
        )
    })?;

    let bin_dir = storage.data_dir().join("bin");
    fs::create_dir_all(&bin_dir)
        .map_err(|e| format!("Failed to create app bin directory: {e}"))?;

    let archive_path = bin_dir.join(spec.archive_name);
    let url = format!("{UV_RELEASE_BASE}/{}", spec.archive_name);
    let _ = app.emit(
        "tracks:setup-log",
        "Downloading self-contained Python manager (uv) into desktop app data...",
    );

    download_file(&url, &archive_path, path_env)?;
    let extract_dir = bin_dir.join("uv-unpack");
    let _ = fs::remove_dir_all(&extract_dir);
    fs::create_dir_all(&extract_dir)
        .map_err(|e| format!("Failed to create unpack directory: {e}"))?;

    let unpack_res = extract_archive(&archive_path, &extract_dir, spec.is_zip, path_env);
    let _ = fs::remove_file(&archive_path);
    unpack_res?;

    let found = find_file_recursive(&extract_dir, spec.binary_name)
        .ok_or_else(|| format!("Downloaded archive did not contain `{}`.", spec.binary_name))?;
    let target = uv_binary_path(storage);
    fs::copy(&found, &target).map_err(|e| format!("Failed to install uv binary: {e}"))?;
    let _ = fs::remove_dir_all(&extract_dir);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o755));
    }

    if !probe_uv(&target, path_env) {
        return Err("Downloaded uv binary failed self-check.".to_string());
    }
    Ok(target)
}

/// Creates a self-contained virtual environment using Astral's managed Python 3.12 runtime.
pub fn create_managed_venv(
    app: &AppHandle,
    uv_bin: &Path,
    storage: &DesktopStorage,
    path_env: &str,
) -> Result<(), String> {
    let venv_dir = storage.tracks_venv_dir();
    let py_dir = managed_python_dir(storage);
    fs::create_dir_all(&py_dir)
        .map_err(|e| format!("Failed to create managed Python directory: {e}"))?;

    let _ = app.emit(
        "tracks:setup-log",
        format!(
            "Provisioning self-contained Python {MANAGED_PYTHON_VERSION} runtime in {}...",
            venv_dir.display()
        ),
    );

    let mut cmd = Command::new(uv_bin);
    cmd.args([
        "venv",
        "--python",
        MANAGED_PYTHON_VERSION,
        "--managed-python",
        "--seed",
        &venv_dir.to_string_lossy(),
    ])
    .env("PATH", path_env)
    .env("UV_PYTHON_INSTALL_DIR", &py_dir);
    apply_no_window(&mut cmd);

    let output = cmd
        .output()
        .map_err(|e| format!("Running uv venv failed: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("unknown uv error");
        return Err(format!("uv venv provisioning failed: {detail}"));
    }
    Ok(())
}

/// Installs packages or a requirements file into `venv_python` using `uv pip install`.
pub fn uv_pip_install(
    uv_bin: &Path,
    venv_python: &Path,
    storage: &DesktopStorage,
    extra_args: &[&str],
    cwd: &Path,
    path_env: &str,
    error_prefix: &str,
) -> Result<(), String> {
    let mut cmd = Command::new(uv_bin);
    cmd.args(["pip", "install", "--python", &venv_python.to_string_lossy()])
        .args(extra_args)
        .current_dir(cwd)
        .env("PATH", path_env)
        .env("UV_PYTHON_INSTALL_DIR", managed_python_dir(storage));
    apply_no_window(&mut cmd);

    let output = cmd
        .output()
        .map_err(|e| format!("{error_prefix}: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("unknown error");
        return Err(format!("{error_prefix}: {detail}"));
    }
    Ok(())
}

fn probe_uv(bin: &Path, path_env: &str) -> bool {
    let mut cmd = Command::new(bin);
    cmd.arg("--version")
        .env("PATH", path_env)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    cmd.status().map(|s| s.success()).unwrap_or(false)
}

fn download_file(url: &str, dest: &Path, path_env: &str) -> Result<(), String> {
    let mut cmd = Command::new("curl");
    cmd.args([
        "-fsSL",
        "--retry",
        "2",
        "--connect-timeout",
        "15",
        "-o",
        &dest.to_string_lossy(),
        url,
    ])
    .env("PATH", path_env);
    apply_no_window(&mut cmd);

    if let Ok(out) = cmd.output() {
        if out.status.success() && dest.is_file() {
            return Ok(());
        }
    }

    #[cfg(target_os = "windows")]
    {
        let ps_script = format!(
            "Invoke-WebRequest -UseBasicParsing -Uri '{}' -OutFile '{}'",
            url,
            dest.to_string_lossy()
        );
        let mut ps = Command::new("powershell");
        ps.args(["-NoProfile", "-Command", &ps_script]);
        apply_no_window(&mut ps);
        let out = ps
            .output()
            .map_err(|e| format!("Failed to download uv via PowerShell: {e}"))?;
        if out.status.success() && dest.is_file() {
            return Ok(());
        }
    }

    Err(format!("Failed to download uv archive from {url}."))
}

fn extract_archive(
    archive: &Path,
    out_dir: &Path,
    is_zip: bool,
    path_env: &str,
) -> Result<(), String> {
    let mut cmd = Command::new("tar");
    if is_zip {
        cmd.args([
            "-xf",
            &archive.to_string_lossy(),
            "-C",
            &out_dir.to_string_lossy(),
        ]);
    } else {
        cmd.args([
            "-xzf",
            &archive.to_string_lossy(),
            "-C",
            &out_dir.to_string_lossy(),
        ]);
    }
    cmd.env("PATH", path_env);
    apply_no_window(&mut cmd);

    let out = cmd
        .output()
        .map_err(|e| format!("Failed to unpack uv archive: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("Failed to extract uv archive: {}", stderr.trim()));
    }
    Ok(())
}

fn find_file_recursive(dir: &Path, target_name: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() && path.file_name().and_then(|n| n.to_str()) == Some(target_name) {
            return Some(path);
        }
        if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, target_name) {
                return Some(found);
            }
        }
    }
    None
}

fn apply_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_uv_assets_for_all_desktop_platforms() {
        let mac = resolve_uv_asset("macos", "aarch64").expect("mac arm64");
        assert_eq!(mac.archive_name, "uv-aarch64-apple-darwin.tar.gz");
        assert!(!mac.is_zip);

        let win = resolve_uv_asset("windows", "x86_64").expect("win x64");
        assert_eq!(win.archive_name, "uv-x86_64-pc-windows-msvc.zip");
        assert!(win.is_zip);
        assert_eq!(win.binary_name, "uv.exe");

        let lin = resolve_uv_asset("linux", "x86_64").expect("linux x64");
        assert_eq!(lin.archive_name, "uv-x86_64-unknown-linux-gnu.tar.gz");
        assert!(resolve_uv_asset("freebsd", "riscv64").is_none());
    }
}
