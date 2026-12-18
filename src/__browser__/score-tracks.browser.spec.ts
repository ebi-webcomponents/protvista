/**
 * The AlphaMissense average as the whole viewer draws it, in the collapsed
 * group and in the expanded track. `score-colours.browser.spec.ts` checks the
 * theme on a bare component; this checks that the adapter, the theme and both
 * rows agree (#420).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

// `vi.unmock` cannot lift a setup file's mock in browser mode, so each mock
// is replaced by the real module (as in `highlight-clear.browser.spec.ts`).
vi.mock('@nightingale-elements/nightingale-manager', (real) => real());
vi.mock('@nightingale-elements/nightingale-navigation', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-colored-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-track-canvas', (real) => real());

import { unmountAll } from './mount.js';
import {
  PATHOGENICITY,
  expandGroup,
  mountScoreViewer,
  residue,
  type ScoreViewer,
} from './score-viewer.js';

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

const fills = async (viewer: ScoreViewer, key: string) => {
  const rects = [];
  for (let i = 1; i <= PATHOGENICITY.length; i++) {
    rects.push(await residue(viewer, key, i));
  }
  return rects.map((rect) => {
    const { fill } = getComputedStyle(rect);
    return /^rgba\(.*, 0\)$/.test(fill) ? 'transparent' : fill;
  });
};

const EXPECTED = [
  'rgb(66, 144, 191)', // 0.05: #4290bf
  'rgb(140, 188, 212)', // 0.15: #8cbcd4
  'rgb(195, 214, 224)', // 0.3: #c3d6e0
  'rgb(226, 226, 226)', // 0.4: #e2e2e2
  'rgb(237, 205, 186)', // 0.5: #edcdba
  'rgb(233, 158, 124)', // 0.6: #e99e7c
  'rgb(209, 94, 75)', // 0.8: #d15e4b
  'rgb(178, 24, 43)', // 0.9: #b2182b
  'transparent', // no score
  'rgb(226, 226, 226)', // 0.3399: #e2e2e2
];

describe('AlphaMissense average pathogenicity in the viewer', () => {
  it('draws each score range in its own colour, collapsed and expanded', async () => {
    const viewer = await mountScoreViewer();
    expect(await fills(viewer, 'AM')).toEqual(EXPECTED);

    expandGroup(viewer, 'AM');
    expect(await fills(viewer, 'AM-average')).toEqual(EXPECTED);
  });
});
