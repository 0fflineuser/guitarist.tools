mod audio;
mod audio_decode;
mod local_llm;
mod models_manager;
mod ollama;
mod recording;
mod runtime_pack;
mod sidecars;
mod storage;
mod tracks;
mod uv_bootstrap;

use std::path::PathBuf;
use std::sync::Arc;

use audio::diagnostics::RhythmDiagnosticSummary;
use audio::engine::{
    AudioDeviceList, CoreAudioEngine, EngineParamPatch, EngineStartConfig, EngineStatusSnapshot,
};
use audio::loopback::LoopbackTestResult;
use local_llm::{LocalLlmManager, LocalLlmStatus};
use models_manager::{LocalModelStatus, StandaloneEnvironmentSummary};
use recording::{RecordingSaveResult, RecordingSessionStart, VideoRecordingManager};
use storage::{DesktopStorage, DesktopStorageInfo};
use tauri::{AppHandle, Manager, RunEvent, State};
use tracks::{TracksEngineManager, TracksEngineStatus};

/// Non-blocking native audio device enumeration (off main UI thread to prevent tab-switch freezes).
#[tauri::command]
async fn list_audio_devices(
    engine: State<'_, Arc<CoreAudioEngine>>,
) -> Result<AudioDeviceList, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.list_devices())
        .await
        .map_err(|e| format!("Audio device scan failed: {e}"))?
}

/// Non-blocking native dual-stream audio startup (runs on background worker pool).
#[tauri::command]
async fn start_audio_engine(
    app: AppHandle,
    engine: State<'_, Arc<CoreAudioEngine>>,
    config: EngineStartConfig,
) -> Result<EngineStatusSnapshot, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.start(app, config))
        .await
        .map_err(|e| format!("Audio engine startup failed: {e}"))?
}

/// Non-blocking stream teardown when navigating away from Exercises.
#[tauri::command]
async fn stop_audio_engine(engine: State<'_, Arc<CoreAudioEngine>>) -> Result<(), String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.stop())
        .await
        .map_err(|e| format!("Audio engine stop failed: {e}"))
}

#[tauri::command]
fn set_metronome_running(engine: State<'_, Arc<CoreAudioEngine>>, playing: bool) {
    engine.set_metronome_playing(playing);
}

#[tauri::command]
fn update_audio_params(engine: State<'_, Arc<CoreAudioEngine>>, patch: EngineParamPatch) {
    engine.update_params(patch);
}

#[tauri::command]
fn get_audio_status(engine: State<'_, Arc<CoreAudioEngine>>) -> EngineStatusSnapshot {
    engine.status()
}

#[tauri::command]
async fn run_loopback_test(
    engine: State<'_, Arc<CoreAudioEngine>>,
) -> Result<LoopbackTestResult, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.run_loopback_test())
        .await
        .map_err(|e| format!("Loopback test failed: {e}"))?
}

#[tauri::command]
async fn start_rhythm_diagnostics(
    engine: State<'_, Arc<CoreAudioEngine>>,
    pattern_id: String,
    duration_secs: Option<f64>,
) -> Result<(), String> {
    let engine = Arc::clone(engine.inner());
    let secs = duration_secs.unwrap_or(10.0);
    tauri::async_runtime::spawn_blocking(move || engine.start_diagnostics(pattern_id, secs))
        .await
        .map_err(|e| format!("Failed to start rhythm diagnostics: {e}"))?
}

#[tauri::command]
async fn stop_rhythm_diagnostics(
    engine: State<'_, Arc<CoreAudioEngine>>,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<RhythmDiagnosticSummary, String> {
    let engine = Arc::clone(engine.inner());
    let out_dir = storage.data_dir().join("rhythm-debug");
    tauri::async_runtime::spawn_blocking(move || engine.stop_diagnostics(&out_dir))
        .await
        .map_err(|e| format!("Failed to save rhythm diagnostics: {e}"))?
}

// ---------------------------------------------------------------------------
// Portable Desktop Filesystem Storage Commands
// ---------------------------------------------------------------------------

