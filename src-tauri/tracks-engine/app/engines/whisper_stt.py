"""Local offline speech-to-text engine backed by faster-whisper (CTranslate2)."""

from __future__ import annotations

import importlib.util
import io
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

DEFAULT_WHISPER_MODEL = "base.en"

GUITAR_INITIAL_PROMPT = (
    "Guitar practice routine: CAGED, CAGED shapes, CAGED heatmap, galloping, "
    "reverse gallop, downpicking, sixteenths, legato, hammer-on, pull-off, "
    "bending, unison bends, BPM, minor pentatonic, harmonic minor, dorian, blues, "
    "minutes, speed percent, The Trooper, Holy Diver, Breaking The Law."
)


@dataclass(frozen=True)
class TranscriptionResult:
    """Normalized output of a single local Whisper transcription pass."""

    transcript: str
    model: str
    elapsed_ms: int


class SpeechTranscriber(Protocol):
    """Protocol for dependency-injected local STT engines."""

    @property
    def model_name(self) -> str: ...

    def is_available(self) -> bool: ...

    def is_loaded(self) -> bool: ...

    def prepare(self) -> None: ...

    def transcribe_wav_bytes(
        self, wav_bytes: bytes, initial_prompt: str | None = None
    ) -> TranscriptionResult: ...


def is_faster_whisper_installed() -> bool:
    """Return True when faster-whisper is importable in the active Python venv."""
    return importlib.util.find_spec("faster_whisper") is not None


class FasterWhisperTranscriber:
    """Thread-safe lazy-loaded faster-whisper transcriber cached in models_cache_dir."""

    def __init__(
        self,
        models_cache_dir: Path,
        model_name: str = DEFAULT_WHISPER_MODEL,
    ) -> None:
        self._cache_dir = models_cache_dir / "whisper"
        self._model_name = model_name
        self._lock = threading.Lock()
        self._model: Any | None = None

    @property
    def model_name(self) -> str:
        return self._model_name

    @property
    def cache_dir(self) -> Path:
        return self._cache_dir

    def is_available(self) -> bool:
        return is_faster_whisper_installed()

    def is_loaded(self) -> bool:
        return self._model is not None

    def prepare(self) -> None:
        """Download (if needed) and load the Whisper model into memory."""
        self._get_or_load_model()

    def _get_or_load_model(self) -> Any:
        if self._model is not None:
            return self._model
        with self._lock:
            if self._model is not None:
                return self._model
            if not self.is_available():
                raise RuntimeError(
                    "Local Whisper runtime (faster-whisper) is not installed yet. "
                    "Click 'Install Local Whisper' in Settings or Builder."
                )
            from faster_whisper import WhisperModel  # type: ignore[import-untyped]

            self._cache_dir.mkdir(parents=True, exist_ok=True)
            self._model = WhisperModel(
                self._model_name,
                device="cpu",
                compute_type="int8",
                download_root=str(self._cache_dir),
            )
            return self._model

    def transcribe_wav_bytes(
        self, wav_bytes: bytes, initial_prompt: str | None = None
    ) -> TranscriptionResult:
        """Transcribe 16 kHz mono WAV bytes into clean English text."""
        started = time.perf_counter()
        if len(wav_bytes) <= 44:
            return TranscriptionResult(transcript="", model=self._model_name, elapsed_ms=0)

        model = self._get_or_load_model()
        prompt = (initial_prompt or "").strip() or GUITAR_INITIAL_PROMPT
        audio_stream = io.BytesIO(wav_bytes)

        with self._lock:
            segments, _info = model.transcribe(
                audio_stream,
                language="en",
                beam_size=1,
                best_of=1,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 300},
                condition_on_previous_text=False,
                initial_prompt=prompt,
            )
            parts = [seg.text.strip() for seg in segments if seg.text and seg.text.strip()]

        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return TranscriptionResult(
            transcript=" ".join(parts).strip(),
            model=f"whisper-{self._model_name}",
            elapsed_ms=elapsed_ms,
        )
