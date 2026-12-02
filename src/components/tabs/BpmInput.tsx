import { useEffect, useState, type KeyboardEvent } from 'react';

export const DEFAULT_MIN_BPM = 30;
export const DEFAULT_MAX_BPM = 300;

/** Parses a free-form BPM draft string and clamps to `[min, max]`, falling back when empty or invalid. */
export function parseCommittedBpm(
  draft: string,
  fallback: number,
  min = DEFAULT_MIN_BPM,
  max = DEFAULT_MAX_BPM,
): number {
  const trimmed = draft.trim();
  if (!trimmed) return Math.max(min, Math.min(max, Math.round(fallback)));
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return Math.max(min, Math.min(max, Math.round(fallback)));
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

export interface BpmInputProps {
  value: number;
  min?: number;
  max?: number;
  className?: string;
  ariaLabel?: string;
  onChange: (nextBpm: number) => void;
}

/**
 * Unconstrained-while-typing numeric BPM input that commits & clamps only on blur, Enter,
 * or ArrowUp/ArrowDown stepping so users can freely delete, replace, and paste tempos.
 */
export function BpmInput({
  value,
  min = DEFAULT_MIN_BPM,
  max = DEFAULT_MAX_BPM,
  className,
  ariaLabel = 'Tempo BPM',
  onChange,
}: BpmInputProps) {
  const [draft, setDraft] = useState(() => String(value));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(value));
    }
  }, [isFocused, value]);

  const commitDraft = (rawDraft: string) => {
    const committed = parseCommittedBpm(rawDraft, value, min, max);
    setDraft(String(committed));
    if (committed !== value) {
      onChange(committed);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      commitDraft(draft);
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(String(value));
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = parseCommittedBpm(draft, value, min, max);
      const step = e.shiftKey ? 5 : 1;
      const next = Math.max(min, Math.min(max, base + (e.key === 'ArrowUp' ? step : -step)));
      setDraft(String(next));
      if (next !== value) {
        onChange(next);
      }
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      enterKeyHint="done"
      autoComplete="off"
      spellCheck={false}
      className={className}
      value={draft}
      aria-label={ariaLabel}
      onFocus={() => setIsFocused(true)}
      onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        setIsFocused(false);
        commitDraft(draft);
      }}
    />
  );
}
