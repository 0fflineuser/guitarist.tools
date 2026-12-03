use std::fs::OpenOptions;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::python_env;
use crate::runtime_pack;
use crate::sidecars;
use crate::storage::DesktopStorage;
use crate::uv_bootstrap;

const STARTUP_TIMEOUT_SECS: u64 = 30;
const STARTUP_POLL_MS: u64 = 150;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TracksEngineStatus {
    pub running: bool,
    pub api_url: Option<String>,
    pub python_ready: bool,
    pub beat_tracker_ready: bool,
    pub stt_ready: bool,
    pub ffmpeg_ready: bool,
    pub native_decoder_ready: bool,
    pub uv_ready: bool,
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
    python_ready: bool,
    beat_tracker_ready: bool,
    stt_ready: bool,
    ffmpeg_ready: bool,
    uv_ready: bool,
}

#[derive(Default)]
struct ManagerState {
    process: Option<RunningProcess>,
    is_setting_up: bool,
    last_error: Option<String>,
}

/// Manages the lifecycle of the local Python FastAPI stem-separation & Whisper STT sidecar.
pub struct TracksEngineManager {
    state: Mutex<ManagerState>,
    startup_lock: Mutex<()>,
}

impl TracksEngineManager {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(ManagerState::default()),
            startup_lock: Mutex::new(()),
        }
    }

    pub fn status(&self, app: &AppHandle, storage: &DesktopStorage) -> TracksEngineStatus {
        let engine_dir = resolve_engine_dir(app);
        let storage_dir = storage.tracks_dir();
        let models_dir = storage.models_cache_dir();

        {
            let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            prune_exited_process(&mut guard);

            if let Some(proc) = &guard.process {
                return TracksEngineStatus {
                    running: true,
                    api_url: Some(format!("http://127.0.0.1:{}/api", proc.port)),
                    python_ready: proc.python_ready,
                    beat_tracker_ready: proc.beat_tracker_ready,
                    stt_ready: proc.stt_ready,
                    ffmpeg_ready: proc.ffmpeg_ready,
                    native_decoder_ready: true,
                    uv_ready: proc.uv_ready,
                    python_path: Some(proc.python_path.to_string_lossy().to_string()),
                    engine_dir: engine_dir.map(|p| p.to_string_lossy().to_string()),
                    storage_dir: storage_dir.to_string_lossy().to_string(),
                    models_cache_dir: models_dir.to_string_lossy().to_string(),
                    is_setting_up: guard.is_setting_up,
                    error: guard.last_error.clone(),
                };
            }
        }

        let sidecar_dirs = sidecars::sidecar_search_dirs(app, storage);
        let path_env = sidecars::prepend_sidecar_dirs_to_path(&augmented_path_env(), &sidecar_dirs);
        let ffmpeg_ready = has_ffmpeg_in_path(&path_env);
        let uv_ready = uv_bootstrap::find_existing_uv(storage, &path_env).is_some();
        let detected_tracks = find_ready_python(storage, engine_dir.as_deref());
        let detected_stt = detected_tracks
            .clone()
            .or_else(|| find_stt_ready_python(storage, engine_dir.as_deref()));
        let caps = detected_stt
            .as_deref()
            .map(probe_python_capabilities)
            .unwrap_or_default();

        let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        TracksEngineStatus {
            running: false,
            api_url: None,
            python_ready: detected_tracks.is_some() || caps.tracks_ready,
            beat_tracker_ready: caps.beat_tracker_ready,
            stt_ready: caps.stt_ready,
            ffmpeg_ready,
            native_decoder_ready: true,
            uv_ready,
            python_path: detected_stt.map(|p| p.to_string_lossy().to_string()),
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
        let _startup_guard = self.startup_lock.lock().unwrap_or_else(|p| p.into_inner());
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

        self.stop();

        let python_path = find_ready_python(storage, Some(&engine_dir))
            .or_else(|| find_stt_ready_python(storage, Some(&engine_dir)))
            .ok_or_else(|| {
                "Local Python runtime is not installed yet. Click 'Install Extraction Engine' in Songs or enable Smart speech to text features in Settings.".to_string()
            })?;

        let caps = probe_python_capabilities(&python_path);
        let sidecar_dirs = sidecars::sidecar_search_dirs(app, storage);
        let path_env = sidecars::prepend_sidecar_dirs_to_path(&augmented_path_env(), &sidecar_dirs);
        let ffmpeg_ready = has_ffmpeg_in_path(&path_env);
        let uv_ready = uv_bootstrap::find_existing_uv(storage, &path_env).is_some();

        let port = pick_ephemeral_port()?;
        let log_path = storage_dir.join("engine.log");
        let mut child = spawn_uvicorn(
            &python_path,
            &engine_dir,
            &storage_dir,
            &models_dir,
            &log_path,
            &path_env,
            port,
        )?;

        if let Err(err) = wait_for_port_ready(&mut child, port, &log_path) {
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
                python_ready: caps.tracks_ready,
                beat_tracker_ready: caps.beat_tracker_ready,
                stt_ready: caps.stt_ready,
                ffmpeg_ready,
                uv_ready,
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

fn candidate_pythons(storage: &DesktopStorage, engine_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(explicit) = std::env::var("GUITARIST_TOOLS_TRACKS_PYTHON") {
        if !explicit.trim().is_empty() {
            candidates.push(PathBuf::from(explicit));
        }
    }

    // 1. Pre-built SHA-256 verified CI Runtime Pack (highest priority). Linux
    // packs are CPU-only, so they are only considered when the user explicitly
    // selected the CPU backend; otherwise uv picks CUDA/ROCm/XPU wheels.
    if !cfg!(target_os = "linux") || uv_bootstrap::explicit_cpu_backend() {
        candidates.push(runtime_pack::runtime_pack_python_path(storage));
    }

    // 2. App-managed uv virtualenv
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
}

fn find_ready_python(storage: &DesktopStorage, engine_dir: Option<&Path>) -> Option<PathBuf> {
    candidate_pythons(storage, engine_dir)
        .into_iter()
        .find(|candidate| is_python_with_tracks_deps(candidate))
}

fn find_stt_ready_python(storage: &DesktopStorage, engine_dir: Option<&Path>) -> Option<PathBuf> {
    candidate_pythons(storage, engine_dir)
        .into_iter()
        .find(|candidate| is_python_with_stt_server(candidate))
}

#[cfg(target_os = "windows")]
fn is_windows_store_stub(path: &Path) -> bool {
    path.to_string_lossy()
        .to_ascii_lowercase()
        .contains("\\microsoft\\windowsapps\\")
}

#[cfg(target_os = "windows")]
fn resolve_windows_py_launcher(ver_flag: &str) -> Option<PathBuf> {
    let mut cmd = python_env::python_command(Path::new("py"));
    cmd.args([ver_flag, "-c", "import sys; print(sys.executable)"])
        .env("PATH", augmented_path_env())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let resolved = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    if resolved.is_file() && !is_windows_store_stub(&resolved) {
        Some(resolved)
    } else {
        None
    }
}

fn system_python_candidates() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let mut list = Vec::new();
        for flag in ["-3.12", "-3.11", "-3.13"] {
            if let Some(exe) = resolve_windows_py_launcher(flag) {
                list.push(exe);
            }
        }
        for env_key in ["LOCALAPPDATA", "ProgramFiles"] {
            if let Ok(base) = std::env::var(env_key) {
                for ver in ["Python312", "Python311", "Python313"] {
                    let p = PathBuf::from(&base)
                        .join("Programs")
                        .join("Python")
                        .join(ver)
                        .join("python.exe");
                    if p.is_file() {
                        list.push(p);
                    }
                    let direct = PathBuf::from(&base).join(ver).join("python.exe");
                    if direct.is_file() {
                        list.push(direct);
                    }
                }
            }
        }
        list.push(PathBuf::from("python"));
        list.push(PathBuf::from("python3"));
        list
    }
    #[cfg(target_os = "macos")]
    {
        vec![
            PathBuf::from("/opt/homebrew/bin/python3.12"),
            PathBuf::from("/usr/local/bin/python3.12"),
            PathBuf::from("/Library/Frameworks/Python.framework/Versions/3.12/bin/python3"),
            PathBuf::from("/opt/homebrew/bin/python3.11"),
            PathBuf::from("/usr/local/bin/python3.11"),
            PathBuf::from("/Library/Frameworks/Python.framework/Versions/3.11/bin/python3"),
            PathBuf::from("/opt/homebrew/bin/python3.13"),
            PathBuf::from("/usr/local/bin/python3.13"),
            PathBuf::from("/Library/Frameworks/Python.framework/Versions/3.13/bin/python3"),
            PathBuf::from("python3.12"),
            PathBuf::from("python3.11"),
            PathBuf::from("python3.13"),
            PathBuf::from("/opt/homebrew/bin/python3"),
            PathBuf::from("/usr/local/bin/python3"),
            PathBuf::from("python3"),
            PathBuf::from("python"),
        ]
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        vec![
            PathBuf::from("python3.12"),
            PathBuf::from("/usr/bin/python3.12"),
            PathBuf::from("/usr/local/bin/python3.12"),
            PathBuf::from("python3.11"),
            PathBuf::from("/usr/bin/python3.11"),
            PathBuf::from("/usr/local/bin/python3.11"),
            PathBuf::from("python3.13"),
            PathBuf::from("/usr/bin/python3.13"),
            PathBuf::from("/usr/local/bin/python3.13"),
            PathBuf::from("python3"),
            PathBuf::from("python"),
        ]
    }
}

fn probe_python_expr(python: &Path, expr: &str) -> bool {
    if python.is_absolute() && !python.is_file() {
        return false;
    }
    #[cfg(target_os = "windows")]
    if is_windows_store_stub(python) {
        return false;
    }
    let mut cmd = python_env::python_command(python);
    cmd.args(["-c", expr])
        .env("PATH", augmented_path_env())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    cmd.status().map(|s| s.success()).unwrap_or(false)
}

#[derive(Default, Clone, Copy)]
struct PythonCapabilities {
    tracks_ready: bool,
    beat_tracker_ready: bool,
    stt_ready: bool,
}

fn probe_python_capabilities(python: &Path) -> PythonCapabilities {
    if python.is_absolute() && !python.is_file() {
        return PythonCapabilities::default();
    }
    #[cfg(target_os = "windows")]
    if is_windows_store_stub(python) {
        return PythonCapabilities::default();
    }
    let expr = concat!(
        "import importlib.util as u; ",
        "has = lambda m: u.find_spec(m) is not None; ",
        "t = all(has(m) for m in ('fastapi','uvicorn','multipart','audio_separator','demucs','soundfile','scipy','librosa','onnxruntime')); ",
        "b = has('beat_this'); ",
        "s = all(has(m) for m in ('fastapi','uvicorn','multipart','soundfile','scipy','faster_whisper')); ",
        "print(f'{int(t)}{int(b)}{int(s)}')"
    );
    let mut cmd = python_env::python_command(python);
    cmd.args(["-c", expr])
        .env("PATH", augmented_path_env())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    let Ok(output) = cmd.output() else {
        return PythonCapabilities::default();
    };
    if !output.status.success() {
        return PythonCapabilities::default();
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let trimmed = text.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() < 3 {
        return PythonCapabilities::default();
    }
    PythonCapabilities {
        tracks_ready: bytes[0] == b'1',
        beat_tracker_ready: bytes[1] == b'1',
        stt_ready: bytes[2] == b'1',
    }
}

fn is_python_with_tracks_deps(python: &Path) -> bool {
    probe_python_capabilities(python).tracks_ready
}

fn is_python_with_stt_server(python: &Path) -> bool {
    probe_python_capabilities(python).stt_ready
}

fn find_base_python() -> Option<PathBuf> {
    system_python_candidates().into_iter().find(|candidate| {
        probe_python_expr(
            candidate,
            "import sys; assert (3, 11) <= sys.version_info[:2] < (3, 14)",
        )
    })
}

fn has_ffmpeg_in_path(path_env: &str) -> bool {
    let check = |bin: &str| {
        let mut cmd = Command::new(bin);
        python_env::sanitize(&mut cmd);
        cmd.arg("-version")
            .env("PATH", path_env)
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        apply_no_window(&mut cmd);
        cmd.status().map(|s| s.success()).unwrap_or(false)
    };
    check("ffmpeg") && check("ffprobe")
}

fn append_path_entries(base: &str, extras: &[String], sep: char) -> String {
    let mut parts: Vec<String> = if base.is_empty() {
        Vec::new()
    } else {
        vec![base.to_string()]
    };
    for extra in extras {
        if extra.is_empty() {
            continue;
        }
        if !parts
            .iter()
            .any(|p| p.split(sep).any(|seg| seg.eq_ignore_ascii_case(extra)))
        {
            parts.push(extra.clone());
        }
    }
    parts.join(&sep.to_string())
}

fn augmented_path_env() -> String {
    let base = std::env::var("PATH").unwrap_or_default();
    #[cfg(target_os = "macos")]
    {
        let extras = vec![
            "/opt/homebrew/bin".to_string(),
            "/usr/local/bin".to_string(),
            "/Library/Frameworks/Python.framework/Versions/3.12/bin".to_string(),
        ];
        append_path_entries(&base, &extras, ':')
    }
    #[cfg(target_os = "windows")]
    {
        let mut extras = vec![
            r"C:\ProgramData\chocolatey\bin".to_string(),
            r"C:\ffmpeg\bin".to_string(),
        ];
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            extras.push(format!(r"{local_app}\Microsoft\WinGet\Links"));
            extras.push(format!(r"{local_app}\Programs\Ollama"));
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            extras.push(format!(r"{profile}\scoop\shims"));
        }
        append_path_entries(&base, &extras, ';')
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut extras = vec!["/usr/local/bin".to_string()];
        if let Ok(home) = std::env::var("HOME") {
            extras.push(format!("{home}/.local/bin"));
        }
        append_path_entries(&base, &extras, ':')
    }
}

fn python_install_hint() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "Python 3.11–3.13 was not found. Install Python 3.12 via `winget install Python.Python.3.12` (or from python.org) and try again."
    }
    #[cfg(target_os = "macos")]
    {
        "Python 3.11–3.13 was not found. Install Python 3.12 via `brew install python@3.12` (or from python.org) and try again."
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        "Python 3.11–3.13 was not found. Install Python 3.12 and venv (e.g. `sudo apt install python3.12 python3.12-venv`) and try again."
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
    log_path: &Path,
    path_env: &str,
    port: u16,
) -> Result<Child, String> {
    let db_path = storage_dir.join("jobs.sqlite3");
    let stderr_stdio = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(log_path)
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null());

    let mut cmd = python_env::python_command(python_path);
    cmd.args([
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
    .env("PATH", path_env)
    .env("TRACKS_STORAGE_DIR", storage_dir)
    .env("TRACKS_DB_PATH", db_path)
    .env("TRACKS_MODELS_DIR", models_dir)
    .stdout(Stdio::null())
    .stderr(stderr_stdio);
    if let Some(ca_bundle) = python_env::ca_bundle_for_python(python_path) {
        cmd.env("SSL_CERT_FILE", &ca_bundle)
            .env("REQUESTS_CA_BUNDLE", &ca_bundle)
            .env("CURL_CA_BUNDLE", &ca_bundle);
    }
    apply_no_window(&mut cmd);
    cmd.spawn()
        .map_err(|e| format!("Failed to launch local Python engine: {e}"))
}

fn read_last_log_line(log_path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(log_path).ok()?;
    text.lines()
        .rev()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_string)
}

