"""Thread-scoped tqdm progress capture and instant cancellation guards for separation engines."""

from __future__ import annotations

import contextlib
import threading
import time
from dataclasses import dataclass
from typing import Callable, Iterator

from app.engines.torch_runtime import get_loaded_torch
from app.errors import JobCancelledError

DEFAULT_MIN_EMIT_INTERVAL_SEC = 0.4
BYTES_PER_MIB = 1024 * 1024
BYTE_UNITS = frozenset({"B", "iB", "b"})


@dataclass(frozen=True)
class TqdmProgressTick:
    """Normalized progress snapshot captured from a tqdm progress bar."""

    completed: int
    total: int
    percent: int
    unit: str
    eta_seconds: float | None
    elapsed_seconds: float
    is_download: bool


TqdmTickCallback = Callable[[TqdmProgressTick], None]

_HOOK_LOCK = threading.Lock()
_THREAD_CALLBACKS: dict[int, TqdmTickCallback] = {}
_THREAD_CANCEL_EVENTS: dict[int, tuple[str, threading.Event]] = {}
_ORIG_INIT: Callable[..., object] | None = None
_ORIG_UPDATE: Callable[..., object] | None = None
_ORIG_CLOSE: Callable[..., object] | None = None


def interpolate_progress(start: int, end: int, percent: int) -> int:
    """Map a 0-100 stage percentage smoothly onto an overall [start, end] range."""
    clamped = max(0, min(100, percent))
    return start + int(round((end - start) * (clamped / 100.0)))


def format_eta_short(eta_seconds: float | None) -> str | None:
    """Format a remaining duration in seconds into a concise human string (e.g. '2m 15s')."""
    if eta_seconds is None or eta_seconds < 0:
        return None
    rounded = int(round(eta_seconds))
    if rounded < 60:
        return f"{rounded}s"
    hours, remainder = divmod(rounded, 3600)
    minutes, seconds = divmod(remainder, 60)
    if hours > 0:
        return f"{hours}h {minutes:02d}m"
    return f"{minutes}m {seconds:02d}s"


def check_job_cancelled() -> None:
    """Raise JobCancelledError immediately if the current worker thread's job was cancelled."""
    entry = _THREAD_CANCEL_EVENTS.get(threading.get_ident())
    if entry is None:
        return
    job_id, cancel_event = entry
    if cancel_event.is_set():
        raise JobCancelledError(f"Job '{job_id}' was cancelled.")


@contextlib.contextmanager
def job_cancellation_scope(job_id: str, cancel_event: threading.Event) -> Iterator[None]:
    """Bind a cancellation event to the current worker thread for nested stage/hook checks."""
    tid = threading.get_ident()
    with _HOOK_LOCK:
        previous = _THREAD_CANCEL_EVENTS.get(tid)
        _THREAD_CANCEL_EVENTS[tid] = (job_id, cancel_event)
    try:
        yield
    finally:
        with _HOOK_LOCK:
            if previous is None:
                _THREAD_CANCEL_EVENTS.pop(tid, None)
            else:
                _THREAD_CANCEL_EVENTS[tid] = previous


@contextlib.contextmanager
def torch_cancellation_guard() -> Iterator[None]:
    """Abort PyTorch neural inference mid-chunk on the next module forward call when cancelled."""
    tid = threading.get_ident()
    entry = _THREAD_CANCEL_EVENTS.get(tid)
    if entry is None:
        yield
        return

    job_id, cancel_event = entry
    if get_loaded_torch() is None:
        yield
        return
    try:
        import torch.nn.modules.module as torch_module
    except Exception:
        yield
        return

    register_hook = getattr(torch_module, "register_module_forward_pre_hook", None)
    if register_hook is None:
        yield
        return

    def _on_forward_pre(_module: object, _inputs: object) -> None:
        if threading.get_ident() == tid and cancel_event.is_set():
            raise JobCancelledError(f"Job '{job_id}' was cancelled during model inference.")

    handle = register_hook(_on_forward_pre)
    try:
        yield
    finally:
        handle.remove()


