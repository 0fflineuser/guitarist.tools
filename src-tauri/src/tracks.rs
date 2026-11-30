use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::storage::DesktopStorage;

const STARTUP_TIMEOUT_SECS: u64 = 15;
const STARTUP_POLL_MS: u64 = 150;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TracksEngineStatus {
    pub running: bool,
    pub api_url: Option<String>,
    pub python_ready: bool,
    pub beat_tracker_ready: bool,
    pub ffmpeg_ready: bool,
    pub python_path: Option<String>,
    pub engine_dir: Option<String>,
    pub storage_dir: String,
    pub models_cache_dir: String,
    pub is_setting_up: bool,
    pub error: Option<String>,
}

struct RunningProcess {
    child: Child,
    port: u16,
    python_path: PathBuf,
    storage_dir: PathBuf,
}

#[derive(Default)]
struct ManagerState {
    process: Option<RunningProcess>,
    is_setting_up: bool,
    last_error: Option<String>,
}

/// Manages the lifecycle of the local Python FastAPI stem-separation sidecar.
pub struct TracksEngineManager {
    state: Mutex<ManagerState>,
}

impl TracksEngineManager {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(ManagerState::default()),
        }
    }

    pub fn status(&self, app: &AppHandle, storage: &DesktopStorage) -> TracksEngineStatus {
        let engine_dir = resolve_engine_dir(app);
        let storage_dir = storage.tracks_dir();
        let models_dir = storage.models_cache_dir();
        let ffmpeg_ready = has_ffmpeg();

        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        prune_exited_process(&mut guard);

        if let Some(proc) = &guard.process {
            let beat_tracker_ready = is_python_with_beat_this(&proc.python_path);
            return TracksEngineStatus {
                running: true,
                api_url: Some(format!("http://127.0.0.1:{}/api", proc.port)),
                python_ready: true,
                beat_tracker_ready,
                ffmpeg_ready,
                python_path: Some(proc.python_path.to_string_lossy().to_string()),
                engine_dir: engine_dir.map(|p| p.to_string_lossy().to_string()),
                storage_dir: storage_dir.to_string_lossy().to_string(),
                models_cache_dir: models_dir.to_string_lossy().to_string(),
                is_setting_up: guard.is_setting_up,
                error: guard.last_error.clone(),
            };
        }

        let detected_python = find_ready_python(storage, engine_dir.as_deref());
        let beat_tracker_ready = detected_python
            .as_deref()
            .map(is_python_with_beat_this)
            .unwrap_or(false);
        TracksEngineStatus {
            running: false,
            api_url: None,
            python_ready: detected_python.is_some(),
            beat_tracker_ready,
            ffmpeg_ready,
            python_path: detected_python.map(|p| p.to_string_lossy().to_string()),
            engine_dir: engine_dir.map(|p| p.to_string_lossy().to_string()),
            storage_dir: storage_dir.to_string_lossy().to_string(),
            models_cache_dir: models_dir.to_string_lossy().to_string(),
            is_setting_up: guard.is_setting_up,
            error: guard.last_error.clone(),
        }
    }

    pub fn ensure_started(
        &self,
        app: &AppHandle,
        storage: &DesktopStorage,
    ) -> Result<TracksEngineStatus, String> {
        let engine_dir = resolve_engine_dir(app).ok_or_else(|| {
            "Bundled Track Extraction engine directory was not found.".to_string()
        })?;
        let storage_dir = storage.tracks_dir();
        let models_dir = storage.models_cache_dir();

        {
            let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            prune_exited_process(&mut guard);
            if let Some(proc) = &guard.process {
                if proc.storage_dir == storage_dir {
                    drop(guard);
                    return Ok(self.status(app, storage));
                }
            }
        }

        // Stop if running against an older data directory
        self.stop();

        let python_path = find_ready_python(storage, Some(&engine_dir)).ok_or_else(|| {
            "Python stem separation runtime is not installed yet. Click 'Install Extraction Engine' to set it up automatically.".to_string()
        })?;

        let port = pick_ephemeral_port()?;
        let mut child = spawn_uvicorn(&python_path, &engine_dir, &storage_dir, &models_dir, port)?;

        if let Err(err) = wait_for_port_ready(&mut child, port) {
            let _ = child.kill();
            let _ = child.wait();
            if let Ok(mut guard) = self.state.lock() {
                guard.last_error = Some(err.clone());
            }
            return Err(err);
        }

        {
            let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            guard.last_error = None;
            guard.process = Some(RunningProcess {
                child,
                port,
                python_path,
                storage_dir,
            });
        }

        Ok(self.status(app, storage))
    }

    pub fn setup_engine(
        &self,
        app: &AppHandle,
        storage: &DesktopStorage,
    ) -> Result<TracksEngineStatus, String> {
        let engine_dir = resolve_engine_dir(app)
            .ok_or_else(|| "Track Extraction engine files were not found.".to_string())?;

        {
            let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            if guard.is_setting_up {
                return Err("Extraction engine setup is already in progress.".to_string());
            }
            guard.is_setting_up = true;
            guard.last_error = None;
        }

        // Stop any running sidecar before installing or upgrading its Python environment
        self.stop();
        let result = run_venv_setup(app, storage, &engine_dir);

        {
            let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            guard.is_setting_up = false;
            if let Err(err) = &result {
                guard.last_error = Some(err.clone());
            }
        }

        result?;
        self.ensure_started(app, storage)
    }

    pub fn stop(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(mut proc) = guard.process.take() {
            let _ = proc.child.kill();
            let _ = proc.child.wait();
        }
    }
}