#[tauri::command]
async fn get_desktop_storage_info(
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<DesktopStorageInfo, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || storage.info())
        .await
        .map_err(|e| format!("Failed to inspect desktop storage: {e}"))
}

#[tauri::command]
async fn read_desktop_document(
    storage: State<'_, Arc<DesktopStorage>>,
    doc_key: String,
) -> Result<Option<String>, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || storage.read_document(&doc_key))
        .await
        .map_err(|e| format!("Failed to read desktop document: {e}"))?
}

#[tauri::command]
async fn write_desktop_document(
    storage: State<'_, Arc<DesktopStorage>>,
    doc_key: String,
    json_content: String,
) -> Result<(), String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || storage.write_document(&doc_key, &json_content))
        .await
        .map_err(|e| format!("Failed to write desktop document: {e}"))?
}

#[tauri::command]
async fn set_desktop_data_dir(
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
    new_dir: Option<String>,
    migrate_existing: bool,
) -> Result<DesktopStorageInfo, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        // Stop sidecar first so SQLite locks are released before migrating or switching folders
        tracks_mgr.stop();
        storage.set_custom_data_dir(new_dir, migrate_existing)
    })
    .await
    .map_err(|e| format!("Failed to update desktop data directory: {e}"))?
}

#[tauri::command]
async fn reveal_desktop_data_dir(
    storage: State<'_, Arc<DesktopStorage>>,
    subpath: Option<String>,
) -> Result<(), String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let base = storage.data_dir();
        let target: PathBuf = match subpath.as_deref() {
            None | Some("") => base,
            Some("tracks") => storage.tracks_dir(),
            Some("models") => storage.models_cache_dir(),
            Some(job_id)
                if job_id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') =>
            {
                let stems = storage.tracks_dir().join(job_id).join("stems");
                if stems.is_dir() {
                    stems
                } else {
                    storage.tracks_dir().join(job_id)
                }
            }
            Some(invalid) => {
                return Err(format!("Invalid storage subpath requested: '{invalid}'"));
            }
        };
        storage::reveal_path_in_os(&target)
    })
    .await
    .map_err(|e| format!("Failed to open folder: {e}"))?
}

#[tauri::command]
async fn save_exported_pdf(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    filename: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let base_dir = app
        .path()
        .download_dir()
        .unwrap_or_else(|_| storage.data_dir().join("exports"));
    tauri::async_runtime::spawn_blocking(move || {
        save_pdf_to_dir(&base_dir, &filename, &bytes)
    })
    .await
    .map_err(|e| format!("Failed to export PDF: {e}"))?
}

fn save_pdf_to_dir(dir: &std::path::Path, raw_name: &str, bytes: &[u8]) -> Result<String, String> {
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("Could not prepare export directory {}: {e}", dir.display()))?;
    let clean_name = sanitize_pdf_filename(raw_name);
    let target = resolve_unique_pdf_path(dir, &clean_name);
    std::fs::write(&target, bytes)
        .map_err(|e| format!("Failed to write PDF {}: {e}", target.display()))?;
    let _ = storage::reveal_path_in_os(&target);
    Ok(target.to_string_lossy().to_string())
}

fn sanitize_pdf_filename(raw_name: &str) -> String {
    let base = std::path::Path::new(raw_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("guitar-tab.pdf");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ' ' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        return "guitar-tab.pdf".to_string();
    }
    if trimmed.to_ascii_lowercase().ends_with(".pdf") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.pdf")
    }
}

