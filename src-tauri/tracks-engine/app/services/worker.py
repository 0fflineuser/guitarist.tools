"""Sequential background job processor and SSE event broadcaster."""

from __future__ import annotations

import asyncio
import logging
import queue
import threading
from pathlib import Path

from app.config import AppSettings
from app.engines.base import STEM_CATALOG, STEM_ORDER, StemSeparator
from app.engines.beat_tracker import BeatTracker
from app.errors import BeatAnalysisError, TracksError
from app.models import (
    BeatMap,
    BeatMapStatus,
    JobRecord,
    JobStatus,
    SeparationRequest,
    StemMetadata,
)
from app.services.artwork import extract_artwork
from app.services.media import (
    encode_stem_output,
    extract_normalized_wav,
    mix_stems_to_wav,
    probe_media,
)
from app.services.store import JobStore

logger = logging.getLogger(__name__)


class EventBroker:
    """In-memory pub/sub broker delivering job updates to async SSE subscribers."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: dict[str, list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[JobRecord]]]] = {}

    def subscribe(self, job_id: str) -> asyncio.Queue[JobRecord]:
        """Register an async queue for a job ID on the current event loop."""
        loop = asyncio.get_running_loop()
        subscriber_queue: asyncio.Queue[JobRecord] = asyncio.Queue()
        with self._lock:
            self._subscribers.setdefault(job_id, []).append((loop, subscriber_queue))
        return subscriber_queue

    def unsubscribe(self, job_id: str, subscriber_queue: asyncio.Queue[JobRecord]) -> None:
        """Remove a previously registered subscriber queue."""
        with self._lock:
            listeners = self._subscribers.get(job_id, [])
            remaining = [(lp, q) for lp, q in listeners if q is not subscriber_queue]
            if remaining:
                self._subscribers[job_id] = remaining
            else:
                self._subscribers.pop(job_id, None)

    def publish(self, record: JobRecord) -> None:
        """Push an updated JobRecord snapshot to all active subscribers for that job."""
        with self._lock:
            listeners = list(self._subscribers.get(record.id, []))
        for loop, subscriber_queue in listeners:
            if not loop.is_closed():
                loop.call_soon_threadsafe(subscriber_queue.put_nowait, record)


class JobWorker:
    """Single-threaded background worker ensuring predictable GPU/MPS memory usage."""

    def __init__(
        self,
        settings: AppSettings,
        store: JobStore,
        separator: StemSeparator,
        beat_tracker: BeatTracker,
        broker: EventBroker,
    ) -> None:
        self._settings = settings
        self._store = store
        self._separator = separator
        self._beat_tracker = beat_tracker
        self._broker = broker
        self._beat_lock = threading.Lock()
        self._queue: queue.Queue[tuple[str, Path] | None] = queue.Queue()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        """Start the background worker daemon thread."""
        if self._thread is not None and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run_loop, name="tracks-worker", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Signal the worker thread to exit cleanly after finishing the current item."""
        if self._thread is None:
            return
        self._queue.put(None)
        self._thread.join(timeout=5.0)
        self._thread = None

    def enqueue(self, job_id: str, uploaded_path: Path) -> None:
        """Queue an uploaded media file for asynchronous stem separation."""
        self._queue.put((job_id, uploaded_path))

    def _run_loop(self) -> None:
        while True:
            item = self._queue.get()
            if item is None:
                self._queue.task_done()
                return
            job_id, uploaded_path = item
            try:
                self._process_job(job_id, uploaded_path)
            except Exception:
                logger.exception("Unexpected worker error for job %s", job_id)
            finally:
                self._queue.task_done()

    def _process_job(self, job_id: str, uploaded_path: Path) -> None:
        try:
            job = self._store.get_job(job_id)
            normalized_wav = self._prepare_audio(job_id, uploaded_path)
            raw_stems = self._run_separation(job, normalized_wav)
            stems_metadata = self._encode_all_stems(job, raw_stems)
            self._analyze_beats_nonfatal(job_id, normalized_wav)
            self._emit_update(
                job_id,
                status=JobStatus.COMPLETED,
                progress=100,
                stage_message="All stems extracted and ready to mix",
                stems=stems_metadata,
            )
        except TracksError as exc:
            logger.warning("Job %s failed: %s", job_id, exc)
            self._emit_failure(job_id, str(exc))
        except Exception as exc:
            logger.exception("Job %s failed with unexpected error", job_id)
            self._emit_failure(job_id, f"Separation failed unexpectedly: {exc}")

    def analyze_existing_job(self, job_id: str, *, force: bool = False) -> BeatMap:
        """Run beat tracking on demand for a completed job and persist the resulting BeatMap."""
        job = self._store.get_job(job_id)
        if not force and self._store.beat_map_path(job_id).is_file():
            existing = self._store.load_beat_map(job_id)
            if job.beat_map_status is not BeatMapStatus.READY:
                self._store.save_beat_map(job_id, existing)
            return existing

        audio_path = self._resolve_analysis_wav(job)
        self._store.update_job(job_id, beat_map_status=BeatMapStatus.ANALYZING)
        try:
            with self._beat_lock:
                beat_map = self._beat_tracker.analyze(audio_path)
            updated = self._store.save_beat_map(job_id, beat_map)
            self._broker.publish(updated)
            return beat_map
        except Exception as exc:
            self._store.update_job(job_id, beat_map_status=BeatMapStatus.FAILED)
            if isinstance(exc, TracksError):
                raise
            raise BeatAnalysisError(f"Beat analysis failed for job '{job_id}': {exc}") from exc

    def _analyze_beats_nonfatal(self, job_id: str, normalized_wav: Path) -> None:
        self._emit_update(
            job_id,
            status=JobStatus.ANALYZING_BEATS,
            progress=94,
            beat_map_status=BeatMapStatus.ANALYZING,
            stage_message=f"Detecting beats & tempo changes ({self._beat_tracker.model_name})...",
        )
        try:
            with self._beat_lock:
                beat_map = self._beat_tracker.analyze(normalized_wav)
            updated = self._store.save_beat_map(job_id, beat_map)
            self._broker.publish(updated)
        except Exception:
            logger.exception("Beat analysis failed for job %s; continuing without beat map", job_id)
            self._emit_update(job_id, beat_map_status=BeatMapStatus.FAILED)

    def _resolve_analysis_wav(self, job: JobRecord) -> Path:
        job_dir = self._store.job_dir(job.id)
        normalized_wav = job_dir / "normalized.wav"
        if normalized_wav.is_file():
            return normalized_wav

        for candidate in sorted(job_dir.glob("source.*")):
            if candidate.is_file():
                return extract_normalized_wav(candidate, normalized_wav, self._settings.sample_rate)

        stems_dir = self._store.stems_dir(job.id)
        primary_stems = [
            stems_dir / stem.filename
            for stem in job.stems
            if not stem.is_sub_stem and (stems_dir / stem.filename).is_file()
        ]
        fallback_stems = primary_stems or [
            stems_dir / stem.filename
            for stem in job.stems
            if (stems_dir / stem.filename).is_file()
        ]
        if not fallback_stems:
            raise BeatAnalysisError(f"No audio files found on disk to analyze job '{job.id}'.")
        return mix_stems_to_wav(fallback_stems, normalized_wav, self._settings.sample_rate)

    def _prepare_audio(self, job_id: str, uploaded_path: Path) -> Path:
        self._emit_update(
            job_id,
            status=JobStatus.EXTRACTING_AUDIO,
            progress=10,
            stage_message="Extracting audio stream and song artwork...",
        )
        probe = probe_media(uploaded_path)
        artwork = extract_artwork(
            uploaded_path, self._store.artwork_path(job_id), probe.duration_seconds
        )
        normalized_wav = self._store.job_dir(job_id) / "normalized.wav"
        extract_normalized_wav(uploaded_path, normalized_wav, self._settings.sample_rate)
        self._emit_update(
            job_id,
            duration_seconds=probe.duration_seconds,
            has_artwork=artwork is not None,
            progress=15,
        )
        return normalized_wav

    def _run_separation(self, job: JobRecord, normalized_wav: Path) -> dict[str, Path]:
        request = SeparationRequest(
            job_id=job.id,
            normalized_wav_path=str(normalized_wav),
            output_dir=str(self._store.job_dir(job.id)),
            mode=job.mode,
            split_guitar=job.split_guitar,
        )
        return self._separator.separate(
            request,
            on_progress=lambda status, progress, msg: self._emit_update(
                job.id, status=status, progress=progress, stage_message=msg
            ),
        )

    def _encode_all_stems(
        self, job: JobRecord, raw_stems: dict[str, Path]
    ) -> tuple[StemMetadata, ...]:
        self._emit_update(
            job.id,
            status=JobStatus.ENCODING_STEMS,
            progress=88,
            stage_message=f"Encoding stems to {job.output_format.value.upper()}...",
        )
        stems_dir = self._store.stems_dir(job.id)
        extension = job.output_format.value
        ordered_ids = [sid for sid in STEM_ORDER if sid in raw_stems]
        extra_ids = [sid for sid in raw_stems if sid not in STEM_ORDER]

        results: list[StemMetadata] = []
        for stem_id in (*ordered_ids, *extra_ids):
            descriptor = STEM_CATALOG.get(stem_id)
            filename = f"{stem_id}.{extension}"
            destination = encode_stem_output(
                raw_stems[stem_id], stems_dir / filename, job.output_format
            )
            results.append(
                StemMetadata(
                    id=stem_id,
                    label=descriptor.label if descriptor else stem_id.replace("_", " ").title(),
                    group=descriptor.group if descriptor else "other",
                    filename=filename,
                    format=job.output_format,
                    size_bytes=destination.stat().st_size,
                    is_experimental=descriptor.is_experimental if descriptor else False,
                    is_sub_stem=descriptor.is_sub_stem if descriptor else False,
                    parent_stem=descriptor.parent_stem if descriptor else None,
                )
            )
        return tuple(results)

    def _emit_update(self, job_id: str, **updates: object) -> None:
        updated = self._store.update_job(job_id, **updates)
        self._broker.publish(updated)

    def _emit_failure(self, job_id: str, message: str) -> None:
        updated = self._store.update_job(
            job_id,
            status=JobStatus.FAILED,
            stage_message="Processing failed",
            error_message=message,
        )
        self._broker.publish(updated)
