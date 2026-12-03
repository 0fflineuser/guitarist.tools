"""Thread-safe, single-attempt PyTorch loader and non-poisoning accelerator detection.

PyTorch 2.x enforces that `torch` can only be initialized once per process: if an initial
`import torch` fails (for example inside a swallowed `try/except` probe on `/api/health`)
and a later call attempts `import torch` again, PyTorch raises:

    ImportError: `torch` can only be initialized once per process, so this module cannot
    be imported again: neither via `importlib.reload(torch)`, nor by re-importing after
    a failed `import torch`.

That secondary error masks the true underlying cause and permanently poisons the server.
Centralizing every PyTorch access through this module prevents:
  1. `/api/health` from importing `torch` in-process before separation runs.
  2. Cleanup/cancellation hooks from triggering a redundant `import torch`.
  3. Concurrent worker/request threads from racing on first `import torch`.
  4. Secondary re-import errors from hiding the original import failure.
"""

from __future__ import annotations

import importlib.util
import logging
import os
import platform
import subprocess
import sys
import threading
from types import ModuleType

logger = logging.getLogger(__name__)

_TORCH_LOCK = threading.Lock()
_TORCH_MODULE: ModuleType | None = None
_TORCH_IMPORT_ERROR: str | None = None
_ACCELERATOR_LABEL_CACHE: str | None = None

_CUDA_PROBE_TIMEOUT_SECONDS = 8.0


def get_loaded_torch() -> ModuleType | None:
    """Return the already-initialized `torch` module without ever triggering a new import."""
    if _TORCH_MODULE is not None:
        return _TORCH_MODULE
    existing = sys.modules.get("torch")
    if isinstance(existing, ModuleType) and hasattr(existing, "Tensor"):
        return existing
    return None


def load_torch() -> ModuleType:
    """Import and return `torch` at most once per process under a thread lock.

    If the first import fails, logs the full traceback, caches the original failure message,
    and raises a descriptive `RuntimeError` on subsequent calls instead of re-importing
    `torch` and triggering PyTorch's opaque single-initialization guard.
    """
    global _TORCH_MODULE, _TORCH_IMPORT_ERROR

    if _TORCH_MODULE is not None:
        return _TORCH_MODULE
    if _TORCH_IMPORT_ERROR is not None:
        raise RuntimeError(_TORCH_IMPORT_ERROR)

    with _TORCH_LOCK:
        if _TORCH_MODULE is not None:
            return _TORCH_MODULE
        if _TORCH_IMPORT_ERROR is not None:
            raise RuntimeError(_TORCH_IMPORT_ERROR)

        existing = sys.modules.get("torch")
        if isinstance(existing, ModuleType) and hasattr(existing, "Tensor"):
            _TORCH_MODULE = existing
            return existing

        try:
            import torch  # type: ignore[import-not-found]
        except Exception as exc:
            logger.exception("Initial PyTorch import failed in tracks-engine process")
            detail = f"{type(exc).__name__}: {exc}"
            _TORCH_IMPORT_ERROR = (
                f"PyTorch failed to initialize ({detail}). "
                "Re-run 'Install Extraction Engine' in Songs to repair the local Python runtime."
            )
            raise RuntimeError(_TORCH_IMPORT_ERROR) from exc

        _TORCH_MODULE = torch
        return torch


def _has_nvidia_device_node() -> bool:
    """Cheap Linux check for an NVIDIA kernel device node before spawning any CUDA probe."""
    if platform.system() != "Linux":
        return True
    return os.path.exists("/dev/nvidiactl") or os.path.exists("/dev/nvidia0")


def _probe_cuda_in_subprocess() -> bool:
    """Check `torch.cuda.is_available()` in a short-lived child process so the API server
    can never be poisoned by a failed `import torch` during a `/api/health` check."""
    if importlib.util.find_spec("torch") is None:
        return False
    if not _has_nvidia_device_node():
        return False
    try:
        completed = subprocess.run(
            [
                sys.executable,
                "-c",
                "import torch; print('1' if torch.cuda.is_available() else '0')",
            ],
            capture_output=True,
            text=True,
            timeout=_CUDA_PROBE_TIMEOUT_SECONDS,
            check=False,
        )
        return completed.returncode == 0 and completed.stdout.strip() == "1"
    except Exception:
        logger.debug("Subprocess CUDA probe failed; defaulting accelerator label to CPU", exc_info=True)
        return False


def detect_accelerator_label() -> str:
    """Return a user-facing accelerator badge without risking in-process `torch` poisoning."""
    global _ACCELERATOR_LABEL_CACHE

    if _ACCELERATOR_LABEL_CACHE is not None:
        return _ACCELERATOR_LABEL_CACHE

    if platform.system() == "Darwin" and platform.machine() == "arm64":
        _ACCELERATOR_LABEL_CACHE = "MPS · CoreML"
        return _ACCELERATOR_LABEL_CACHE

    loaded = get_loaded_torch()
    if loaded is not None:
        try:
            label = "CUDA GPU" if loaded.cuda.is_available() else "CPU"
        except Exception:
            label = "CPU"
        _ACCELERATOR_LABEL_CACHE = label
        return label

    label = "CUDA GPU" if _probe_cuda_in_subprocess() else "CPU"
    _ACCELERATOR_LABEL_CACHE = label
    return label


def _reset_state_for_tests() -> None:
    """Reset module-level caches (for isolated unit tests only)."""
    global _TORCH_MODULE, _TORCH_IMPORT_ERROR, _ACCELERATOR_LABEL_CACHE
    with _TORCH_LOCK:
        _TORCH_MODULE = None
        _TORCH_IMPORT_ERROR = None
        _ACCELERATOR_LABEL_CACHE = None
