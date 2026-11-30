"""Tests for embedded song artwork extraction, letterbox cropping, and /artwork API."""

from __future__ import annotations

import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.beat_tracker import DspFallbackTracker
from app.main import create_app
from app.services.artwork import extract_artwork
from tests.test_jobs_api import FakeStemSeparator, _make_mp3, _wait_until_terminal


def _make_letterboxed_mp4(path: Path) -> Path:
    """Create a 640x360 MP4 with a centered 360x360 colored artwork square and black pillarboxes."""
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=crimson:s=360x360:d=1.5",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1.5",
            "-vf",
            "pad=640:360:140:0:black",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    return path


def test_should_crop_pillarboxes_when_extracting_widescreen_mp4_artwork(tmp_path: Path) -> None:
    mp4_path = _make_letterboxed_mp4(tmp_path / "album_art.mp4")
    out_jpg = tmp_path / "artwork.jpg"

    extracted = extract_artwork(mp4_path, out_jpg, duration_seconds=1.5)
    assert extracted == out_jpg
    assert out_jpg.is_file() and out_jpg.stat().st_size > 1000

    probe = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0",
            str(out_jpg),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    width, height = (int(v) for v in probe.stdout.strip().split(","))
    assert abs(width - height) <= 4
    assert width <= 364


def test_should_serve_artwork_for_mp4_and_404_for_plain_mp3(tmp_path: Path) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    mp4_path = _make_letterboxed_mp4(tmp_path / "song_with_art.mp4")
    mp3_path = _make_mp3(tmp_path / "plain_audio.mp3")
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        with mp4_path.open("rb") as handle:
            resp = client.post(
                "/api/jobs",
                files={"file": ("song_with_art.mp4", handle, "video/mp4")},
                data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
            )
        job_id = resp.json()["id"]
        final_job = _wait_until_terminal(client, job_id)
        assert final_job["has_artwork"] is True

        art_resp = client.get(f"/api/jobs/{job_id}/artwork")
        assert art_resp.status_code == 200
        assert art_resp.headers["content-type"] == "image/jpeg"
        assert len(art_resp.content) > 1000

        with mp3_path.open("rb") as handle:
            plain_resp = client.post(
                "/api/jobs",
                files={"file": ("plain_audio.mp3", handle, "audio/mpeg")},
                data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
            )
        plain_id = plain_resp.json()["id"]
        plain_job = _wait_until_terminal(client, plain_id)
        assert plain_job["has_artwork"] is False
        assert client.get(f"/api/jobs/{plain_id}/artwork").status_code == 404
