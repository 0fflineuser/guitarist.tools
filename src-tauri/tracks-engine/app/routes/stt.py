"""FastAPI router for offline local Whisper speech-to-text."""

from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.config import AppSettings
from app.engines.whisper_stt import SpeechTranscriber

MAX_AUDIO_UPLOAD_BYTES = 15 * 1024 * 1024


def build_stt_router(
    settings: AppSettings,
    transcriber: SpeechTranscriber,
) -> APIRouter:
    """Create the `/api/stt/*` endpoints for local Whisper transcription."""
    router = APIRouter(prefix="/api/stt", tags=["stt"])

    @router.get("/status")
    def get_stt_status() -> dict[str, object]:
        return {
            "available": transcriber.is_available(),
            "loaded": transcriber.is_loaded(),
            "model": transcriber.model_name,
            "cacheDir": str(settings.models_cache_dir / "whisper"),
        }

    @router.post("/prepare")
    def prepare_stt_model() -> dict[str, object]:
        if not transcriber.is_available():
            raise HTTPException(
                status_code=503,
                detail="Local Whisper (faster-whisper) is not installed yet.",
            )
        try:
            transcriber.prepare()
        except Exception as exc:
            raise HTTPException(
                status_code=500,
                detail=f"Failed to download/load local Whisper model: {exc}",
            ) from exc
        return {
            "available": transcriber.is_available(),
            "loaded": transcriber.is_loaded(),
            "model": transcriber.model_name,
            "cacheDir": str(settings.models_cache_dir / "whisper"),
        }

    @router.post("/transcribe")
    async def transcribe_audio(
        file: UploadFile = File(...),
        prompt: str | None = Form(default=None),
    ) -> dict[str, object]:
        if not transcriber.is_available():
            raise HTTPException(
                status_code=503,
                detail="Local Whisper (faster-whisper) is not installed yet.",
            )

        raw = await file.read()
        if len(raw) > MAX_AUDIO_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Audio clip exceeds 15 MB limit.")

        try:
            result = transcriber.transcribe_wav_bytes(raw, initial_prompt=prompt)
        except Exception as exc:
            raise HTTPException(
                status_code=500,
                detail=f"Local Whisper transcription failed: {exc}",
            ) from exc

        return {
            "transcript": result.transcript,
            "model": result.model,
            "elapsedMs": result.elapsed_ms,
        }

    return router
