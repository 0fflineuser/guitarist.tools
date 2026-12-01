"""Clean ASCII guitar tablature formatter for extracted TabBarData."""

from __future__ import annotations

from app.engines.tab_extractor.types import GuitarTuning, TabBarData


def render_bars_to_ascii(
    bars: tuple[TabBarData, ...],
    tuning: GuitarTuning,
    bars_per_row: int = 4,
    skip_empty_bars: bool = True,
) -> str:
    """Render TabBarData bars into readable 6-string ASCII tablature."""
    visible = [b for b in bars if b.columns] if skip_empty_bars else list(bars)
    if not visible:
        return ""

    blocks: list[str] = []
    for row_start in range(0, len(visible), bars_per_row):
        chunk = visible[row_start : row_start + bars_per_row]
        header = "  ".join(
            f"[Bar {b.index + 1} · {round(b.bpm)} BPM]" for b in chunk
        )
        lines = [f"{label}|" for label in tuning.labels]
        for bar in chunk:
            bar_strings = _render_single_bar(bar, tuning.string_count)
            for s_idx in range(tuning.string_count):
                lines[s_idx] += bar_strings[s_idx] + "|"
        blocks.append(header + "\n" + "\n".join(lines))
    return "\n\n".join(blocks)


def _render_single_bar(bar: TabBarData, string_count: int) -> list[str]:
    col_by_step = {c.step_in_bar: c for c in bar.columns}
    # Use compact 8-step display when all notes land on even 16th slots
    step_stride = 2 if (
        bar.steps_per_bar % 2 == 0
        and bar.steps_per_bar >= 12
        and all(c.step_in_bar % 2 == 0 for c in bar.columns)
    ) else 1

    rows = ["" for _ in range(string_count)]
    for step in range(0, bar.steps_per_bar, step_stride):
        col = col_by_step.get(step)
        tokens = _format_step_tokens(col, string_count)
        width = max(2, max(len(t) for t in tokens) + 1)
        for s_idx in range(string_count):
            tok = tokens[s_idx]
            rows[s_idx] += tok.ljust(width, "-")
    return rows


def _format_step_tokens(col: object | None, string_count: int) -> list[str]:
    tokens = ["-" for _ in range(string_count)]
    if col is None:
        return tokens
    for note in col.notes:  # type: ignore[attr-defined]
        if 0 <= note.string_index < string_count:
            suffix = "b" if note.technique == "b" else ""
            tokens[note.string_index] = f"{note.fret}{suffix}"
    return tokens
