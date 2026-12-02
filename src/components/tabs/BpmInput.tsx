import { useState, type KeyboardEvent } from 'react';
import { DEFAULT_MAX_BPM, DEFAULT_MIN_BPM, parseCommittedBpm } from './bpmInputUtils';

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
  const [draft, setDraft] = useState<string | null>(null);
  const displayValue = draft ?? String(value);

  const commitDraft = (rawDraft: string) => {
    const committed = parseCommittedBpm(rawDraft, value, min, max);
    setDraft(null);
    if (committed !== value) {
      onChange(committed);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      commitDraft(displayValue);
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(null);
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = parseCommittedBpm(displayValue, value, min, max);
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
      value={displayValue}
      aria-label={ariaLabel}
      onFocus={() => setDraft(String(value))}
      onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (draft !== null) {
          commitDraft(draft);
        }
      }}
    />
  );
}
