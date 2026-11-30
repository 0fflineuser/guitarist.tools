mod audio;

use std::sync::Arc;

use audio::engine::{
    AudioDeviceList, CoreAudioEngine, EngineParamPatch, EngineStartConfig, EngineStatusSnapshot,
};
use audio::loopback::LoopbackTestResult;
use tauri::{AppHandle, State};

/// Non-blocking CoreAudio device enumeration (off main UI thread to prevent tab-switch freezes).
#[tauri::command]
async fn list_audio_devices(
    engine: State<'_, Arc<CoreAudioEngine>>,
) -> Result<AudioDeviceList, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.list_devices())
        .await
        .map_err(|e| format!("Audio device scan failed: {e}"))?
}

/// Non-blocking CoreAudio dual-stream startup (runs on background worker pool).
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Arc::new(CoreAudioEngine::new()))
        .invoke_handler(tauri::generate_handler![
            list_audio_devices,
            start_audio_engine,
            stop_audio_engine,
            set_metronome_running,
            update_audio_params,
            get_audio_status,
            run_loopback_test,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Guitarist Tools desktop application");
}