fn wait_for_port_ready(child: &mut Child, port: u16, log_path: &Path) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(STARTUP_TIMEOUT_SECS);
    while Instant::now() < deadline {
        if let Ok(Some(exit)) = child.try_wait() {
            let detail = read_last_log_line(log_path)
                .map(|line| format!(" — {line}"))
                .unwrap_or_default();
            return Err(format!(
                "Local Python engine exited during startup (status: {exit}){detail}"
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
    let detail = read_last_log_line(log_path)
        .map(|line| format!(" ({line})"))
        .unwrap_or_default();
    Err(format!(
        "Local Python engine timed out waiting to listen on localhost{detail}."
    ))
}

fn ensure_venv_created(app: &AppHandle, storage: &DesktopStorage) -> Result<PathBuf, String> {
    let venv_dir = storage.tracks_venv_dir();
    let venv_python = venv_python_path(&venv_dir);

    if !venv_python.is_file() {
        let path_env = augmented_path_env();
        // Self-contained first: auto-provision Astral `uv` + relocatable Python 3.12 (zero prerequisites!)
        let uv_attempt = uv_bootstrap::ensure_uv_binary(app, storage, &path_env)
            .and_then(|uv_bin| uv_bootstrap::create_managed_venv(app, &uv_bin, storage, &path_env));

        if let Err(uv_err) = uv_attempt {
            // Clean offline fallback: reuse system Python 3.11–3.13 if available
            let base_python = find_base_python().ok_or_else(|| {
                format!(
                    "Automatic self-contained Python setup failed ({uv_err}). Offline fallback: {}",
                    python_install_hint()
                )
            })?;
            let _ = app.emit(
                "tracks:setup-log",
                format!(
                    "Creating local Python environment using system Python in {}...",
                    venv_dir.display()
                ),
            );
            let parent_dir = venv_dir.parent().unwrap_or(venv_dir.as_path());
            if let Err(err) = run_checked_step(
                &base_python,
                &["-m", "venv", &venv_dir.to_string_lossy()],
                parent_dir,
                "Creating virtual environment failed",
            ) {
                #[cfg(all(unix, not(target_os = "macos")))]
                if err.contains("ensurepip") || err.contains("venv") {
                    return Err(format!(
                        "{err}. On Debian/Ubuntu, install `python3-venv` (e.g. `sudo apt install python3-venv`) and try again."
                    ));
                }
                return Err(err);
            }
        }
    }

    Ok(venv_python)
}

fn run_venv_setup(
    app: &AppHandle,
    storage: &DesktopStorage,
    engine_dir: &Path,
) -> Result<(), String> {
    // 1. Prefer the CI-built, SHA-256-verified standalone Studio Runtime Pack on
    // platforms where it exists. Linux packs are CPU-only, so they are only used
    // when the user explicitly asks for the CPU backend; the default path lets
    // uv select CUDA/ROCm/XPU wheels and never probes the pack URL.
    let use_runtime_pack =
        !cfg!(target_os = "linux") || uv_bootstrap::explicit_cpu_backend();
    if !use_runtime_pack {
        let _ = app.emit(
            "tracks:setup-log",
            "Using GPU-aware uv provisioning for Linux (set UV_TORCH_BACKEND=cpu to use the pre-built CPU runtime pack)...",
        );
    } else {
        match runtime_pack::install_verified_runtime_pack(app, storage) {
            Ok(pack_python) if is_python_with_tracks_deps(&pack_python) => {
                let _ = app.emit(
                    "tracks:setup-log",
                    "Verified Studio AI Runtime Pack installed — starting service...",
                );
                return Ok(());
            }
            Ok(_) => {
                let _ = app.emit(
                    "tracks:setup-log",
                    "Runtime pack incomplete; falling back to local uv provisioning...",
                );
            }
            Err(pack_err) => {
                let _ = app.emit(
                    "tracks:setup-log",
                    format!(
                        "Pre-built runtime pack unavailable ({pack_err}); provisioning via self-contained uv..."
                    ),
                );
            }
        }
    }

    let venv_dir = storage.tracks_venv_dir();
    let venv_python = ensure_venv_created(app, storage)?;
    let path_env = augmented_path_env();
    let uv_bin = uv_bootstrap::find_existing_uv(storage, &path_env);

    let _ = app.emit(
        "tracks:setup-log",
        "Installing FastAPI, HT-Demucs, BS-RoFormer, Beat This!, and DSP dependencies (first run can take several minutes)...",
    );

    // Prefer installing from requirements.txt so read-only app bundles never receive *.egg-info writes
    let req_file = engine_dir.join("requirements.txt");
    if let Some(uv) = uv_bin {
        if req_file.is_file() {
            let req_str = req_file.to_string_lossy().to_string();
            uv_bootstrap::uv_pip_install(
                &uv,
                &venv_python,
                storage,
                &["-r", &req_str],
                &venv_dir,
                &path_env,
                "Installing Track Extraction dependencies failed",
            )?;
        } else {
            uv_bootstrap::uv_pip_install(
                &uv,
                &venv_python,
                storage,
                &["."],
                engine_dir,
                &path_env,
                "Installing Track Extraction dependencies failed",
            )?;
        }
    } else {
        run_checked_step(
            &venv_python,
            &["-m", "pip", "install", "--upgrade", "pip"],
            &venv_dir,
            "Upgrading pip failed",
        )?;
        if req_file.is_file() {
            let req_str = req_file.to_string_lossy().to_string();
            run_checked_step(
                &venv_python,
                &["-m", "pip", "install", "-r", &req_str],
                &venv_dir,
                "Installing Track Extraction dependencies failed",
            )?;
        } else {
            run_checked_step(
                &venv_python,
                &["-m", "pip", "install", "."],
                engine_dir,
                "Installing Track Extraction dependencies failed",
            )?;
        }
    }

    let _ = app.emit("tracks:setup-log", "Extraction engine ready — starting service...");
    Ok(())
}

fn run_checked_step(
    bin: &Path,
    args: &[&str],
    cwd: &Path,
    error_prefix: &str,
) -> Result<(), String> {
    let mut cmd = python_env::python_command(bin);
    cmd.args(args)
        .current_dir(cwd)
        .env("PATH", augmented_path_env());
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

    #[test]
    fn deduplicates_augmented_path_entries() {
        let out = append_path_entries(
            "/usr/bin:/opt/homebrew/bin",
            &["/opt/homebrew/bin".to_string(), "/usr/local/bin".to_string()],
            ':',
        );
        assert_eq!(out, "/usr/bin:/opt/homebrew/bin:/usr/local/bin");
    }

    #[test]
    fn tracks_requirements_use_valid_python_multipart_spec() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let reqs = std::fs::read_to_string(manifest_dir.join("tracks-engine/requirements.txt"))
            .expect("reads tracks-engine/requirements.txt");
        let pyproject =
            std::fs::read_to_string(manifest_dir.join("tracks-engine/pyproject.toml"))
                .expect("reads tracks-engine/pyproject.toml");

        assert!(
            reqs.contains("python-multipart>=0.0.12") && !reqs.contains("python-multipart>=0.12."),
            "requirements.txt must pin valid python-multipart>=0.0.x"
        );
        assert!(
            pyproject.contains("python-multipart>=0.0.12")
                && !pyproject.contains("python-multipart>=0.12."),
            "pyproject.toml must pin valid python-multipart>=0.0.x"
        );
    }
}
