"""Stage 2 DSP splitter that decomposes an isolated guitar stem into lead and rhythm.

Uses energy-preserving soft spectral masking (M_lead + M_rhythm = 1) combining:
1. Stereo center dominance (lead guitars are typically center-panned; doubled rhythm
   guitars are commonly panned wide into the side channel).
2. Upper-mid melodic peak salience (lead lines concentrate energy into narrow
   melodic peaks above ~280 Hz, whereas rhythm comping is broadband and chordal).
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.ndimage import uniform_filter
from scipy.signal import istft, stft

STFT_NPERSEG = 2048
STFT_NOVERLAP = 1536
EPSILON = 1e-10
LEAD_LOW_CUTOFF_HZ = 260.0
LEAD_HIGH_CUTOFF_HZ = 5200.0
STEREO_WIDTH_THRESHOLD = 0.08


def split_guitar_wav(
    guitar_wav_path: Path, lead_output_path: Path, rhythm_output_path: Path
) -> tuple[Path, Path]:
    """Split a stereo or mono guitar WAV file into lead_guitar and rhythm_guitar WAVs."""
    audio, sample_rate = sf.read(guitar_wav_path, dtype="float32", always_2d=True)
    lead_audio, rhythm_audio = separate_lead_and_rhythm(audio, sample_rate)

    lead_output_path.parent.mkdir(parents=True, exist_ok=True)
    rhythm_output_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(lead_output_path, lead_audio, sample_rate, subtype="PCM_16")
    sf.write(rhythm_output_path, rhythm_audio, sample_rate, subtype="PCM_16")
    return lead_output_path, rhythm_output_path


def separate_lead_and_rhythm(
    audio: np.ndarray, sample_rate: int
) -> tuple[np.ndarray, np.ndarray]:
    """Pure DSP separation returning (lead, rhythm) arrays with identical shape to input."""
    stereo = _ensure_stereo(audio)
    num_samples = stereo.shape[0]

    freqs, _, spec_left = stft(
        stereo[:, 0], fs=sample_rate, nperseg=STFT_NPERSEG, noverlap=STFT_NOVERLAP
    )
    _, _, spec_right = stft(
        stereo[:, 1], fs=sample_rate, nperseg=STFT_NPERSEG, noverlap=STFT_NOVERLAP
    )

    lead_mask = _compute_lead_mask(freqs, spec_left, spec_right)
    rhythm_mask = 1.0 - lead_mask

    lead_stereo = _reconstruct_stereo(spec_left * lead_mask, spec_right * lead_mask, sample_rate, num_samples)
    rhythm_stereo = _reconstruct_stereo(spec_left * rhythm_mask, spec_right * rhythm_mask, sample_rate, num_samples)
    return _match_channels(lead_stereo, audio.shape[1]), _match_channels(rhythm_stereo, audio.shape[1])


def _compute_lead_mask(
    freqs: np.ndarray, spec_left: np.ndarray, spec_right: np.ndarray
) -> np.ndarray:
    spec_mid = 0.5 * (spec_left + spec_right)
    spec_side = 0.5 * (spec_left - spec_right)

    mid_power = np.abs(spec_mid) ** 2
    side_power = np.abs(spec_side) ** 2
    stereo_width = float(np.sum(side_power) / (np.sum(mid_power + side_power) + EPSILON))

    center_score = mid_power / (mid_power + side_power + EPSILON)
    melodic_score = _compute_melodic_salience(np.abs(spec_left) + np.abs(spec_right))
    register_weight = _compute_register_weight(freqs)

    if stereo_width < STEREO_WIDTH_THRESHOLD:
        combined = melodic_score * register_weight
    else:
        combined = (0.55 * center_score + 0.45 * melodic_score) * register_weight

    smoothed = uniform_filter(combined, size=(3, 5))
    return np.clip(smoothed, 0.0, 1.0).astype(np.float32)


def _compute_melodic_salience(magnitude: np.ndarray) -> np.ndarray:
    local_freq_mean = uniform_filter(magnitude, size=(25, 1))
    local_time_mean = uniform_filter(magnitude, size=(1, 15))
    peak_ratio = magnitude / (local_freq_mean + EPSILON)
    sustained_ratio = local_time_mean / (local_freq_mean + EPSILON)
    raw_salience = 0.65 * peak_ratio + 0.35 * sustained_ratio
    return 1.0 / (1.0 + np.exp(-2.2 * (raw_salience - 1.25)))


def _compute_register_weight(freqs: np.ndarray) -> np.ndarray:
    low_ramp = np.clip((freqs - 140.0) / (LEAD_LOW_CUTOFF_HZ - 140.0), 0.0, 1.0)
    high_rolloff = np.clip(1.0 - (freqs - LEAD_HIGH_CUTOFF_HZ) / 3500.0, 0.25, 1.0)
    return (low_ramp * high_rolloff)[:, np.newaxis]


def _reconstruct_stereo(
    spec_left: np.ndarray, spec_right: np.ndarray, sample_rate: int, num_samples: int
) -> np.ndarray:
    _, left = istft(spec_left, fs=sample_rate, nperseg=STFT_NPERSEG, noverlap=STFT_NOVERLAP)
    _, right = istft(spec_right, fs=sample_rate, nperseg=STFT_NPERSEG, noverlap=STFT_NOVERLAP)
    stacked = np.stack([left[:num_samples], right[:num_samples]], axis=1)
    return np.clip(stacked, -1.0, 1.0).astype(np.float32)


def _ensure_stereo(audio: np.ndarray) -> np.ndarray:
    if audio.shape[1] == 2:
        return audio
    return np.repeat(audio[:, :1], 2, axis=1)


def _match_channels(stereo: np.ndarray, original_channels: int) -> np.ndarray:
    if original_channels == 1:
        return np.mean(stereo, axis=1, keepdims=True).astype(np.float32)
    return stereo
