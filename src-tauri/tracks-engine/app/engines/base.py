"""Core separation interfaces and canonical stem descriptors."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Protocol

from app.models import JobStatus, SeparationRequest

ProgressCallback = Callable[[JobStatus, int, str], None]


@dataclass(frozen=True)
class StemDescriptor:
    """Static display and grouping specification for a known stem ID."""

    id: str
    label: str
    group: str
    is_experimental: bool = False
    is_sub_stem: bool = False
    parent_stem: str | None = None


STEM_CATALOG: dict[str, StemDescriptor] = {
    "vocals": StemDescriptor(id="vocals", label="Vocals", group="vocals"),
    "drums": StemDescriptor(id="drums", label="Drums", group="rhythm"),
    "bass": StemDescriptor(id="bass", label="Bass", group="rhythm"),
    "guitar": StemDescriptor(id="guitar", label="Guitar (Full)", group="guitar"),
    "lead_guitar": StemDescriptor(
        id="lead_guitar",
        label="Lead Guitar",
        group="guitar",
        is_experimental=True,
        is_sub_stem=True,
        parent_stem="guitar",
    ),
    "rhythm_guitar": StemDescriptor(
        id="rhythm_guitar",
        label="Rhythm Guitar",
        group="guitar",
        is_experimental=True,
        is_sub_stem=True,
        parent_stem="guitar",
    ),
    "piano": StemDescriptor(id="piano", label="Piano & Keys", group="harmonic"),
    "other": StemDescriptor(id="other", label="Other", group="harmonic"),
}

STEM_ORDER: tuple[str, ...] = (
    "vocals",
    "drums",
    "bass",
    "guitar",
    "lead_guitar",
    "rhythm_guitar",
    "piano",
    "other",
)


class StemSeparator(Protocol):
    """Contract implemented by any local or remote stem separation engine."""

    def separate(
        self, request: SeparationRequest, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        """Separate a normalized WAV file into stem_id -> raw WAV path mappings."""
        ...