impl Drop for TracksEngineManager {
    fn drop(&mut self) {
        self.stop();
    }
}

fn prune_exited_process(state: &mut ManagerState) {
    let exited = state
        .process
        .as_mut()
        .and_then(|proc| proc.child.try_wait().ok().flatten())
        .is_some();
    if exited {
        state.process = None;
    }
}

fn resolve_engine_dir(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        let bundled = resource_dir.join("tracks-engine");
        if bundled.join("app").join("main.py").is_file() {
            return Some(bundled);
        }
    }

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let dev_engine = manifest_dir.join("tracks-engine");
    if dev_engine.join("app").join("main.py").is_file() {
        return Some(dev_engine);
    }

    None
}

fn venv_python_path(venv_dir: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        venv_dir.join("Scripts").join("python.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        venv_dir.join("bin").join("python")
    }
}

fn find_ready_python(storage: &DesktopStorage, engine_dir: Option<&Path>) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(explicit) = std::env::var("GUITARIST_TOOLS_TRACKS_PYTHON") {
        if !explicit.trim().is_empty() {
            candidates.push(PathBuf::from(explicit));
        }
    }

    candidates.push(venv_python_path(&storage.tracks_venv_dir()));

    if let Some(dir) = engine_dir {
        candidates.push(venv_python_path(&dir.join(".venv")));
    }

    // Optional dev convenience: reuse sibling ../tracks/backend/.venv when present locally
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(projects_dir) = manifest_dir.parent().and_then(|p| p.parent()) {
        candidates.push(venv_python_path(
            &projects_dir.join("tracks").join("backend").join(".venv"),
        ));
    }

    candidates.extend(system_python_candidates());

    candidates
        .into_iter()
        .find(|candidate| is_python_with_tracks_deps(candidate))
}

fn system_python_candidates() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        vec![PathBuf::from("python"), PathBuf::from("python3")]
    }
    #[cfg(not(target_os = "windows"))]
    {
        vec![
            PathBuf::from("/opt/homebrew/bin/python3.12"),
            PathBuf::from("/opt/homebrew/bin/python3.13"),
            PathBuf::from("/opt/homebrew/bin/python3.11"),
            PathBuf::from("/opt/homebrew/bin/python3"),
            PathBuf::from("/usr/local/bin/python3"),
            PathBuf::from("python3"),
            PathBuf::from("python"),
        ]
    }
}

