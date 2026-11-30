import { describe, expect, it } from 'vitest';
import {
  resolvePlayStartPos,
  resolveSeekWithLoop,
  type TabLoopRange,
} from './guitarSynth';

const LOOP_BARS_2_TO_4: TabLoopRange = {
  startBar: 1,
  startStep: 0,
  endBar: 3,
  endStep: 7,
};

describe('resolveSeekWithLoop', () => {
  it('seeks freely when loop mode is off or no loop range is selected', () => {
    expect(resolveSeekWithLoop({ bar: 5, step: 3 }, false, null)).toEqual({
      startPos: { bar: 5, step: 3 },
      nextLoopEnabled: false,
      nextLoopRange: null,
    });
    expect(resolveSeekWithLoop({ bar: 5, step: 3 }, true, null)).toEqual({
      startPos: { bar: 5, step: 3 },
      nextLoopEnabled: true,
      nextLoopRange: null,
    });
  });

  it('keeps loop active when clicking inside the loop range', () => {
    expect(resolveSeekWithLoop({ bar: 2, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 2, step: 4 },
      nextLoopEnabled: true,
      nextLoopRange: LOOP_BARS_2_TO_4,
    });
  });

  it('keeps loop active as a lead-in when clicking before the loop start', () => {
    expect(resolveSeekWithLoop({ bar: 0, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 0, step: 4 },
      nextLoopEnabled: true,
      nextLoopRange: LOOP_BARS_2_TO_4,
    });
  });

  it('exits loop mode cleanly when clicking after the loop end so playback does not snap back', () => {
    expect(resolveSeekWithLoop({ bar: 4, step: 0 }, true, LOOP_BARS_2_TO_4)).toEqual({
      startPos: { bar: 4, step: 0 },
      nextLoopEnabled: false,
      nextLoopRange: null,
    });
  });
});

describe('resolvePlayStartPos', () => {
  it('starts from activeCursor when placed inside or before an active loop range', () => {
    expect(resolvePlayStartPos({ bar: 2, step: 5 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 2,
      step: 5,
    });
    expect(resolvePlayStartPos({ bar: 0, step: 4 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 0,
      step: 4,
    });
  });

  it('falls back to loop start when cursor is unset or past the loop end', () => {
    expect(resolvePlayStartPos(null, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 1,
      step: 0,
    });
    expect(resolvePlayStartPos({ bar: 5, step: 0 }, true, LOOP_BARS_2_TO_4)).toEqual({
      bar: 1,
      step: 0,
    });
  });

  it('resumes from active cursor when loop mode is off or has no range', () => {
    expect(resolvePlayStartPos({ bar: 6, step: 2 }, false, null)).toEqual({
      bar: 6,
      step: 2,
    });
    expect(resolvePlayStartPos(null, false, null)).toEqual({
      bar: 0,
      step: 0,
    });
  });
});
