"""Behavioral tests for beat map post-processing, legacy DB migration, and /beat-map API."""

from __future__ import annotations

import shutil
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.beat_postprocess import build_beat_map
from app.engines.beat_tracker import DspFallbackTracker
from app.main import create_app
from app.models import BeatMap
from app.services.store import JobStore
from tests.test_jobs_api import FakeStemSeparator, _make_mp3, _wait_until_terminal


class FakeBeatTracker:
    """Deterministic fake tracker emitting a tempo-changing 4/4 -> 3/4 beat map."""

    @property
    def engine_name(self) -> str:
        return "beat_this"

    @property
    def model_name(self) -> str:
        return "final0"

    def analyze(self, audio_path: Path) -> BeatMap:
        assert audio_path.is_file()
        # 8 beats at 120 BPM (0.5s spacing) + 6 beats at 150 BPM (0.4s spacing)
        beats = [0.25 + i * 0.5 for i in range(8)] + [4.25 + i * 0.4 for i in range(6)]
        downbeats = [0.25, 2.25, 4.25, 5.45]
        return build_beat_map(
            beat_times=beats,
            downbeat_times=downbeats,
            duration_seconds=7.0,
            engine=self.engine_name,
            model=self.model_name,
            analyzed_at="2026-11-30T00:00:00+00:00",
        )


def test_should_build_variable_tempo_beat_map_with_meter_change() -> None:
    beats = [0.5 + i * 0.5 for i in range(8)] + [4.5 + i * 0.4 for i in range(6)]
    downbeats = [0.5, 2.5, 4.5, 5.7]

    beat_map = build_beat_map(
        beat_times=beats,
        downbeat_times=downbeats,
        duration_seconds=7.5,
        engine="beat_this",
        model="final0",
        analyzed_at="2026-11-30T00:00:00+00:00",
    )

    assert len(beat_map.beats) == 14
    assert beat_map.is_variable_tempo is True
    assert beat_map.min_bpm <= 120.5
    assert beat_map.max_bpm >= 149.5
    assert beat_map.beats[0].is_downbeat is True
    assert beat_map.beats[0].bar_index == 0
    assert beat_map.beats[0].beats_per_bar == 4
    assert beat_map.beats[8].is_downbeat is True
    assert beat_map.beats[8].beats_per_bar == 3
    assert len(beat_map.segments) >= 2


def test_should_handle_pickup_beats_before_first_downbeat() -> None:
    beats = [0.2, 0.7, 1.2, 1.7, 2.2, 2.7, 3.2]
    downbeats = [1.2, 3.2]

    beat_map = build_beat_map(
        beat_times=beats,
        downbeat_times=downbeats,
        duration_seconds=4.0,
        engine="beat_this",
        model="final0",
        analyzed_at="2026-11-30T00:00:00+00:00",
    )

    assert beat_map.beats[0].is_downbeat is False
    assert beat_map.beats[0].bar_index == 0
    assert beat_map.beats[0].beat_in_bar == 3
    assert beat_map.beats[1].beat_in_bar == 4
    assert beat_map.beats[2].is_downbeat is True
    assert beat_map.beats[2].bar_index == 1
    assert beat_map.beats[2].beat_in_bar == 1


def test_should_migrate_legacy_sqlite_table_without_beat_columns(tmp_path: Path) -> None:
    db_path = tmp_path / "storage" / "jobs.sqlite3"
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE jobs (
                id TEXT PRIMARY KEY,
                original_filename TEXT NOT NULL,
                mode TEXT NOT NULL,
                output_format TEXT NOT NULL,
                split_guitar INTEGER NOT NULL,
                status TEXT NOT NULL,
                progress INTEGER NOT NULL,
                stage_message TEXT NOT NULL,
                duration_seconds REAL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                error_message TEXT,
                stems_json TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO jobs VALUES (
                'legacy123', 'classic_riff.mp3', 'ensemble', 'wav', 1,
                'completed', 100, 'Done', 12.0,
                '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', NULL, '[]'
            )
            """
        )
        conn.commit()

    store = JobStore(db_path, tmp_path / "storage")
    legacy_job = store.get_job("legacy123")
    assert legacy_job.original_filename == "classic_riff.mp3"
    assert legacy_job.beat_map_status.value == "none"
    assert legacy_job.median_bpm is None


def test_should_generate_retrieve_patch_and_retroactively_analyze_beat_map(tmp_path: Path) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    sample_mp3 = _make_mp3(tmp_path / "riff.mp3")
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=FakeBeatTracker(),
    )

    with TestClient(app) as client:
        health = client.get("/api/health").json()
        assert health["beat_tracker"] == "beat_this"
        assert health["beat_model"] == "final0"

        with sample_mp3.open("rb") as handle:
            create_resp = client.post(
                "/api/jobs",
                files={"file": ("riff.mp3", handle, "audio/mpeg")},
                data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
            )
        assert create_resp.status_code == 202
        job_id = create_resp.json()["id"]

        final_job = _wait_until_terminal(client, job_id)
        assert final_job["status"] == "completed"
        assert final_job["beat_map_status"] == "ready"
        assert final_job["median_bpm"] is not None
        assert final_job["is_variable_tempo"] is True

        beat_resp = client.get(f"/api/jobs/{job_id}/beat-map")
        assert beat_resp.status_code == 200
        beat_map = beat_resp.json()
        assert beat_map["model"] == "final0"
        assert len(beat_map["beats"]) == 14

        patch_resp = client.patch(
            f"/api/jobs/{job_id}/beat-map",
            json={"tempo_multiplier": 2.0, "downbeat_shift": 1, "offset_ms": -12.5},
        )
        assert patch_resp.status_code == 200
        patched = patch_resp.json()
        assert patched["overrides"]["tempo_multiplier"] == 2.0
        assert patched["overrides"]["downbeat_shift"] == 1
        assert patched["overrides"]["offset_ms"] == -12.5

        # Simulate a legacy job that only has stems on disk (no beat_map.json and no normalized.wav)
        job_dir = settings.storage_dir / job_id
        (job_dir / "beat_map.json").unlink()
        (job_dir / "normalized.wav").unlink()
        for src in job_dir.glob("source.*"):
            src.unlink()

        assert client.get(f"/api/jobs/{job_id}/beat-map").status_code == 404

        retro_resp = client.post(f"/api/jobs/{job_id}/beat-map")
        assert retro_resp.status_code == 200
        assert len(retro_resp.json()["beats"]) == 14


def test_dsp_fallback_tracker_handles_short_audio_gracefully(tmp_path: Path) -> None:
    wav_path = tmp_path / "tone.wav"
    sample_mp3 = _make_mp3(tmp_path / "tone.mp3")
    from app.services.media import extract_normalized_wav

    extract_normalized_wav(sample_mp3, wav_path)
    tracker = DspFallbackTracker()
    beat_map = tracker.analyze(wav_path)
    assert beat_map.engine == "dsp_fallback"
    assert beat_map.duration_seconds > 0.5
