"""Embedded album art and representative video thumbnail extraction via FFmpeg."""

from __future__ import annotations

import json
import logging
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger(__name__)

ARTWORK_TIMEOUT_SECONDS = 30
MAX_ARTWORK_DIM = 640
MIN_CROP_DIM = 120
SQUARE_ASPECT_MIN = 0.85
SQUARE_ASPECT_MAX = 1.2
CROP_PATTERN = re.compile(r"crop=(\d+):(\d+):(\d+):(\d+)")


@dataclass(frozen=True)
class _VisualStreamInfo:
    index: int
    width: int
    height: int
    is_attached_pic: bool


MAX_UPLOADED_ARTWORK_BYTES = 10 * 1024 * 1024  # 10 MiB


def save_uploaded_artwork(raw_bytes: bytes, output_jpg_path: Path) -> Path | None:
    """Persist client-extracted embedded cover art to artwork.jpg (normalizing to JPEG when FFmpeg is available)."""
    if not raw_bytes or len(raw_bytes) > MAX_UPLOADED_ARTWORK_BYTES:
        return None
    is_jpeg = raw_bytes.startswith(b"\xff\xd8\xff")
    is_png = raw_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    is_webp = raw_bytes.startswith(b"RIFF") and raw_bytes[8:12] == b"WEBP"
    if not (is_jpeg or is_png or is_webp):
        return None

    output_jpg_path.parent.mkdir(parents=True, exist_ok=True)
    raw_tmp = output_jpg_path.with_suffix(".upload.tmp")
    jpg_tmp = output_jpg_path.with_suffix(".tmp.jpg")
    raw_tmp.write_bytes(raw_bytes)
    try:
        scale_filter = (
            f"scale='min({MAX_ARTWORK_DIM},iw)':'min({MAX_ARTWORK_DIM},ih)':"
            "force_original_aspect_ratio=decrease"
        )
        result = _run_quiet(
            [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-i",
                str(raw_tmp),
                "-frames:v",
                "1",
                "-vf",
                scale_filter,
                "-q:v",
                "2",
                str(jpg_tmp),
            ]
        )
        if result.returncode == 0 and jpg_tmp.is_file() and jpg_tmp.stat().st_size > 0:
            jpg_tmp.replace(output_jpg_path)
            return output_jpg_path
        jpg_tmp.unlink(missing_ok=True)
        raw_tmp.replace(output_jpg_path)
        return output_jpg_path
    finally:
        raw_tmp.unlink(missing_ok=True)
        jpg_tmp.unlink(missing_ok=True)


def extract_artwork(
    input_path: Path,
    output_jpg_path: Path,
    duration_seconds: float | None = None,
) -> Path | None:
    """Extract embedded cover art or a smart-cropped representative video frame to JPEG.

    Returns the written JPEG path, or None if the media contains no visual stream.
    """
    stream = _probe_visual_stream(input_path)
    if stream is None:
        return None

    output_jpg_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_jpg_path.with_suffix(".tmp.jpg")
    seek_sec = _pick_seek_seconds(duration_seconds, stream.is_attached_pic)
    crop_filter = _detect_letterbox_crop(input_path, stream, seek_sec)
    vf_parts = _build_filter_chain(stream.is_attached_pic, crop_filter)

    command = _build_extract_command(input_path, tmp_path, stream, seek_sec, vf_parts)
    result = _run_quiet(command)
    if result.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size == 0:
        tmp_path.unlink(missing_ok=True)
        # Retry from frame 0 without thumbnail filter for single-frame or very short MP4s
        fallback_filters = _build_filter_chain(is_attached_pic=True, crop_filter=crop_filter)
        fallback_cmd = _build_extract_command(input_path, tmp_path, stream, 0.0, fallback_filters)
        retry = _run_quiet(fallback_cmd)
        if retry.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size == 0:
            tmp_path.unlink(missing_ok=True)
            logger.debug("No extractable artwork frame found in %s", input_path.name)
            return None

    tmp_path.replace(output_jpg_path)
    return output_jpg_path


