"""Unit tests for tqdm progress capture, sub-stage persistence, and uploaded artwork preservation."""

from __future__ import annotations

import io
from pathlib import Path

from fastapi.testclient import TestClient
from tqdm import tqdm

from app.config import AppSettings
from app.engines.base import ProgressCallback, ProgressDetail
from app.engines.progress_capture import (
    TqdmProgressTick,
    capture_tqdm_progress,
    format_eta_short,
    interpolate_progress,
)
from app.main import create_app
from app.models import BeatMap, JobStatus, OutputFormat, SeparationMode, SeparationRequest
from app.services.store import JobStore


class _DetailedFakeSeparator:
    def separate(
        self, request: SeparationRequest, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        raw_dir = Path(request.output_dir) / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)
        src = Path(request.normalized_wav_path)
        on_progress(
            JobStatus.SEPARATING_VOCALS,
            35,
            "Isolating vocals...",
            ProgressDetail(
                stage_progress=50,
                stage_detail="Processed 10 / 20 chunks (50%)",
                stage_eta_seconds=45.0,
                stage_items_completed=10,
                stage_items_total=20,
                stage_unit="chunks",
            ),
        )
        out = raw_dir / "vocals.wav"
        out.write_bytes(src.read_bytes())
        return {"vocals": out}


class _FakeBeatTracker:
    engine_name = "fake"
    model_name = "test"

    def analyze(self, audio_path: Path) -> BeatMap:
        return BeatMap(
            engine="fake",
            model="test",
            analyzed_at="2026-12-01T00:00:00Z",
            duration_seconds=1.0,
            median_bpm=120.0,
            min_bpm=120.0,
            max_bpm=120.0,
            is_variable_tempo=False,
            dominant_beats_per_bar=4,
            beats=(),
            segments=(),
        )


def test_capture_tqdm_progress_records_chunk_and_download_ticks() -> None:
    chunk_ticks: list[TqdmProgressTick] = []
    sink = io.StringIO()
    with capture_tqdm_progress(chunk_ticks.append, min_interval_sec=0.0):
        for _ in tqdm(range(4), file=sink):
            pass

    assert len(chunk_ticks) >= 2
    assert chunk_ticks[0].completed == 0
    assert chunk_ticks[0].total == 4
    assert chunk_ticks[-1].completed == 4
    assert chunk_ticks[-1].percent == 100
    assert chunk_ticks[-1].unit == "chunks"
    assert chunk_ticks[-1].is_download is False

    dl_ticks: list[TqdmProgressTick] = []
    with capture_tqdm_progress(dl_ticks.append, min_interval_sec=0.0):
        dl = tqdm(total=10 * 1024 * 1024, unit="iB", unit_scale=True, file=sink)
        dl.update(5 * 1024 * 1024)
        dl.update(5 * 1024 * 1024)
        dl.close()

    assert dl_ticks[-1].is_download is True
    assert dl_ticks[-1].unit == "MB"
    assert dl_ticks[-1].completed == 10
    assert dl_ticks[-1].total == 10
    assert dl_ticks[-1].percent == 100


def test_interpolate_progress_and_eta_formatting() -> None:
    assert interpolate_progress(20, 50, 0) == 20
    assert interpolate_progress(20, 50, 50) == 35
    assert interpolate_progress(20, 50, 100) == 50
    assert format_eta_short(None) is None
    assert format_eta_short(42) == "42s"
    assert format_eta_short(135) == "2m 15s"
    assert format_eta_short(3720) == "1h 02m"


def test_store_resets_sub_stage_fields_when_stage_changes(tmp_path: Path) -> None:
    store = JobStore(tmp_path / "jobs.sqlite3", tmp_path / "tracks")
    created = store.create_job(
        job_id="job-1",
        original_filename="supersonic.mp3",
        mode=SeparationMode.ULTRA_ROFORMER,
        output_format=OutputFormat.WAV,
        split_guitar=True,
    )
    assert created.stage_started_at is not None

    mid = store.update_job(
        "job-1",
        status=JobStatus.SEPARATING_VOCALS,
        progress=30,
        stage_progress=33,
        stage_detail="Processed 22 / 67 chunks (33%)",
        stage_eta_seconds=90.0,
        stage_items_completed=22,
        stage_items_total=67,
        stage_unit="chunks",
    )
    assert mid.stage_progress == 33
    assert mid.stage_items_completed == 22
    assert mid.stage_items_total == 67

    next_stage = store.update_job(
        "job-1",
        status=JobStatus.SEPARATING_INSTRUMENTS,
        progress=52,
        stage_message="Running HT-Demucs...",
    )
    assert next_stage.stage_progress is None
    assert next_stage.stage_detail is None
    assert next_stage.stage_items_completed is None
    assert next_stage.stage_items_total is None


def test_create_job_preserves_uploaded_artwork_and_original_filename(tmp_path: Path) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "tracks",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "jobs.sqlite3",
    )
    app = create_app(
        settings=settings,
        separator=_DetailedFakeSeparator(),
        beat_tracker=_FakeBeatTracker(),
    )
    fake_jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
    wav_header = (
        b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x02\x00"
        b"\x44\xac\x00\x00\x10\xb1\x02\x00\x04\x00\x10\x00data\x00\x00\x00\x00"
    )

    with TestClient(app) as client:
        response = client.post(
            "/api/jobs",
            files={
                "file": ("supersonic.wav", wav_header, "audio/wav"),
                "artwork": ("cover.jpg", fake_jpeg, "image/jpeg"),
            },
            data={
                "mode": "ensemble",
                "output_format": "wav",
                "split_guitar": "false",
                "original_filename": "supersonic.mp3",
            },
        )
        assert response.status_code == 202
        payload = response.json()
        assert payload["original_filename"] == "supersonic.mp3"
        assert payload["has_artwork"] is True

        art_resp = client.get(f"/api/jobs/{payload['id']}/artwork")
        assert art_resp.status_code == 200
        assert art_resp.content.startswith(b"\xff\xd8\xff")
