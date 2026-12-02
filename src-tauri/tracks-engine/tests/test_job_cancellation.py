"""Tests verifying that deleting an active or queued job stops processing immediately."""

from __future__ import annotations

import io
import threading
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torch.nn as nn
from fastapi.testclient import TestClient
from tqdm import tqdm

from app.config import AppSettings
from app.engines.base import ProgressCallback
from app.engines.progress_capture import (
    capture_tqdm_progress,
    job_cancellation_scope,
    torch_cancellation_guard,
)
from app.errors import JobCancelledError
from app.main import create_app
from app.models import BeatMap, JobStatus, SeparationRequest


class _FakeBeatTracker:
    engine_name = "fake"
    model_name = "test"

    def analyze(self, audio_path: Path) -> BeatMap:
        return BeatMap(
            engine="fake",
            model="test",
            analyzed_at="2026-12-01T00:00:00Z",
            duration_seconds=0.5,
            median_bpm=120.0,
            min_bpm=120.0,
            max_bpm=120.0,
            is_variable_tempo=False,
            dominant_beats_per_bar=4,
            beats=(),
            segments=(),
        )


class _SlowChunkedSeparator:
    """Simulates a slow chunked separator whose first job can be cancelled mid-flight."""

    def __init__(self) -> None:
        self.started_job_ids: list[str] = []
        self.finished_job_ids: list[str] = []
        self.cancelled_job_ids: list[str] = []
        self.first_job_entered = threading.Event()
        self.allow_progress = threading.Event()
        self.chunks_completed_by_job: dict[str, int] = {}

    def separate(
        self, request: SeparationRequest, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        self.started_job_ids.append(request.job_id)
        is_first = len(self.started_job_ids) == 1
        raw_dir = Path(request.output_dir) / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)
        src = Path(request.normalized_wav_path)

        try:
            with capture_tqdm_progress(lambda _tick: None, min_interval_sec=0.0):
                bar = tqdm(total=20, file=io.StringIO())
                for step in range(20):
                    if is_first and step == 0:
                        self.first_job_entered.set()
                        self.allow_progress.wait(timeout=5.0)
                    bar.update(1)
                    self.chunks_completed_by_job[request.job_id] = step + 1
                bar.close()
        except JobCancelledError:
            self.cancelled_job_ids.append(request.job_id)
            raise

        out = raw_dir / "vocals.wav"
        out.write_bytes(src.read_bytes())
        self.finished_job_ids.append(request.job_id)
        on_progress(JobStatus.SEPARATING_VOCALS, 50, "Done")
        return {"vocals": out}


def _make_wav_bytes() -> bytes:
    buf = io.BytesIO()
    samples = np.zeros((4410, 2), dtype=np.float32)
    sf.write(buf, samples, 44100, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def test_deleting_active_and_queued_jobs_stops_processing_and_cleans_disk(tmp_path: Path) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "tracks",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "jobs.sqlite3",
    )
    separator = _SlowChunkedSeparator()
    app = create_app(
        settings=settings,
        separator=separator,
        beat_tracker=_FakeBeatTracker(),
    )
    wav_bytes = _make_wav_bytes()

    with TestClient(app) as client:
        r1 = client.post(
            "/api/jobs",
            files={"file": ("song1.wav", wav_bytes, "audio/wav")},
            data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
        )
        assert r1.status_code == 202
        job1_id = r1.json()["id"]

        assert separator.first_job_entered.wait(timeout=5.0)

        # Queue a second (to be deleted while queued) and third (should still complete!)
        r2 = client.post(
            "/api/jobs",
            files={"file": ("song2.wav", wav_bytes, "audio/wav")},
            data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
        )
        r3 = client.post(
            "/api/jobs",
            files={"file": ("song3.wav", wav_bytes, "audio/wav")},
            data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
        )
        job2_id = r2.json()["id"]
        job3_id = r3.json()["id"]

        # Delete queued job2 AND active job1
        assert client.delete(f"/api/jobs/{job2_id}").status_code == 204
        assert client.delete(f"/api/jobs/{job1_id}").status_code == 204
        separator.allow_progress.set()

        # Wait for job3 to complete cleanly without job1 finishing or job2 ever starting
        deadline = time.monotonic() + 8.0
        status3 = "queued"
        while time.monotonic() < deadline:
            resp = client.get(f"/api/jobs/{job3_id}")
            status3 = resp.json()["status"]
            if status3 == "completed":
                break
            time.sleep(0.05)

        assert status3 == "completed"
        assert job1_id in separator.cancelled_job_ids
        assert job1_id not in separator.finished_job_ids
        assert separator.chunks_completed_by_job.get(job1_id, 0) < 20
        assert job2_id not in separator.started_job_ids
        assert not (settings.storage_dir / job1_id).exists()
        assert not (settings.storage_dir / job2_id).exists()


def test_torch_cancellation_guard_aborts_mid_model_forward() -> None:
    cancel_event = threading.Event()
    model = nn.Sequential(nn.Linear(4, 4), nn.Linear(4, 4), nn.Linear(4, 4))

    calls = 0

    def trigger_on_second_layer(_mod: nn.Module, _inp: object) -> None:
        nonlocal calls
        calls += 1
        if calls == 2:
            cancel_event.set()

    trigger_handle = model[0].register_forward_pre_hook(trigger_on_second_layer)
    second_handle = model[1].register_forward_pre_hook(trigger_on_second_layer)
    try:
        with job_cancellation_scope("torch-job", cancel_event), torch_cancellation_guard():
            try:
                model(torch.zeros(1, 4))
                raised = False
            except JobCancelledError:
                raised = True
        assert raised is True
    finally:
        trigger_handle.remove()
        second_handle.remove()
