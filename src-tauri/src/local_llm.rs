//! Bundled `llama-server` (`llama.cpp`) local LLM sidecar manager.
//!
//! Eliminates any requirement for users to separately install Ollama by spawning the bundled
//! `llama-server` binary directly against GGUF weights cached in `<app_data_dir>/models_cache/llm/`.

use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use reqwest::blocking::Client;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::models_manager;
use crate::sidecars;
use crate::storage::DesktopStorage;

const STARTUP_TIMEOUT_SECS: u64 = 45;
const STARTUP_POLL_MS: u64 = 150;
const CHAT_TIMEOUT_SECS: u64 = 60;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalLlmStatus {
    pub binary_available: bool,
    pub binary_path: Option<String>,
    pub running: bool,
    pub active_model: Option<String>,
    pub installed_models: Vec<String>,
    pub recommended_model: String,
    pub error: Option<String>,
}

struct RunningLlama {
    child: Child,
    port: u16,
    model_id: String,
}

#[derive(Default)]
struct LlamaState {
    process: Option<RunningLlama>,
    last_error: Option<String>,
}

pub struct LocalLlmManager {
    state: Mutex<LlamaState>,
    startup_lock: Mutex<()>,
}

impl LocalLlmManager {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(LlamaState::default()),
            startup_lock: Mutex::new(()),
        }
    }

    pub fn status(&self, app: &AppHandle, storage: &DesktopStorage) -> LocalLlmStatus {
        let bin = sidecars::resolve_bundled_sidecar(app, storage, "llama-server");
        let installed_models = models_manager::list_installed_llm_model_ids(storage);

        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        prune_exited(&mut guard);

        LocalLlmStatus {
            binary_available: bin.is_some(),
            binary_path: bin.map(|p| p.to_string_lossy().to_string()),
            running: guard.process.is_some(),
            active_model: guard.process.as_ref().map(|p| p.model_id.clone()),
            installed_models,
            recommended_model: "qwen3-4b".to_string(),
            error: guard.last_error.clone(),
        }
    }

    pub fn ensure_started(
        &self,
        app: &AppHandle,
        storage: &DesktopStorage,
        model_id: &str,
    ) -> Result<u16, String> {
        let _startup = self.startup_lock.lock().unwrap_or_else(|p| p.into_inner());
        let canonical = models_manager::find_model_spec(model_id)
            .map(|s| s.id)
            .unwrap_or(model_id);

        {
            let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            prune_exited(&mut guard);
            if let Some(proc) = &guard.process {
                if proc.model_id == canonical {
                    return Ok(proc.port);
                }
            }
        }

        self.stop();

        let bin = sidecars::resolve_bundled_sidecar(app, storage, "llama-server").ok_or_else(
            || "Bundled llama-server sidecar was not found in this build.".to_string(),
        )?;
        let gguf_path = models_manager::resolve_llm_gguf_path(storage, canonical).ok_or_else(
            || {
                format!(
                    "Local model '{canonical}' is not downloaded yet. Download it in Settings → Local AI Models."
                )
            },
        )?;

        let port = pick_ephemeral_port()?;
        let mut child = spawn_llama_server(&bin, &gguf_path, port)?;

        if let Err(err) = wait_for_llama_healthy(&mut child, port) {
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
            guard.process = Some(RunningLlama {
                child,
                port,
                model_id: canonical.to_string(),
            });
        }

        Ok(port)
    }

    pub fn chat_structured_json(
        &self,
        app: &AppHandle,
        storage: &DesktopStorage,
        model_id: &str,
        system_prompt: &str,
        user_prompt: &str,
        format_schema: Value,
    ) -> Result<String, String> {
        let port = self.ensure_started(app, storage, model_id)?;
        let url = format!("http://127.0.0.1:{port}/v1/chat/completions");

        let body = json!({
            "model": model_id,
            "temperature": 0.1,
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": user_prompt }
            ],
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "practice_routine",
                    "strict": true,
                    "schema": format_schema
                }
            }
        });

        let client = Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(CHAT_TIMEOUT_SECS))
            .build()
            .map_err(|e| format!("Failed to initialize local LLM HTTP client: {e}"))?;

        let body_str = serde_json::to_string(&body)
            .map_err(|e| format!("Failed to serialize llama-server request: {e}"))?;
        let response = client
            .post(&url)
            .header("Content-Type", "application/json")
            .body(body_str)
            .send()
            .map_err(|e| format!("Local llama-server request failed: {e}"))?;

        if !response.status().is_success() {
            let status_code = response.status().as_u16();
            let err_text = response.text().unwrap_or_default();
            return Err(format!("Local llama-server returned HTTP {status_code}: {err_text}"));
        }

        let response_text = response
            .text()
            .map_err(|e| format!("Failed to read llama-server response: {e}"))?;
        let parsed: Value = serde_json::from_str(&response_text)
            .map_err(|e| format!("Invalid JSON response from llama-server: {e}"))?;

        let content = parsed
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|arr| arr.first())
            .and_then(|choice| choice.get("message"))
            .and_then(|msg| msg.get("content"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Local llama-server returned an empty response.".to_string())?;

        Ok(content.to_string())
    }

    pub fn stop(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(mut proc) = guard.process.take() {
            let _ = proc.child.kill();
            let _ = proc.child.wait();
        }
    }
}

impl Drop for LocalLlmManager {
    fn drop(&mut self) {
        self.stop();
    }
}

fn prune_exited(state: &mut LlamaState) {
    if let Some(proc) = &mut state.process {
        if let Ok(Some(_)) = proc.child.try_wait() {
            state.process = None;
        }
    }
}

fn pick_ephemeral_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to allocate local port for llama-server: {e}"))?;
    listener
        .local_addr()
        .map(|addr| addr.port())
        .map_err(|e| format!("Failed to read allocated port: {e}"))
}

fn spawn_llama_server(bin: &PathBuf, gguf_path: &PathBuf, port: u16) -> Result<Child, String> {
    let mut cmd = Command::new(bin);
    cmd.args([
        "--model",
        &gguf_path.to_string_lossy(),
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
        "--ctx-size",
        "4096",
        "--n-gpu-layers",
        "99",
    ])
    .stdout(Stdio::null())
    .stderr(Stdio::null());

    if let Some(bin_dir) = bin.parent() {
        cmd.current_dir(bin_dir);
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.spawn()
        .map_err(|e| format!("Failed to spawn bundled llama-server: {e}"))
}

fn wait_for_llama_healthy(child: &mut Child, port: u16) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(STARTUP_TIMEOUT_SECS);
    let client = Client::builder()
        .connect_timeout(Duration::from_millis(250))
        .timeout(Duration::from_millis(500))
        .build()
        .map_err(|e| format!("Failed to build health check client: {e}"))?;
    let health_url = format!("http://127.0.0.1:{port}/health");

    while Instant::now() < deadline {
        if let Ok(Some(exit)) = child.try_wait() {
            return Err(format!("Bundled llama-server exited during startup (status: {exit})."));
        }
        if TcpStream::connect_timeout(
            &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
            Duration::from_millis(120),
        )
        .is_ok()
        {
            if let Ok(resp) = client.get(&health_url).send() {
                if resp.status().is_success() {
                    return Ok(());
                }
            }
        }
        std::thread::sleep(Duration::from_millis(STARTUP_POLL_MS));
    }

    Err("Timed out waiting for bundled llama-server to finish loading model.".to_string())
}
