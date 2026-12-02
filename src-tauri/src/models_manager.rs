//! Curated local AI model catalog, disk inventory, streaming downloader, and cleanup manager.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::runtime_pack::{download_file_verified, DownloadProgressEvent};
use crate::sidecars;
use crate::storage::DesktopStorage;

#[derive(Debug, Clone, Copy)]
pub struct ModelFileSpec {
    pub rel_path: &'static str,
    pub url: Option<&'static str>,
    pub inline_content: Option<&'static str>,
}

#[derive(Debug, Clone, Copy)]
pub struct LocalModelSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str, // "core-separation" | "ultra-separation" | "local-llm"
    pub description: &'static str,
    pub approx_size_mb: u64,
    pub recommended: bool,
    pub files: &'static [ModelFileSpec],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelStatus {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub approx_size_mb: u64,
    pub recommended: bool,
    pub installed: bool,
    pub installed_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StandaloneEnvironmentSummary {
    pub ffmpeg_bundled: bool,
    pub llama_server_bundled: bool,
    pub models_cache_dir: String,
    pub total_installed_bytes: u64,
    pub models: Vec<LocalModelStatus>,
}

pub const LOCAL_MODEL_CATALOG: &[LocalModelSpec] = &[
    LocalModelSpec {
        id: "htdemucs_6s",
        name: "HT-Demucs 6-Stem",
        category: "core-separation",
        description: "Fast 6-stem separation (vocals, drums, bass, guitar, piano, other).",
        approx_size_mb: 53,
        recommended: true,
        files: &[
            ModelFileSpec {
                rel_path: "5c90dfd2-34c22ccb.th",
                url: Some("https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th"),
                inline_content: None,
            },
            ModelFileSpec {
                rel_path: "htdemucs_6s.yaml",
                url: None,
                inline_content: Some("models: ['5c90dfd2']\n"),
            },
        ],
    },
    LocalModelSpec {
        id: "mdx_hq4",
        name: "UVR MDX-Net HQ4",
        category: "core-separation",
        description: "CoreML/ONNX-accelerated vocal & instrumental isolation for Studio Ensemble mode.",
        approx_size_mb: 56,
        recommended: true,
        files: &[ModelFileSpec {
            rel_path: "UVR-MDX-NET-Inst_HQ_4.onnx",
            url: Some(
                "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Inst_HQ_4.onnx",
            ),
            inline_content: None,
        }],
    },
    LocalModelSpec {
        id: "beat_this",
        name: "Beat This! (final0)",
        category: "core-separation",
        description: "AI variable-tempo beat & downbeat detector for Smart Metronome and bar sync.",
        approx_size_mb: 78,
        recommended: true,
        files: &[ModelFileSpec {
            rel_path: "beat_this/beat_this-final0.ckpt",
            url: Some("https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt"),
            inline_content: None,
        }],
    },
    LocalModelSpec {
        id: "bs_roformer",
        name: "BS-RoFormer (ep_317)",
        category: "ultra-separation",
        description: "Highest-precision vocal isolation (heavier GPU/MPS workload).",
        approx_size_mb: 610,
        recommended: false,
        files: &[ModelFileSpec {
            rel_path: "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
            url: Some(
                "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/model_bs_roformer_ep_317_sdr_12.9755.ckpt",
            ),
            inline_content: None,
        }],
    },
    LocalModelSpec {
        id: "qwen3-4b",
        name: "Qwen3 4B (GGUF)",
        category: "local-llm",
        description: "Built-in offline voice-to-routine model for bundled llama-server (no Ollama needed).",
        approx_size_mb: 2500,
        recommended: true,
        files: &[ModelFileSpec {
            rel_path: "llm/Qwen3-4B-Q4_K_M.gguf",
            url: Some("https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf"),
            inline_content: None,
        }],
    },
    LocalModelSpec {
        id: "qwen2.5-3b",
        name: "Qwen2.5 3B (GGUF)",
        category: "local-llm",
        description: "Lightweight offline voice-to-routine model for 8 GB machines (no Ollama needed).",
        approx_size_mb: 1930,
        recommended: false,
        files: &[ModelFileSpec {
            rel_path: "llm/qwen2.5-3b-instruct-q4_k_m.gguf",
            url: Some(
                "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
            ),
            inline_content: None,
        }],
    },
];

pub fn find_model_spec(model_id: &str) -> Option<&'static LocalModelSpec> {
    let lower = model_id.trim().to_ascii_lowercase();
    LOCAL_MODEL_CATALOG
        .iter()
        .find(|spec| spec.id == lower || spec.id.replace('-', ":") == lower)
}

/// Resolves the primary GGUF file path for a local LLM model ID if downloaded on disk.
pub fn resolve_llm_gguf_path(storage: &DesktopStorage, model_id: &str) -> Option<PathBuf> {
    let spec = find_model_spec(model_id)?;
    if spec.category != "local-llm" {
        return None;
    }
    let first = spec.files.first()?;
    let full = storage.models_cache_dir().join(first.rel_path);
    if full.is_file() && fs::metadata(&full).map(|m| m.len() > 10_000_000).unwrap_or(false) {
        Some(full)
    } else {
        None
    }
}