fn resolve_unique_pdf_path(dir: &std::path::Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let stem = candidate
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("guitar-tab");
    for idx in 2..=999 {
        let next = dir.join(format!("{stem} ({idx}).pdf"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-{}.pdf", std::process::id()))
}

// ---------------------------------------------------------------------------
// Play-Along Video Recording Commands (Auto-Save to OS Movies Directory)
// ---------------------------------------------------------------------------

fn resolve_movies_dir(app: &AppHandle, storage: &DesktopStorage) -> PathBuf {
    app.path()
        .video_dir()
        .unwrap_or_else(|_| storage.data_dir().join("recordings"))
}

#[tauri::command]
async fn get_movies_directory(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<String, String> {
    let dir = resolve_movies_dir(&app, storage.inner());
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
async fn begin_video_recording(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    recorder: State<'_, Arc<VideoRecordingManager>>,
    filename: String,
) -> Result<RecordingSessionStart, String> {
    let movies_dir = resolve_movies_dir(&app, storage.inner());
    let recorder = Arc::clone(recorder.inner());
    tauri::async_runtime::spawn_blocking(move || recorder.begin_session(&movies_dir, &filename))
        .await
        .map_err(|e| format!("Failed to start video recording file: {e}"))?
}

#[tauri::command]
async fn append_video_recording_chunk(
    request: tauri::ipc::Request<'_>,
    recorder: State<'_, Arc<VideoRecordingManager>>,
) -> Result<u64, String> {
    let session_id = request
        .headers()
        .get("x-recording-session-id")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .ok_or_else(|| "Missing x-recording-session-id header.".to_string())?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => raw.clone(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Expected raw binary video chunk body.".to_string());
        }
    };
    let recorder = Arc::clone(recorder.inner());
    tauri::async_runtime::spawn_blocking(move || recorder.append_chunk(&session_id, &bytes))
        .await
        .map_err(|e| format!("Failed to write recording chunk: {e}"))?
}

#[tauri::command]
async fn finish_video_recording(
    recorder: State<'_, Arc<VideoRecordingManager>>,
    session_id: String,
) -> Result<RecordingSaveResult, String> {
    let recorder = Arc::clone(recorder.inner());
    tauri::async_runtime::spawn_blocking(move || recorder.finish_session(&session_id))
        .await
        .map_err(|e| format!("Failed to finish video recording: {e}"))?
}

#[tauri::command]
async fn cancel_video_recording(
    recorder: State<'_, Arc<VideoRecordingManager>>,
    session_id: String,
) -> Result<(), String> {
    let recorder = Arc::clone(recorder.inner());
    tauri::async_runtime::spawn_blocking(move || recorder.cancel_session(&session_id))
        .await
        .map_err(|e| format!("Failed to cancel video recording: {e}"))
}

#[tauri::command]
async fn reveal_saved_video(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    path: String,
) -> Result<(), String> {
    let movies_dir = resolve_movies_dir(&app, storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let target = PathBuf::from(&path);
        if !recording::is_path_inside_dir(&target, &movies_dir) {
            return Err("Refusing to reveal path outside the Movies directory.".to_string());
        }
        storage::reveal_path_in_os(&target)
    })
    .await
    .map_err(|e| format!("Failed to reveal saved video: {e}"))?
}

// ---------------------------------------------------------------------------
// Local AI Track Extraction Sidecar Commands
// ---------------------------------------------------------------------------

#[tauri::command]
async fn get_tracks_engine_status(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
) -> Result<TracksEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.status(&app, &storage))
        .await
        .map_err(|e| format!("Failed to query Track Extraction engine: {e}"))
}

#[tauri::command]
async fn start_tracks_engine(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
) -> Result<TracksEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.ensure_started(&app, &storage))
        .await
        .map_err(|e| format!("Failed to start Track Extraction engine: {e}"))?
}

#[tauri::command]
async fn setup_tracks_engine(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
) -> Result<TracksEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.setup_engine(&app, &storage))
        .await
        .map_err(|e| format!("Failed to set up Track Extraction engine: {e}"))?
}

#[tauri::command]
async fn stop_tracks_engine(
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
) -> Result<(), String> {
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.stop())
        .await
        .map_err(|e| format!("Failed to stop Track Extraction engine: {e}"))
}

#[tauri::command]
async fn install_local_stt(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
) -> Result<TracksEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.install_stt(&app, &storage))
        .await
        .map_err(|e| format!("Failed to install local Whisper STT: {e}"))?
}