def _build_tick_from_bar(bar: object) -> TqdmProgressTick | None:
    total_raw = getattr(bar, "total", None)
    if total_raw is None or total_raw <= 0:
        return None

    completed_raw = max(0.0, float(getattr(bar, "n", 0) or 0))
    total_float = float(total_raw)
    unit_raw = str(getattr(bar, "unit", "it") or "it")
    is_download = (
        unit_raw in BYTE_UNITS or bool(getattr(bar, "unit_scale", False)) and unit_raw == "iB"
    )

    format_dict = getattr(bar, "format_dict", None) or {}
    elapsed = float(format_dict.get("elapsed", 0.0) or 0.0)
    rate = format_dict.get("rate")
    if (rate is None or rate <= 0) and completed_raw > 0 and elapsed > 0.1:
        rate = completed_raw / elapsed

    remaining = max(0.0, total_float - completed_raw)
    eta_seconds = (remaining / float(rate)) if (rate is not None and float(rate) > 0) else None
    percent = max(0, min(100, int(round((completed_raw / total_float) * 100.0))))

    if is_download:
        return TqdmProgressTick(
            completed=max(0, int(round(completed_raw / BYTES_PER_MIB))),
            total=max(1, int(round(total_float / BYTES_PER_MIB))),
            percent=percent,
            unit="MB",
            eta_seconds=eta_seconds,
            elapsed_seconds=elapsed,
            is_download=True,
        )

    return TqdmProgressTick(
        completed=max(0, int(round(completed_raw))),
        total=max(1, int(round(total_float))),
        percent=percent,
        unit="chunks",
        eta_seconds=eta_seconds,
        elapsed_seconds=elapsed,
        is_download=False,
    )


def _dispatch_bar_tick(bar: object) -> None:
    check_job_cancelled()
    callback = _THREAD_CALLBACKS.get(threading.get_ident())
    if callback is None:
        return
    tick = _build_tick_from_bar(bar)
    if tick is None:
        return
    try:
        callback(tick)
    except JobCancelledError:
        raise
    except Exception:
        # Progress reporting must never interrupt model execution
        return


def _install_tqdm_hooks() -> None:
    global _ORIG_INIT, _ORIG_UPDATE, _ORIG_CLOSE
    if _ORIG_UPDATE is not None:
        return

    from tqdm.std import tqdm as std_tqdm

    _ORIG_INIT = std_tqdm.__init__
    _ORIG_UPDATE = std_tqdm.update
    _ORIG_CLOSE = std_tqdm.close

    def patched_init(self: object, *args: object, **kwargs: object) -> None:
        assert _ORIG_INIT is not None
        _ORIG_INIT(self, *args, **kwargs)
        _dispatch_bar_tick(self)

    def patched_update(self: object, n: float = 1) -> object:
        assert _ORIG_UPDATE is not None
        result = _ORIG_UPDATE(self, n)
        _dispatch_bar_tick(self)
        return result

    def patched_close(self: object) -> object:
        assert _ORIG_CLOSE is not None
        try:
            _dispatch_bar_tick(self)
        finally:
            result = _ORIG_CLOSE(self)
        return result

    std_tqdm.__init__ = patched_init  # type: ignore[method-assign]
    std_tqdm.update = patched_update  # type: ignore[method-assign]
    std_tqdm.close = patched_close  # type: ignore[method-assign]


def _uninstall_tqdm_hooks_if_idle() -> None:
    global _ORIG_INIT, _ORIG_UPDATE, _ORIG_CLOSE
    if _THREAD_CALLBACKS or _ORIG_UPDATE is None:
        return

    from tqdm.std import tqdm as std_tqdm

    if _ORIG_INIT is not None:
        std_tqdm.__init__ = _ORIG_INIT  # type: ignore[method-assign]
    std_tqdm.update = _ORIG_UPDATE  # type: ignore[method-assign]
    if _ORIG_CLOSE is not None:
        std_tqdm.close = _ORIG_CLOSE  # type: ignore[method-assign]
    _ORIG_INIT = None
    _ORIG_UPDATE = None
    _ORIG_CLOSE = None


@contextlib.contextmanager
def capture_tqdm_progress(
    on_tick: TqdmTickCallback,
    *,
    min_interval_sec: float = DEFAULT_MIN_EMIT_INTERVAL_SEC,
) -> Iterator[None]:
    """Capture tqdm progress updates on the current thread and emit throttled ticks."""
    tid = threading.get_ident()
    last_emit = 0.0
    last_key: tuple[int, int, str, bool] | None = None

    def throttled(tick: TqdmProgressTick) -> None:
        nonlocal last_emit, last_key
        check_job_cancelled()
        key = (tick.completed, tick.total, tick.unit, tick.is_download)
        if key == last_key:
            return
        now = time.monotonic()
        is_milestone = tick.completed in (0, 1) or tick.completed >= tick.total
        if not is_milestone and (now - last_emit) < min_interval_sec:
            return
        last_emit = now
        last_key = key
        on_tick(tick)

    with _HOOK_LOCK:
        _install_tqdm_hooks()
        previous = _THREAD_CALLBACKS.get(tid)
        _THREAD_CALLBACKS[tid] = throttled
    try:
        yield
    finally:
        with _HOOK_LOCK:
            if previous is None:
                _THREAD_CALLBACKS.pop(tid, None)
            else:
                _THREAD_CALLBACKS[tid] = previous
            _uninstall_tqdm_hooks_if_idle()
