"""Quantitative MIR and guitar-tablature evaluation against ground-truth tabs."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from app.engines.tab_extractor.types import (
    BarGrid,
    DetectedNote,
    GuitarTuning,
    TabBarData,
)


@dataclass(frozen=True)
class GroundTruthNote:
    """Single note event from a verified ground-truth tablature aligned to audio time."""

    bar_index: int
    step_in_bar: int
    start_sec: float
    end_sec: float
    midi_note: int
    string_index: int
    fret: int
    tied: bool = False
    is_palm_muted: bool = False


@dataclass(frozen=True)
class EvaluationMetrics:
    """Comprehensive note-level, pitch-class, frame-level, and fretboard accuracy metrics."""

    song_title: str
    strategy: str
    stem_name: str
    gt_note_count: int
    pred_note_count: int
    # Note onset + exact MIDI pitch F1 (tolerance ±onset_tol_sec)
    note_precision: float
    note_recall: float
    note_f1: float
    # Note onset + pitch-class (octave-invariant) F1 — isolates octave errors!
    chroma_note_precision: float
    chroma_note_recall: float
    chroma_note_f1: float
    # Frame-level (20ms grid) exact MIDI pitch & pitch-class F1
    frame_f1: float
    frame_chroma_f1: float
    # Octave error rate among pitch-class-matched notes
    octave_error_rate: float
    # Fretboard assignment accuracy among exact-pitch matched notes
    exact_string_fret_acc: float
    # Pure Viterbi fretboard accuracy given oracle (ground-truth) pitches
    oracle_viterbi_string_fret_acc: float
    # Ergonomic playability
    avg_fret_shift: float
    max_chord_span: int
    elapsed_sec: float


def align_tab_bars_to_grids(
    gt_bars: list[dict[str, Any]],
    bar_grids: tuple[BarGrid, ...],
    start_bar_offset: int = 0,
    max_bars: int | None = None,
) -> tuple[GroundTruthNote, ...]:
    """Project verified frontend TabBar[] JSON onto sanitized audio BarGrids."""
    notes: list[GroundTruthNote] = []
    limit = min(len(gt_bars), len(bar_grids) - start_bar_offset)
    if max_bars is not None:
        limit = min(limit, max_bars)

    for rel_idx in range(max(0, limit)):
        gt_bar = gt_bars[rel_idx]
        grid = bar_grids[start_bar_offset + rel_idx]
        steps_per_bar = max(1, int(gt_bar.get("stepsPerBar") or 8))
        bar_dur = max(0.05, grid.end_sec - grid.start_sec)

        for col in gt_bar.get("columns", []):
            step = int(col.get("stepInBar", 0))
            frac = min(0.999, max(0.0, step / steps_per_bar))
            t_start = grid.start_sec + frac * bar_dur
            for n in col.get("notes", []):
                if n.get("tied"):
                    continue
                dur_steps = max(1, int(n.get("durationSteps") or 1))
                t_end = t_start + (dur_steps / steps_per_bar) * bar_dur
                notes.append(
                    GroundTruthNote(
                        bar_index=start_bar_offset + rel_idx,
                        step_in_bar=step,
                        start_sec=t_start,
                        end_sec=t_end,
                        midi_note=int(n["midiNote"]),
                        string_index=int(n["stringIndex"]),
                        fret=int(n["fret"]),
                        tied=False,
                        is_palm_muted=bool(col.get("isPalmMuted") or n.get("technique") == "pm"),
                    )
                )
    return tuple(notes)


def evaluate_extraction(
    song_title: str,
    strategy: str,
    stem_name: str,
    gt_notes: tuple[GroundTruthNote, ...],
    pred_bars: tuple[TabBarData, ...],
    bar_grids: tuple[BarGrid, ...],
    tuning: GuitarTuning,
    elapsed_sec: float,
    onset_tol_sec: float = 0.11,
    oracle_viterbi_acc: float = 0.0,
) -> EvaluationMetrics:
    """Compute note-level, pitch-class, frame-level, octave-error, and tab string/fret metrics."""
    pred_notes = _flatten_pred_tab_notes(pred_bars, bar_grids)
    if gt_notes:
        t_min = min(n.start_sec for n in gt_notes) - 0.15
        t_max = max(n.end_sec for n in gt_notes) + 0.15
        pred_notes = tuple(n for n in pred_notes if t_min <= n.start_sec <= t_max)
    else:
        t_min, t_max = 0.0, 1.0

    exact_matches = _match_notes(gt_notes, pred_notes, onset_tol_sec, octave_invariant=False)
    chroma_matches = _match_notes(gt_notes, pred_notes, onset_tol_sec, octave_invariant=True)

    n_p, n_r, n_f1 = _prf(len(exact_matches), len(pred_notes), len(gt_notes))
    c_p, c_r, c_f1 = _prf(len(chroma_matches), len(pred_notes), len(gt_notes))

    octave_errs = sum(
        1 for gi, pi in chroma_matches if gt_notes[gi].midi_note != pred_notes[pi].midi_note
    )
    octave_err_rate = (octave_errs / len(chroma_matches)) if chroma_matches else 0.0

    exact_sf = sum(
        1
        for gi, pi in exact_matches
        if gt_notes[gi].string_index == pred_notes[pi].string_index
        and gt_notes[gi].fret == pred_notes[pi].fret
    )
    sf_acc = (exact_sf / len(exact_matches)) if exact_matches else 0.0

    frame_f1, frame_chroma_f1 = _compute_frame_f1(gt_notes, pred_notes, t_min, t_max)
    avg_shift, max_span = _compute_playability(pred_bars)

    return EvaluationMetrics(
        song_title=song_title,
        strategy=strategy,
        stem_name=stem_name,
        gt_note_count=len(gt_notes),
        pred_note_count=len(pred_notes),
        note_precision=round(n_p, 4),
        note_recall=round(n_r, 4),
        note_f1=round(n_f1, 4),
        chroma_note_precision=round(c_p, 4),
        chroma_note_recall=round(c_r, 4),
        chroma_note_f1=round(c_f1, 4),
        frame_f1=round(frame_f1, 4),
        frame_chroma_f1=round(frame_chroma_f1, 4),
        octave_error_rate=round(octave_err_rate, 4),
        exact_string_fret_acc=round(sf_acc, 4),
        oracle_viterbi_string_fret_acc=round(oracle_viterbi_acc, 4),
        avg_fret_shift=round(avg_shift, 2),
        max_chord_span=max_span,
        elapsed_sec=round(elapsed_sec, 2),
    )


def _flatten_pred_tab_notes(
    pred_bars: tuple[TabBarData, ...],
    bar_grids: tuple[BarGrid, ...],
) -> tuple[GroundTruthNote, ...]:
    grid_by_idx = {g.bar_index: g for g in bar_grids}
    out: list[GroundTruthNote] = []
    for bar in pred_bars:
        grid = grid_by_idx.get(bar.index)
        bar_start = grid.start_sec if grid else bar.start_sec
        bar_end = grid.end_sec if grid else bar.end_sec
        bar_dur = max(0.05, bar_end - bar_start)
        steps = max(1, bar.steps_per_bar)
        for col in bar.columns:
            t_start = (
                grid.slot_times[col.step_in_bar]
                if grid and col.step_in_bar < len(grid.slot_times)
                else bar_start + (col.step_in_bar / steps) * bar_dur
            )
            for note in col.notes:
                if note.tied:
                    continue
                t_end = t_start + (max(1, note.duration_steps) / steps) * bar_dur
                out.append(
                    GroundTruthNote(
                        bar_index=bar.index,
                        step_in_bar=col.step_in_bar,
                        start_sec=t_start,
                        end_sec=t_end,
                        midi_note=note.midi_note,
                        string_index=note.string_index,
                        fret=note.fret,
                        tied=False,
                        is_palm_muted=col.is_palm_muted,
                    )
                )
    return tuple(out)


def _match_notes(
    gt_notes: tuple[GroundTruthNote, ...],
    pred_notes: tuple[GroundTruthNote, ...],
    onset_tol_sec: float,
    octave_invariant: bool,
) -> list[tuple[int, int]]:
    """Greedy bipartite matching sorted by smallest onset error (standard MIR evaluation)."""
    pairs: list[tuple[float, int, int]] = []
    for gi, g in enumerate(gt_notes):
        for pi, p in enumerate(pred_notes):
            dt = abs(g.start_sec - p.start_sec)
            if dt > onset_tol_sec:
                continue
            pitch_ok = (
                (g.midi_note % 12) == (p.midi_note % 12)
                if octave_invariant
                else g.midi_note == p.midi_note
            )
            if pitch_ok:
                # Prefer exact MIDI pitch when octave_invariant ties occur
                tie_break = 0.0 if g.midi_note == p.midi_note else 0.001
                pairs.append((dt + tie_break, gi, pi))

    pairs.sort(key=lambda item: item[0])
    used_g: set[int] = set()
    used_p: set[int] = set()
    matched: list[tuple[int, int]] = []
    for _, gi, pi in pairs:
        if gi in used_g or pi in used_p:
            continue
        used_g.add(gi)
        used_p.add(pi)
        matched.append((gi, pi))
    return matched


def _compute_frame_f1(
    gt_notes: tuple[GroundTruthNote, ...],
    pred_notes: tuple[GroundTruthNote, ...],
    t_min: float,
    t_max: float,
    hop_sec: float = 0.02,
) -> tuple[float, float]:
    n_frames = max(1, int(np.ceil((max(t_max, t_min + 0.1) - t_min) / hop_sec)))
    gt_roll = np.zeros((n_frames, 88), dtype=bool)
    pr_roll = np.zeros((n_frames, 88), dtype=bool)
    for note in gt_notes:
        f0 = max(0, min(n_frames - 1, int((note.start_sec - t_min) / hop_sec)))
        f1 = max(f0 + 1, min(n_frames, int((note.end_sec - t_min) / hop_sec)))
        if 21 <= note.midi_note <= 108:
            gt_roll[f0:f1, note.midi_note - 21] = True
    for note in pred_notes:
        f0 = max(0, min(n_frames - 1, int((note.start_sec - t_min) / hop_sec)))
        f1 = max(f0 + 1, min(n_frames, int((note.end_sec - t_min) / hop_sec)))
        if 21 <= note.midi_note <= 108:
            pr_roll[f0:f1, note.midi_note - 21] = True

    exact_tp = int(np.sum(gt_roll & pr_roll))
    _, _, exact_f1 = _prf(exact_tp, int(np.sum(pr_roll)), int(np.sum(gt_roll)))

    gt_chroma = np.zeros((n_frames, 12), dtype=bool)
    pr_chroma = np.zeros((n_frames, 12), dtype=bool)
    for pitch_bin in range(88):
        pc = (pitch_bin + 21) % 12
        gt_chroma[:, pc] |= gt_roll[:, pitch_bin]
        pr_chroma[:, pc] |= pr_roll[:, pitch_bin]
    chroma_tp = int(np.sum(gt_chroma & pr_chroma))
    _, _, chroma_f1 = _prf(chroma_tp, int(np.sum(pr_chroma)), int(np.sum(gt_chroma)))
    return exact_f1, chroma_f1


def _compute_playability(pred_bars: tuple[TabBarData, ...]) -> tuple[float, int]:
    shifts: list[float] = []
    max_span = 0
    prev_anchor: float | None = None
    for bar in pred_bars:
        for col in bar.columns:
            fretted = [n.fret for n in col.notes if n.fret > 0]
            if len(fretted) >= 2:
                max_span = max(max_span, max(fretted) - min(fretted))
            if fretted:
                anchor = sum(fretted) / len(fretted)
                if prev_anchor is not None:
                    shifts.append(abs(anchor - prev_anchor))
                prev_anchor = anchor
    avg_shift = (sum(shifts) / len(shifts)) if shifts else 0.0
    return avg_shift, max_span


def _prf(tp: int, pred_total: int, gt_total: int) -> tuple[float, float, float]:
    prec = (tp / pred_total) if pred_total > 0 else 0.0
    rec = (tp / gt_total) if gt_total > 0 else 0.0
    f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
    return prec, rec, f1
