"""Accelerator label detection tests for the health endpoint."""

from __future__ import annotations

from types import SimpleNamespace

from app.routes.jobs import _accelerator_label_from_torch


def _torch(*, hip: str | None = None, xpu: str | None = None, cuda_available: bool = False):
    return SimpleNamespace(
        version=SimpleNamespace(hip=hip, xpu=xpu),
        cuda=SimpleNamespace(is_available=lambda: cuda_available),
    )


def test_rocm_label_wins_when_cuda_api_reports_available() -> None:
    torch = _torch(hip="7.2.53211", cuda_available=True)

    assert _accelerator_label_from_torch(torch) == "ROCm GPU"


def test_cuda_label_when_cuda_is_available() -> None:
    assert _accelerator_label_from_torch(_torch(cuda_available=True)) == "CUDA GPU"


def test_xpu_label_when_xpu_build_is_installed() -> None:
    assert _accelerator_label_from_torch(_torch(xpu="1.3.0")) == "XPU GPU"


def test_cpu_label_when_no_accelerator_is_available() -> None:
    assert _accelerator_label_from_torch(_torch()) == "CPU"