/// Decodes MP3/M4A/MP4/AAC/FLAC/OGG/WAV audio natively in Rust (`symphonia`) to 16-bit PCM WAV,
/// removing any requirement for external `ffmpeg` binaries during song import.
#[tauri::command]
async fn decode_audio_to_wav(
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response, String> {
    let ext_hint = request
        .headers()
        .get("x-audio-ext")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let raw_bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => raw.clone(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Expected raw binary audio payload.".to_string());
        }
    };
    let wav_bytes = tauri::async_runtime::spawn_blocking(move || {
        audio_decode::decode_audio_bytes_to_wav(raw_bytes, ext_hint.as_deref())
    })
    .await
    .map_err(|e| format!("Native audio decode task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(wav_bytes))
}

// ---------------------------------------------------------------------------
// Local Ollama LLM Commands (Zero-CORS Native Localhost Bridge)
// ---------------------------------------------------------------------------

#[tauri::command]
async fn get_ollama_status(base_url: Option<String>) -> Result<ollama::OllamaStatus, String> {
    tauri::async_runtime::spawn_blocking(move || ollama::inspect_ollama_status(base_url))
        .await
        .map_err(|e| format!("Failed to inspect Ollama status: {e}"))
}

#[tauri::command]
async fn start_ollama_service(base_url: Option<String>) -> Result<ollama::OllamaStatus, String> {
    tauri::async_runtime::spawn_blocking(move || ollama::start_ollama_daemon(base_url))
        .await
        .map_err(|e| format!("Failed to start Ollama: {e}"))?
}

#[tauri::command]
async fn pull_ollama_model(
    app: AppHandle,
    model: String,
    base_url: Option<String>,
) -> Result<ollama::OllamaStatus, String> {
    tauri::async_runtime::spawn_blocking(move || ollama::pull_ollama_model(&app, &model, base_url))
        .await
        .map_err(|e| format!("Failed to pull Ollama model: {e}"))?
}

#[tauri::command]
async fn ollama_chat_json(
    base_url: Option<String>,
    model: String,
    system_prompt: String,
    user_prompt: String,
    format_schema: serde_json::Value,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ollama::chat_structured_json(base_url, &model, &system_prompt, &user_prompt, format_schema)
    })
    .await
    .map_err(|e| format!("Failed to run local Ollama chat: {e}"))?
}

// ---------------------------------------------------------------------------
// Standalone Local Models & Bundled llama-server (Zero Ollama Prerequisite)
// ---------------------------------------------------------------------------

#[tauri::command]
async fn list_local_models(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<StandaloneEnvironmentSummary, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || models_manager::list_local_models(&app, &storage))
        .await
        .map_err(|e| format!("Failed to list local models: {e}"))
}

#[tauri::command]
async fn download_local_model(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    model_id: String,
) -> Result<LocalModelStatus, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        models_manager::download_local_model(&app, &storage, &model_id)
    })
    .await
    .map_err(|e| format!("Failed to download local model: {e}"))?
}

#[tauri::command]
async fn delete_local_model(
    storage: State<'_, Arc<DesktopStorage>>,
    model_id: String,
) -> Result<LocalModelStatus, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        models_manager::delete_local_model(&storage, &model_id)
    })
    .await
    .map_err(|e| format!("Failed to delete local model: {e}"))?
}

#[tauri::command]
async fn get_local_llm_status(
    app: AppHandle,
    llm: State<'_, Arc<LocalLlmManager>>,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<LocalLlmStatus, String> {
    let llm = Arc::clone(llm.inner());
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || llm.status(&app, &storage))
        .await
        .map_err(|e| format!("Failed to inspect local LLM status: {e}"))
}

