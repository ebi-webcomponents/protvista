/**
 * The arithmetic behind the zoom and pan buttons: the next displayed range
 * for a press, and which presses would change nothing.
 *
 * A range is 1-based and inclusive, as `display-start` / `display-end` are.
 * A drag or a scroll leaves fractions in it; every range computed here is in
 * whole residues and inside the sequence.
 */

export interface DisplayRange {
  start: number;
  end: number;
}

export type RangeAction =
  'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'reset';

/**
 * The fewest residues the buttons zoom in to. The same limit Nightingale
 * puts on Ctrl+scroll (`MIN_ZOOMED_COLUMNS`); below it the ruler cannot draw
 * its window, which needs `start < end`.
 */
export const MIN_RESIDUES = 2;

/** Each press of zoom in halves the range; zoom out doubles it. */
const ZOOM_FACTOR = 2;

/** How much of the window a press of pan moves by. The rest stays in view. */
const PAN_FRACTION = 0.5;

/** A drag can stop a rounding error short of an end; that counts as there. */
const TOLERANCE = 0.05;

const clamp = (n: number, min: number, max: number) =>
  Math.min(Math.max(n, min), max);

const minResidues = (length: number) => Math.min(MIN_RESIDUES, length);

const residues = ({ start, end }: DisplayRange) => end - start + 1;

/** `count` residues from `start`, moved inside the sequence if need be. */
function placed(start: number, count: number, length: number): DisplayRange {
  const first = clamp(Math.round(start), 1, length - count + 1);
  return { start: first, end: first + count - 1 };
}

/** `range` with the parts outside a sequence of `length` cut off. */
export function clampRange(
  { start, end }: { start?: number; end?: number },
  length: number
): DisplayRange {
  const first = clamp(start ?? 1, 1, length);
  return { start: first, end: clamp(end ?? length, first, length) };
}

/** The range after one press of `action`. */
export function nextRange(
  action: RangeAction,
  range: DisplayRange,
  length: number
): DisplayRange {
  const count = clamp(Math.round(residues(range)), minResidues(length), length);
  const zoomTo = (n: number) => {
    const next = clamp(Math.round(n), minResidues(length), length);
    return placed((range.start + range.end + 1 - next) / 2, next, length);
  };
  const step = Math.max(1, Math.round(count * PAN_FRACTION));
  switch (action) {
    case 'zoom-in':
      return zoomTo(count / ZOOM_FACTOR);
    case 'zoom-out':
      return zoomTo(count * ZOOM_FACTOR);
    case 'pan-left':
      return placed(range.start - step, count, length);
    case 'pan-right':
      return placed(range.start + step, count, length);
    case 'reset':
      return { start: 1, end: length };
  }
}

/** The actions that would change nothing at `range`. */
export function spentActions(
  range: DisplayRange,
  length: number
): Set<RangeAction> {
  const spent = new Set<RangeAction>();
  const atStart = range.start <= 1 + TOLERANCE;
  const atEnd = range.end >= length - TOLERANCE;
  if (atStart) spent.add('pan-left');
  if (atEnd) spent.add('pan-right');
  if (atStart && atEnd) spent.add('zoom-out').add('reset');
  if (residues(range) <= minResidues(length) + TOLERANCE) spent.add('zoom-in');
  return spent;
}
