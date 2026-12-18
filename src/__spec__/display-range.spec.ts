/**
 * The arithmetic of the zoom and pan buttons (#419). What a press does to the
 * viewer is in `range-controls.browser.spec.ts`.
 */
import { describe, expect, it } from 'vitest';
import {
  MIN_RESIDUES,
  clampRange,
  nextRange,
  spentActions,
  type DisplayRange,
  type RangeAction,
} from '../display-range.js';

const LENGTH = 600;
const range = (start: number, end: number): DisplayRange => ({ start, end });
const spent = (r: DisplayRange, length = LENGTH) =>
  [...spentActions(r, length)].sort();
const last = (ranges: DisplayRange[]) => ranges[ranges.length - 1];
/** Every range reached by pressing `action` until it is spent. */
function press(action: RangeAction, from: DisplayRange, length = LENGTH) {
  const seen = [from];
  while (!spentActions(last(seen), length).has(action)) {
    seen.push(nextRange(action, last(seen), length));
    if (seen.length > 2000) throw new Error(`${action} never ends`);
  }
  return seen;
}

describe('nextRange', () => {
  it.each<[RangeAction, DisplayRange, DisplayRange]>([
    ['zoom-in', range(1, 600), range(151, 450)],
    ['zoom-in', range(151, 450), range(226, 375)],
    ['zoom-out', range(226, 375), range(151, 450)],
    ['pan-right', range(101, 200), range(151, 250)],
    ['pan-left', range(101, 200), range(51, 150)],
    ['reset', range(101, 200), range(1, 600)],
    // At an end of the sequence: the size of the range is kept.
    ['pan-left', range(21, 120), range(1, 100)],
    ['pan-right', range(481, 580), range(501, 600)],
    ['zoom-out', range(1, 100), range(1, 200)],
    ['zoom-out', range(501, 600), range(401, 600)],
    ['zoom-out', range(100, 500), range(1, 600)],
    // What a drag leaves: fractions.
    ['zoom-in', range(1.27, 599.61), range(151, 450)],
    ['pan-right', range(100.7, 200.2), range(151, 250)],
  ])('%s from %j gives %j', (action, from, to) => {
    expect(nextRange(action, from, LENGTH)).toEqual(to);
  });

  it('zooms in to exactly the minimum, in whole residues', () => {
    const steps = press('zoom-in', range(1, LENGTH));
    const { start, end } = last(steps);
    expect(end - start + 1).toBe(MIN_RESIDUES);
    expect(steps.every((r) => Number.isInteger(r.start + r.end))).toBe(true);
  });

  it('zooms out to the whole sequence from anywhere', () => {
    for (const from of [range(1, 2), range(300, 301), range(599, 600)]) {
      expect(last(press('zoom-out', from))).toEqual(range(1, LENGTH));
    }
  });

  it('pans over every residue, at every size, and stops at the ends', () => {
    for (const size of [2, 3, 75, 599]) {
      const there = press('pan-right', range(1, size));
      expect(last(there)).toEqual(range(LENGTH - size + 1, LENGTH));
      there.slice(1).forEach((r, i) => {
        expect(r.end - r.start + 1).toBe(size);
        expect(r.start, 'no gap').toBeLessThanOrEqual(there[i].end + 1);
      });
      const back = press('pan-left', last(there));
      expect(last(back)).toEqual(range(1, size));
    }
  });
});

describe('spentActions', () => {
  it.each([
    [
      'the whole sequence',
      range(1, 600),
      ['pan-left', 'pan-right', 'reset', 'zoom-out'],
    ],
    ['the start', range(1, 100), ['pan-left']],
    ['the end', range(501, 600), ['pan-right']],
    ['the middle', range(200, 300), []],
    ['the minimum', range(200, 201), ['zoom-in']],
    // Nightingale rounds a drag to hundredths, which can fall just short.
    [
      'both ends, nearly',
      range(1.01, 599.99),
      ['pan-left', 'pan-right', 'reset', 'zoom-out'],
    ],
    ['a fifth of a residue from the start', range(1.2, 100), []],
  ])('at %s', (_where, at, expected) => {
    expect(spent(at)).toEqual(expected);
  });

  it('is every action on a sequence of one or two residues', () => {
    for (const length of [1, 2]) {
      expect(spent(range(1, length), length)).toHaveLength(5);
    }
  });

  it('leaves three residues one step of zoom, and panning after it', () => {
    expect(spent(range(1, 3), 3)).not.toContain('zoom-in');
    const zoomed = nextRange('zoom-in', range(1, 3), 3);
    expect(zoomed.end - zoomed.start).toBe(1);
    expect(spent(zoomed, 3)).toContain('zoom-in');
    expect(last(press('pan-left', zoomed, 3))).toEqual(range(1, 2));
    expect(last(press('pan-right', zoomed, 3))).toEqual(range(2, 3));
  });

  it('is never an action that would still change a range of whole residues', () => {
    const actions: RangeAction[] = [
      'zoom-in',
      'zoom-out',
      'pan-left',
      'pan-right',
      'reset',
    ];
    for (const length of [1, 2, 3, 4, 9]) {
      for (let start = 1; start <= length; start += 1) {
        for (let end = Math.min(start + 1, length); end <= length; end += 1) {
          const r = range(start, end);
          if (end - start + 1 < Math.min(2, length)) continue;
          for (const action of actions) {
            const moves =
              JSON.stringify(nextRange(action, r, length)) !==
              JSON.stringify(r);
            expect(
              spentActions(r, length).has(action),
              `${action} ${start}-${end}/${length}`
            ).toBe(!moves);
          }
        }
      }
    }
  });
});

describe('clampRange', () => {
  it('is the whole sequence when nothing is recorded', () => {
    expect(clampRange({}, 600)).toEqual(range(1, 600));
  });

  it('cuts a range at the ends of the sequence', () => {
    expect(clampRange({ start: -3, end: 700 }, 600)).toEqual(range(1, 600));
    expect(clampRange({ start: 400, end: 500 }, 300)).toEqual(range(300, 300));
    // And a press from there still works.
    expect(nextRange('zoom-in', range(300, 300), 300)).toEqual(range(299, 300));
  });
});