#[tauri::command]
async fn start_local_llm(
    app: AppHandle,
    llm: State<'_, Arc<LocalLlmManager>>,
    storage: State<'_, Arc<DesktopStorage>>,
    model_id: String,
) -> Result<LocalLlmStatus, String> {
    let llm = Arc::clone(llm.inner());
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        llm.ensure_started(&app, &storage, &model_id)?;
        Ok(llm.status(&app, &storage))
    })
    .await
    .map_err(|e| format!("Failed to start local llama-server: {e}"))?
}

#[tauri::command]
async fn stop_local_llm(llm: State<'_, Arc<LocalLlmManager>>) -> Result<(), String> {
    let llm = Arc::clone(llm.inner());
    tauri::async_runtime::spawn_blocking(move || llm.stop())
        .await
        .map_err(|e| format!("Failed to stop local llama-server: {e}"))
}

#[tauri::command]
async fn local_llm_chat_json(
    app: AppHandle,
    llm: State<'_, Arc<LocalLlmManager>>,
    storage: State<'_, Arc<DesktopStorage>>,
    model_id: String,
    system_prompt: String,
    user_prompt: String,
    format_schema: serde_json::Value,
) -> Result<String, String> {
    let llm = Arc::clone(llm.inner());
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        llm.chat_structured_json(
            &app,
            &storage,
            &model_id,
            &system_prompt,
            &user_prompt,
            format_schema,
        )
    })
    .await
    .map_err(|e| format!("Failed to run bundled llama-server chat: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let tracks_manager = Arc::new(TracksEngineManager::new());
    let tracks_manager_for_boot = Arc::clone(&tracks_manager);
    let tracks_manager_for_exit = Arc::clone(&tracks_manager);
    let llm_manager = Arc::new(LocalLlmManager::new());
    let llm_manager_for_exit = Arc::clone(&llm_manager);
    let recording_manager = Arc::new(VideoRecordingManager::new());
    let recording_manager_for_exit = Arc::clone(&recording_manager);

    let app = tauri::Builder::default()
        .setup(move |app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .map_err(|e| format!("Unable to resolve OS config directory: {e}"))?;
            let default_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Unable to resolve OS data directory: {e}"))?;
            let storage = Arc::new(DesktopStorage::new(config_dir, default_data_dir)?);
            app.manage(Arc::clone(&storage));

            // Pre-warm the local Songs sidecar in the background at app launch so opening Songs is instant.
            let boot_handle = app.handle().clone();
            let boot_storage = Arc::clone(&storage);
            let boot_tracks = Arc::clone(&tracks_manager_for_boot);
            std::thread::spawn(move || {
                let _ = boot_tracks.ensure_started(&boot_handle, &boot_storage);
            });
            Ok(())
        })
        .manage(Arc::new(CoreAudioEngine::new()))
        .manage(recording_manager)
        .manage(tracks_manager)
        .manage(llm_manager)
        .invoke_handler(tauri::generate_handler![
            list_audio_devices,
            start_audio_engine,
            stop_audio_engine,
            set_metronome_running,
            update_audio_params,
            get_audio_status,
            run_loopback_test,
            start_rhythm_diagnostics,
            stop_rhythm_diagnostics,
            get_desktop_storage_info,
            read_desktop_document,
            write_desktop_document,
            set_desktop_data_dir,
            reveal_desktop_data_dir,
            save_exported_pdf,
            get_movies_directory,
            begin_video_recording,
            append_video_recording_chunk,
            finish_video_recording,
            cancel_video_recording,
            reveal_saved_video,
            get_tracks_engine_status,
            start_tracks_engine,
            setup_tracks_engine,
            stop_tracks_engine,
            install_local_stt,
            decode_audio_to_wav,
            get_ollama_status,
            start_ollama_service,
            pull_ollama_model,
            ollama_chat_json,
            list_local_models,
            download_local_model,
            delete_local_model,
            get_local_llm_status,
            start_local_llm,
            stop_local_llm,
            local_llm_chat_json,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Guitarist Tools desktop application");

    app.run(move |_app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            recording_manager_for_exit.cancel_all();
            tracks_manager_for_exit.stop();
            llm_manager_for_exit.stop();
        }
    });
}