fn is_python_with_tracks_deps(python: &Path) -> bool {
    if python.is_absolute() && !python.is_file() {
        return false;
    }
    Command::new(python)
        .args(["-c", "import fastapi, uvicorn, audio_separator, soundfile, scipy"])
        .env("PATH", augmented_path_env())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn is_python_with_beat_this(python: &Path) -> bool {
    if python.is_absolute() && !python.is_file() {
        return false;
    }
    Command::new(python)
        .args(["-c", "import beat_this"])
        .env("PATH", augmented_path_env())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn find_base_python() -> Option<PathBuf> {
    system_python_candidates().into_iter().find(|candidate| {
        if candidate.is_absolute() && !candidate.is_file() {
            return false;
        }
        Command::new(candidate)
            .args([
                "-c",
                "import sys; assert (3, 11) <= sys.version_info[:2] < (3, 14)",
            ])
            .env("PATH", augmented_path_env())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    })
}

fn has_ffmpeg() -> bool {
    let path_env = augmented_path_env();
    let check = |bin: &str| {
        Command::new(bin)
            .arg("-version")
            .env("PATH", &path_env)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    };
    check("ffmpeg") && check("ffprobe")
}

fn augmented_path_env() -> String {
    let base = std::env::var("PATH").unwrap_or_default();
    #[cfg(target_os = "macos")]
    {
        let extras = ["/opt/homebrew/bin", "/usr/local/bin"];
        let mut parts: Vec<String> = if base.is_empty() {
            Vec::new()
        } else {
            vec![base]
        };
        for extra in extras {
            if !parts.iter().any(|p| p.split(':').any(|seg| seg == extra)) {
                parts.push(extra.to_string());
            }
        }
        parts.join(":")
    }
    #[cfg(not(target_os = "macos"))]
    {
        base
    }
}

fn pick_ephemeral_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to allocate local port for Track Extraction: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to inspect allocated local port: {e}"))?
        .port();
    Ok(port)
}

fn spawn_uvicorn(
    python_path: &Path,
    engine_dir: &Path,
    storage_dir: &Path,
    models_dir: &Path,
    port: u16,
) -> Result<Child, String> {
    let db_path = storage_dir.join("jobs.sqlite3");
    Command::new(python_path)
        .args([
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--log-level",
            "warning",
        ])
        .current_dir(engine_dir)
        .env("PATH", augmented_path_env())
        .env("TRACKS_STORAGE_DIR", storage_dir)
        .env("TRACKS_DB_PATH", db_path)
        .env("TRACKS_MODELS_DIR", models_dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to launch Track Extraction engine: {e}"))
}

fn wait_for_port_ready(child: &mut Child, port: u16) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(STARTUP_TIMEOUT_SECS);
    while Instant::now() < deadline {
        if let Ok(Some(exit)) = child.try_wait() {
            return Err(format!(
                "Track Extraction engine exited during startup (status: {exit})."
            ));
        }
        if TcpStream::connect_timeout(
            &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
            Duration::from_millis(120),
        )
        .is_ok()
        {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(STARTUP_POLL_MS));
    }
    Err("Track Extraction engine timed out waiting to listen on localhost.".to_string())
}

fn run_venv_setup(
    app: &AppHandle,
    storage: &DesktopStorage,
    engine_dir: &Path,
) -> Result<(), String> {
    let venv_dir = storage.tracks_venv_dir();
    let venv_python = venv_python_path(&venv_dir);

    if !venv_python.is_file() {
        let base_python = find_base_python().ok_or_else(|| {
            "Python 3.11–3.13 was not found on this machine. Install Python 3.12 (e.g. `brew install python@3.12`) and try again.".to_string()
        })?;
        let _ = app.emit(
            "tracks:setup-log",
            format!("Creating local Python environment in {}...", venv_dir.display()),
        );
        run_checked_step(
            &base_python,
            &["-m", "venv", &venv_dir.to_string_lossy()],
            engine_dir,
            "Creating virtual environment failed",
        )?;
    }

    let _ = app.emit(
        "tracks:setup-log",
        "Installing FastAPI, HT-Demucs, BS-RoFormer, Beat This! (final0), and DSP dependencies...",
    );
    run_checked_step(
        &venv_python,
        &["-m", "pip", "install", "--upgrade", "pip"],
        engine_dir,
        "Upgrading pip failed",
    )?;
    run_checked_step(
        &venv_python,
        &["-m", "pip", "install", "."],
        engine_dir,
        "Installing Track Extraction dependencies failed",
    )?;

    let _ = app.emit("tracks:setup-log", "Extraction engine ready — starting service...");
    Ok(())
}

fn run_checked_step(
    bin: &Path,
    args: &[&str],
    cwd: &Path,
    error_prefix: &str,
) -> Result<(), String> {
    let output = Command::new(bin)
        .args(args)
        .current_dir(cwd)
        .env("PATH", augmented_path_env())
        .output()
        .map_err(|e| format!("{error_prefix}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.lines().last().unwrap_or("unknown error");
        return Err(format!("{error_prefix}: {detail}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_valid_ephemeral_port() {
        let port = pick_ephemeral_port().expect("binds ephemeral port");
        assert!(port > 0);
    }

    #[test]
    fn resolves_venv_python_path_for_current_os() {
        let path = venv_python_path(Path::new("/tmp/test-venv"));
        let rendered = path.to_string_lossy();
        #[cfg(target_os = "windows")]
        assert!(rendered.ends_with("Scripts\\python.exe"));
        #[cfg(not(target_os = "windows"))]
        assert!(rendered.ends_with("bin/python"));
    }
}
