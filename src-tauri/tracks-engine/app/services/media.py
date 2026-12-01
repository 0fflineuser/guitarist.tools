"""FFmpeg-backed media probing, audio extraction, normalization, and encoding."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from app.errors import MediaProcessingError, UnsupportedMediaError
from app.models import MediaProbeResult, OutputFormat

FFPROBE_TIMEOUT_SECONDS = 30
FFMPEG_TIMEOUT_SECONDS = 600
CANONICAL_CHANNELS = "2"
MP3_BITRATE = "320k"


def validate_filename(filename: str, allowed_extensions: frozenset[str]) -> str:
    """Validate an uploaded filename and return its normalized lowercase extension."""
    if not filename or not filename.strip():
        raise UnsupportedMediaError("Uploaded file must have a valid filename.")

    extension = Path(filename).suffix.lower()
    if extension not in allowed_extensions:
        supported = ", ".join(sorted(allowed_extensions))
        raise UnsupportedMediaError(
            f"Unsupported file format '{extension or 'none'}'. Supported formats: {supported}."
        )
    return extension


def probe_media(input_path: Path) -> MediaProbeResult:
    """Inspect a media file with ffprobe and verify it contains a valid audio stream."""
    command = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,sample_rate,channels:format=duration",
        "-of",
        "json",
        str(input_path),
    ]
    result = _run_subprocess(command, FFPROBE_TIMEOUT_SECONDS, "ffprobe failed to read file")
    payload = _parse_probe_json(result.stdout)
    audio_stream = _find_audio_stream(payload)

    if audio_stream is None:
        raise UnsupportedMediaError(
            "No audio track found in the uploaded file. Please upload a file containing audio."
        )

    duration = _parse_float(payload.get("format", {}).get("duration"), default=0.0)
    sample_rate = _parse_int(audio_stream.get("sample_rate"), default=44100)
    channels = _parse_int(audio_stream.get("channels"), default=2)
    return MediaProbeResult(
        duration_seconds=duration,
        sample_rate=sample_rate,
        channels=channels,
        has_audio=True,
    )


def extract_normalized_wav(
    input_path: Path, output_wav_path: Path, sample_rate: int = 44100
) -> Path:
    """Extract audio from MP3/MP4/WAV into canonical stereo PCM WAV for ML inference."""
    output_wav_path.parent.mkdir(parents=True, exist_ok=True)
    command = [
        "ffmpeg",
        "-y",
        "-i",
        str(input_path),
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        str(sample_rate),
        "-ac",
        CANONICAL_CHANNELS,
        str(output_wav_path),
    ]
    _run_subprocess(command, FFMPEG_TIMEOUT_SECONDS, "FFmpeg failed to extract audio")
    return output_wav_path


def encode_stem_output(
    source_wav_path: Path, destination_path: Path, output_format: OutputFormat
) -> Path:
    """Convert or copy a separated WAV stem into the requested output format."""
    destination_path.parent.mkdir(parents=True, exist_ok=True)
    if output_format is OutputFormat.WAV:
        command = [
            "ffmpeg",
            "-y",
            "-i",
            str(source_wav_path),
            "-acodec",
            "pcm_s16le",
            str(destination_path),
        ]
    else:
        command = [
            "ffmpeg",
            "-y",
            "-i",
            str(source_wav_path),
            "-codec:a",
            "libmp3lame",
            "-b:a",
            MP3_BITRATE,
            str(destination_path),
        ]
    _run_subprocess(command, FFMPEG_TIMEOUT_SECONDS, "FFmpeg failed to encode stem")
    return destination_path


def mix_stems_to_wav(
    stem_paths: list[Path], output_wav_path: Path, sample_rate: int = 44100
) -> Path:
    """Sum multiple stem audio files into a single canonical WAV for retroactive beat analysis."""
    if not stem_paths:
        raise MediaProcessingError("No stem audio files available to reconstruct a mix.")
    output_wav_path.parent.mkdir(parents=True, exist_ok=True)
    if len(stem_paths) == 1:
        return extract_normalized_wav(stem_paths[0], output_wav_path, sample_rate)

    command: list[str] = ["ffmpeg", "-y"]
    for path in stem_paths:
        command.extend(["-i", str(path)])
    command.extend(
        [
            "-filter_complex",
            f"amix=inputs={len(stem_paths)}:duration=longest:normalize=0",
            "-acodec",
            "pcm_s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            CANONICAL_CHANNELS,
            str(output_wav_path),
        ]
    )
    _run_subprocess(command, FFMPEG_TIMEOUT_SECONDS, "FFmpeg failed to mix stems")
    return output_wav_path


def _run_subprocess(
    command: list[str], timeout_seconds: int, error_prefix: str
) -> subprocess.CompletedProcess[str]:
    import sys

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
    try:
        completed = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
            check=False,
            creationflags=creationflags,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaProcessingError(f"{error_prefix}: operation timed out.") from exc
    except OSError as exc:
        raise MediaProcessingError(f"{error_prefix}: {exc}") from exc

    if completed.returncode != 0:
        detail = completed.stderr.strip().splitlines()[-1] if completed.stderr.strip() else "unknown error"
        raise MediaProcessingError(f"{error_prefix}: {detail}")
    return completed


def _parse_probe_json(raw_stdout: str) -> dict:
    try:
        return json.loads(raw_stdout)
    except json.JSONDecodeError as exc:
        raise UnsupportedMediaError("Uploaded file is corrupted or unreadable.") from exc


def _find_audio_stream(payload: dict) -> dict | None:
    streams = payload.get("streams", [])
    return next((stream for stream in streams if stream.get("codec_type") == "audio"), None)


def _parse_float(value: object, default: float) -> float:
    try:
        return float(value) if value is not None else default
    except (TypeError, ValueError):
        return default


def _parse_int(value: object, default: int) -> int:
    try:
        return int(value) if value is not None else default
    except (TypeError, ValueError):
        return default
