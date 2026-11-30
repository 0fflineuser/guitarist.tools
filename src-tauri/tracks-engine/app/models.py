"""Immutable domain models and API response schemas."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from pydantic import BaseModel, ConfigDict


class SeparationMode(StrEnum):
    """Supported local open-source separation pipelines."""

    ENSEMBLE = "ensemble"
    FAST_SIX_STEM = "fast_6stem"
    ULTRA_ROFORMER = "ultra_roformer"


class OutputFormat(StrEnum):
    """Supported downloadable stem audio formats."""

    WAV = "wav"
    MP3 = "mp3"


class JobStatus(StrEnum):
    """Lifecycle states for a stem separation job."""

    QUEUED = "queued"
    EXTRACTING_AUDIO = "extracting_audio"
    SEPARATING_VOCALS = "separating_vocals"
    SEPARATING_INSTRUMENTS = "separating_instruments"
    SPLITTING_GUITAR = "splitting_guitar"
    ENCODING_STEMS = "encoding_stems"
    COMPLETED = "completed"
    FAILED = "failed"


class StemMetadata(BaseModel):
    """Metadata describing a single extracted audio stem."""

    model_config = ConfigDict(frozen=True)

    id: str
    label: str
    group: str
    filename: str
    format: OutputFormat
    size_bytes: int
    is_experimental: bool = False
    is_sub_stem: bool = False
    parent_stem: str | None = None


class JobRecord(BaseModel):
    """Serializable snapshot of a separation job."""

    model_config = ConfigDict(frozen=True)

    id: str
    original_filename: str
    mode: SeparationMode
    output_format: OutputFormat
    split_guitar: bool
    status: JobStatus
    progress: int
    stage_message: str
    duration_seconds: float | None = None
    created_at: str
    updated_at: str
    error_message: str | None = None
    stems: tuple[StemMetadata, ...] = ()


@dataclass(frozen=True)
class MediaProbeResult:
    """Validated audio metadata extracted by ffprobe."""

    duration_seconds: float
    sample_rate: int
    channels: int
    has_audio: bool


@dataclass(frozen=True)
class SeparationRequest:
    """Parameters passed to a separation engine execution."""

    job_id: str
    normalized_wav_path: str
    output_dir: str
    mode: SeparationMode
    split_guitar: bool