def _probe_visual_stream(input_path: Path) -> _VisualStreamInfo | None:
    command = [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "v",
        "-show_entries",
        "stream=index,width,height:stream_disposition=attached_pic",
        "-of",
        "json",
        str(input_path),
    ]
    result = _run_quiet(command)
    if result.returncode != 0:
        return None

    try:
        streams = json.loads(result.stdout).get("streams", [])
    except json.JSONDecodeError:
        return None
    if not streams:
        return None

    # Prefer explicit embedded cover art (ID3 APIC / MP4 covr) over a generic video track
    chosen = next(
        (s for s in streams if int(s.get("disposition", {}).get("attached_pic", 0)) == 1),
        streams[0],
    )
    return _VisualStreamInfo(
        index=int(chosen.get("index", 0)),
        width=int(chosen.get("width", 0) or 0),
        height=int(chosen.get("height", 0) or 0),
        is_attached_pic=int(chosen.get("disposition", {}).get("attached_pic", 0)) == 1,
    )


def _pick_seek_seconds(duration_seconds: float | None, is_attached_pic: bool) -> float:
    if is_attached_pic or not duration_seconds or duration_seconds <= 4.0:
        return 0.0
    return round(min(15.0, duration_seconds * 0.15), 2)


def _detect_letterbox_crop(
    input_path: Path, stream: _VisualStreamInfo, seek_sec: float
) -> str | None:
    if stream.is_attached_pic or stream.width <= 0 or stream.height <= 0:
        return None
    aspect = stream.width / float(stream.height)
    if SQUARE_ASPECT_MIN <= aspect <= SQUARE_ASPECT_MAX:
        return None

    command = [
        "ffmpeg",
        "-v",
        "info",
        *(["-ss", str(seek_sec)] if seek_sec > 0 else []),
        "-i",
        str(input_path),
        "-map",
        f"0:{stream.index}",
        "-t",
        "1",
        "-vf",
        "cropdetect=limit=24:round=2:reset=0",
        "-f",
        "null",
        "-",
    ]
    result = _run_quiet(command)
    matches = CROP_PATTERN.findall(result.stderr)
    if not matches:
        return None

    crop_w, crop_h, crop_x, crop_y = (int(v) for v in matches[-1])
    if crop_w < MIN_CROP_DIM or crop_h < MIN_CROP_DIM:
        return None
    if crop_w * crop_h < 0.2 * (stream.width * stream.height):
        return None
    if crop_w == stream.width and crop_h == stream.height:
        return None
    return f"crop={crop_w}:{crop_h}:{crop_x}:{crop_y}"


def _build_filter_chain(is_attached_pic: bool, crop_filter: str | None) -> list[str]:
    filters: list[str] = []
    if not is_attached_pic:
        filters.append("thumbnail=n=24")
    if crop_filter:
        filters.append(crop_filter)
    filters.append(
        f"scale='min({MAX_ARTWORK_DIM},iw)':'min({MAX_ARTWORK_DIM},ih)':force_original_aspect_ratio=decrease"
    )
    return filters


def _build_extract_command(
    input_path: Path,
    output_path: Path,
    stream: _VisualStreamInfo,
    seek_sec: float,
    vf_parts: list[str],
) -> list[str]:
    command = ["ffmpeg", "-y", "-v", "error"]
    if seek_sec > 0 and not stream.is_attached_pic:
        command.extend(["-ss", str(seek_sec)])
    command.extend(
        [
            "-i",
            str(input_path),
            "-map",
            f"0:{stream.index}",
            "-frames:v",
            "1",
            "-vf",
            ",".join(vf_parts),
            "-q:v",
            "2",
            str(output_path),
        ]
    )
    return command


def _run_quiet(command: list[str]) -> subprocess.CompletedProcess[str]:
    import sys

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
    try:
        return subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=ARTWORK_TIMEOUT_SECONDS,
            check=False,
            creationflags=creationflags,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        logger.debug("Artwork command failed: %s", exc)
        return subprocess.CompletedProcess(command, returncode=1, stdout="", stderr=str(exc))
