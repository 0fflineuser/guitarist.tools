"""Tests for `/api/stt/status` and `/api/stt/transcribe` endpoints."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.whisper_stt import TranscriptionResult
from app.main import create_app


class _FakeTranscriber:
    def __init__(self, *, available: bool = True, text: str = "10 minutes of galloping") -> None:
        self._available = available
        self._loaded = False
        self._text = text
        self.last_prompt: str | None = None

    @property
    def model_name(self) -> str:
        return "base.en"

    def is_available(self) -> bool:
        return self._available

    def is_loaded(self) -> bool:
        return self._loaded

    def prepare(self) -> None:
        self._loaded = True

    def transcribe_wav_bytes(
        self, wav_bytes: bytes, initial_prompt: str | None = None
    ) -> TranscriptionResult:
        self.last_prompt = initial_prompt
        if len(wav_bytes) <= 44:
            return TranscriptionResult(transcript="", model="whisper-base.en", elapsed_ms=1)
        return TranscriptionResult(transcript=self._text, model="whisper-base.en", elapsed_ms=12)


def _make_settings(tmp_path: Path) -> AppSettings:
    return AppSettings(
        storage_dir=tmp_path / "tracks",
        database_path=tmp_path / "tracks" / "jobs.sqlite3",
        models_cache_dir=tmp_path / "models_cache",
    )


def test_stt_status_reports_availability(tmp_path: Path) -> None:
    transcriber = _FakeTranscriber(available=True)
    app = create_app(settings=_make_settings(tmp_path), transcriber=transcriber)
    client = TestClient(app)

    res = client.get("/api/stt/status")
    assert res.status_code == 200
    payload = res.json()
    assert payload["available"] is True
    assert payload["model"] == "base.en"


def test_stt_transcribe_returns_transcript_and_forwards_prompt(tmp_path: Path) -> None:
    transcriber = _FakeTranscriber(text="10 minutes of CAGED heatmap in A minor")
    app = create_app(settings=_make_settings(tmp_path), transcriber=transcriber)
    client = TestClient(app)

    wav_payload = b"RIFF" + b"\x00" * 80
    res = client.post(
        "/api/stt/transcribe",
        files={"file": ("clip.wav", wav_payload, "audio/wav")},
        data={"prompt": "CAGED heatmap"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["transcript"] == "10 minutes of CAGED heatmap in A minor"
    assert data["model"] == "whisper-base.en"
    assert transcriber.last_prompt == "CAGED heatmap"


def test_stt_transcribe_returns_503_when_whisper_not_installed(tmp_path: Path) -> None:
    transcriber = _FakeTranscriber(available=False)
    app = create_app(settings=_make_settings(tmp_path), transcriber=transcriber)
    client = TestClient(app)

    res = client.post(
        "/api/stt/transcribe",
        files={"file": ("clip.wav", b"RIFF" + b"\x00" * 60, "audio/wav")},
    )
    assert res.status_code == 503


def test_stt_prepare_downloads_and_loads_model(tmp_path: Path) -> None:
    transcriber = _FakeTranscriber(available=True)
    app = create_app(settings=_make_settings(tmp_path), transcriber=transcriber)
    client = TestClient(app)

    assert client.get("/api/stt/status").json()["loaded"] is False
    res = client.post("/api/stt/prepare")
    assert res.status_code == 200
    assert res.json()["loaded"] is True


def test_decode_wav_bytes_to_float32_16k_without_pyav() -> None:
    import io
    import wave

    import numpy as np

    from app.engines.whisper_stt import decode_wav_bytes_to_float32_16k

    buf = io.BytesIO()
    samples = (np.sin(np.linspace(0, 10 * np.pi, 1600)) * 16000).astype("<i2")
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(samples.tobytes())

    decoded = decode_wav_bytes_to_float32_16k(buf.getvalue())
    assert decoded.dtype == np.float32
    assert decoded.shape == (1600,)
    assert float(np.max(np.abs(decoded))) > 0.4