/// Lists all installed local GGUF LLM model IDs.
pub fn list_installed_llm_model_ids(storage: &DesktopStorage) -> Vec<String> {
    LOCAL_MODEL_CATALOG
        .iter()
        .filter(|spec| spec.category == "local-llm")
        .filter(|spec| resolve_llm_gguf_path(storage, spec.id).is_some())
        .map(|spec| spec.id.to_string())
        .collect()
}

pub fn inspect_model_status(models_dir: &Path, spec: &LocalModelSpec) -> LocalModelStatus {
    let mut installed = true;
    let mut installed_bytes: u64 = 0;

    for file in spec.files {
        let full = models_dir.join(file.rel_path);
        match fs::metadata(&full) {
            Ok(meta) if meta.is_file() && meta.len() > 0 => {
                installed_bytes = installed_bytes.saturating_add(meta.len());
            }
            _ => {
                installed = false;
            }
        }
    }

    LocalModelStatus {
        id: spec.id.to_string(),
        name: spec.name.to_string(),
        category: spec.category.to_string(),
        description: spec.description.to_string(),
        approx_size_mb: spec.approx_size_mb,
        recommended: spec.recommended,
        installed,
        installed_bytes,
    }
}

pub fn list_local_models(
    app: &AppHandle,
    storage: &DesktopStorage,
) -> StandaloneEnvironmentSummary {
    let models_dir = storage.models_cache_dir();
    let models: Vec<LocalModelStatus> = LOCAL_MODEL_CATALOG
        .iter()
        .map(|spec| inspect_model_status(&models_dir, spec))
        .collect();
    let total_installed_bytes = models.iter().map(|m| m.installed_bytes).sum();

    StandaloneEnvironmentSummary {
        ffmpeg_bundled: sidecars::resolve_bundled_sidecar(app, storage, "ffmpeg").is_some(),
        llama_server_bundled: sidecars::resolve_bundled_sidecar(app, storage, "llama-server")
            .is_some(),
        models_cache_dir: models_dir.to_string_lossy().to_string(),
        total_installed_bytes,
        models,
    }
}

pub fn download_local_model(
    app: &AppHandle,
    storage: &DesktopStorage,
    model_id: &str,
) -> Result<LocalModelStatus, String> {
    let spec = find_model_spec(model_id)
        .ok_or_else(|| format!("Unknown local model ID: '{model_id}'."))?;
    let models_dir = storage.models_cache_dir();
    fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Failed to create models cache directory: {e}"))?;

    for file in spec.files {
        let dest = models_dir.join(file.rel_path);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create model subdirectory: {e}"))?;
        }
        if let Some(inline) = file.inline_content {
            fs::write(&dest, inline.as_bytes())
                .map_err(|e| format!("Failed to write {}: {e}", file.rel_path))?;
            continue;
        }
        if let Some(url) = file.url {
            let app_clone = app.clone();
            let id_owned = spec.id.to_string();
            let name_owned = spec.name.to_string();
            download_file_verified(url, &dest, None, |done, total| {
                let pct = if total > 0 {
                    Some(((done.saturating_mul(100)) / total).min(100) as u8)
                } else {
                    None
                };
                let _ = app_clone.emit(
                    "models:download-progress",
                    DownloadProgressEvent {
                        id: id_owned.clone(),
                        status: format!("Downloading {name_owned}"),
                        completed: done,
                        total,
                        percent: pct,
                    },
                );
            })?;
        }
    }

    Ok(inspect_model_status(&models_dir, spec))
}

pub fn delete_local_model(
    storage: &DesktopStorage,
    model_id: &str,
) -> Result<LocalModelStatus, String> {
    let spec = find_model_spec(model_id)
        .ok_or_else(|| format!("Unknown local model ID: '{model_id}'."))?;
    let models_dir = storage.models_cache_dir();

    for file in spec.files {
        let full = models_dir.join(file.rel_path);
        if full.is_file() {
            let _ = fs::remove_file(&full);
        }
    }
    Ok(inspect_model_status(&models_dir, spec))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_model_specs_by_id_and_colon_alias() {
        assert_eq!(find_model_spec("qwen3-4b").map(|s| s.id), Some("qwen3-4b"));
        assert_eq!(find_model_spec("qwen3:4b").map(|s| s.id), Some("qwen3-4b"));
        assert_eq!(find_model_spec("htdemucs_6s").map(|s| s.id), Some("htdemucs_6s"));
        assert!(find_model_spec("nonexistent").is_none());
    }

    #[test]
    fn inspects_missing_and_present_model_files() {
        let tmp = std::env::temp_dir().join(format!("gt-model-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let spec = find_model_spec("mdx_hq4").unwrap();
        let before = inspect_model_status(&tmp, spec);
        assert!(!before.installed);
        assert_eq!(before.installed_bytes, 0);

        fs::write(tmp.join("UVR-MDX-NET-Inst_HQ_4.onnx"), b"fake-weights").unwrap();
        let after = inspect_model_status(&tmp, spec);
        assert!(after.installed);
        assert_eq!(after.installed_bytes, 12);

        let _ = fs::remove_dir_all(&tmp);
    }
}
