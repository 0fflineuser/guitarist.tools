"""SQLite persistence and local filesystem storage for separation jobs."""

from __future__ import annotations

import json
import shutil
import sqlite3
import threading
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from app.errors import JobNotFoundError, StemNotFoundError
from app.models import JobRecord, JobStatus, OutputFormat, SeparationMode, StemMetadata

CREATE_JOBS_TABLE_SQL = """
CREATE TABLE IF NOT EXISTS jobs (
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


def utc_now_iso() -> str:
    """Return the current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


class JobStore:
    """Thread-safe SQLite store and per-job artifact directory manager."""

    def __init__(self, database_path: Path, storage_dir: Path) -> None:
        self._database_path = database_path
        self._storage_dir = storage_dir
        self._lock = threading.Lock()
        self._storage_dir.mkdir(parents=True, exist_ok=True)
        self._database_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def create_job(
        self,
        job_id: str,
        original_filename: str,
        mode: SeparationMode,
        output_format: OutputFormat,
        split_guitar: bool,
    ) -> JobRecord:
        """Insert a newly queued job and initialize its storage directories."""
        now = utc_now_iso()
        record = JobRecord(
            id=job_id,
            original_filename=original_filename,
            mode=mode,
            output_format=output_format,
            split_guitar=split_guitar,
            status=JobStatus.QUEUED,
            progress=0,
            stage_message="Queued for processing",
            created_at=now,
            updated_at=now,
        )
        self.job_dir(job_id).mkdir(parents=True, exist_ok=True)
        self.stems_dir(job_id).mkdir(parents=True, exist_ok=True)
        self._save_record(record)
        return record

    def get_job(self, job_id: str) -> JobRecord:
        """Retrieve a job by ID or raise JobNotFoundError."""
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            raise JobNotFoundError(f"Job '{job_id}' was not found.")
        return self._row_to_record(row)

    def list_jobs(self, limit: int = 25) -> list[JobRecord]:
        """Return the most recent jobs ordered newest first."""
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [self._row_to_record(row) for row in rows]

    def update_job(self, job_id: str, **updates: object) -> JobRecord:
        """Apply immutable field updates to an existing job record."""
        current = self.get_job(job_id)
        updated = current.model_copy(update={**updates, "updated_at": utc_now_iso()})
        self._save_record(updated)
        return updated

    def delete_job(self, job_id: str) -> None:
        """Delete a job record and its stored media files from disk."""
        self.get_job(job_id)
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
            conn.commit()
        shutil.rmtree(self.job_dir(job_id), ignore_errors=True)

    def job_dir(self, job_id: str) -> Path:
        """Return the root storage directory for a given job."""
        return self._storage_dir / job_id

    def stems_dir(self, job_id: str) -> Path:
        """Return the final encoded stems directory for a given job."""
        return self.job_dir(job_id) / "stems"

    def resolve_stem_path(self, job_id: str, stem_id: str) -> tuple[StemMetadata, Path]:
        """Resolve a stem ID to its metadata and verified path on disk."""
        job = self.get_job(job_id)
        stem = next((item for item in job.stems if item.id == stem_id), None)
        if stem is None:
            raise StemNotFoundError(f"Stem '{stem_id}' not found for job '{job_id}'.")

        stem_path = self.stems_dir(job_id) / stem.filename
        if not stem_path.is_file():
            raise StemNotFoundError(f"Stem file '{stem.filename}' is missing on disk.")
        return stem, stem_path

    def build_stems_zip(self, job_id: str) -> Path:
        """Package all completed stems for a job into a cached ZIP archive."""
        job = self.get_job(job_id)
        if not job.stems:
            raise StemNotFoundError(f"Job '{job_id}' has no stems available to download.")

        zip_path = self.job_dir(job_id) / f"{Path(job.original_filename).stem}_stems.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for stem in job.stems:
                stem_path = self.stems_dir(job_id) / stem.filename
                if stem_path.is_file():
                    archive.write(stem_path, arcname=stem.filename)
        return zip_path

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(CREATE_JOBS_TABLE_SQL)
            conn.commit()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._database_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _save_record(self, record: JobRecord) -> None:
        stems_json = json.dumps([stem.model_dump(mode="json") for stem in record.stems])
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO jobs (
                    id, original_filename, mode, output_format, split_guitar,
                    status, progress, stage_message, duration_seconds,
                    created_at, updated_at, error_message, stems_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.id,
                    record.original_filename,
                    record.mode.value,
                    record.output_format.value,
                    int(record.split_guitar),
                    record.status.value,
                    record.progress,
                    record.stage_message,
                    record.duration_seconds,
                    record.created_at,
                    record.updated_at,
                    record.error_message,
                    stems_json,
                ),
            )
            conn.commit()

    def _row_to_record(self, row: sqlite3.Row) -> JobRecord:
        raw_stems = json.loads(row["stems_json"])
        stems = tuple(StemMetadata(**item) for item in raw_stems)
        return JobRecord(
            id=row["id"],
            original_filename=row["original_filename"],
            mode=SeparationMode(row["mode"]),
            output_format=OutputFormat(row["output_format"]),
            split_guitar=bool(row["split_guitar"]),
            status=JobStatus(row["status"]),
            progress=int(row["progress"]),
            stage_message=row["stage_message"],
            duration_seconds=row["duration_seconds"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            error_message=row["error_message"],
            stems=stems,
        )
