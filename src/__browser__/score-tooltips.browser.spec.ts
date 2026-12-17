/**
 * What a reader sees on clicking an AlphaFold or AlphaMissense score (#421):
 * the number with the name of its class, so the class does not rest on colour
 * alone. The tracks and the manager are real, the clicks are a real pointer's.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';

// `vi.unmock` cannot lift a setup file's mock in browser mode, so each mock
// is replaced by the real module (as in `highlight-clear.browser.spec.ts`).
vi.mock('@nightingale-elements/nightingale-manager', (real) => real());
vi.mock('@nightingale-elements/nightingale-navigation', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-colored-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-track-canvas', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence-heatmap', (real) => real());

import { unmountAll } from './mount.js';
import {
  expandGroup,
  mountScoreViewer,
  residue,
  trackElement,
  type ScoreViewer,
} from './score-viewer.js';

beforeEach(() => page.viewport(1000, 700));

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

/** Click a residue and return the text of the tooltip it opens. */
async function tooltipOf(viewer: ScoreViewer, key: string, position: number) {
  await userEvent.click(await residue(viewer, key, position));
  const tooltip = viewer.querySelector<HTMLElement>('[role="tooltip"]')!;
  expect(tooltip.hidden).toBe(false);
  return tooltip.querySelector('.content')!.innerHTML;
}

const plddt = (position: number, text: string) =>
  `<h5>Position</h5><p>${position}</p><h5>pLDDT</h5><p>${text}</p>`;
const pathogenicity = (position: number, text: string) =>
  `<h5>Position</h5><p>${position}</p><h5>Pathogenicity score</h5><p>${text}</p>`;

describe('score tooltips name the class', () => {
  it('AlphaFold confidence, collapsed and expanded', async () => {
    const viewer = await mountScoreViewer();
    expect(await tooltipOf(viewer, 'AF', 9)).toBe(plddt(9, '95 (Very high)'));

    expandGroup(viewer, 'AF');
    const track = 'AF-confidence';
    expect(await tooltipOf(viewer, track, 2)).toBe(
      plddt(2, '49.9 (Very low)')
    );
    // Either side of a limit, and on it.
    expect(await tooltipOf(viewer, track, 7)).toBe(
      plddt(7, '89.96 (Confident)')
    );
    expect(await tooltipOf(viewer, track, 8)).toBe(plddt(8, '90 (Very high)'));
  });

  it('AlphaMissense average, collapsed and expanded', async () => {
    const viewer = await mountScoreViewer();
    expect(await tooltipOf(viewer, 'AM', 8)).toBe(
      pathogenicity(8, '0.9 (Likely pathogenic)')
    );

    expandGroup(viewer, 'AM');
    const track = 'AM-average';
    expect(await tooltipOf(viewer, track, 5)).toBe(
      pathogenicity(5, '0.5 (Uncertain)')
    );
    expect(await tooltipOf(viewer, track, 10)).toBe(
      pathogenicity(10, '0.3399 (Likely benign)')
    );
  });

  it('a residue with no score opens none', async () => {
    const viewer = await mountScoreViewer();
    await userEvent.click(await residue(viewer, 'AM', 9));
    const tooltip = viewer.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.hidden).toBe(true);
  });

  it('AlphaMissense heatmap', async () => {
    const viewer = await mountScoreViewer();
    expandGroup(viewer, 'AM');
    const svg = await vi.waitFor(
      () => {
        const svg = trackElement(viewer, 'AM-heatmap')?.querySelector(
          'svg.heatmap-svg'
        );
        if (!svg) throw new Error('heatmap not drawn yet');
        return svg;
      },
      { timeout: 10000 }
    );
    // The fixture has one substitution, so one row of ten cells. The middle
    // is the edge of the sixth: step just inside it.
    const { width, height } = svg.getBoundingClientRect();
    await userEvent.click(svg, {
      position: { x: width * 0.53, y: height / 2 },
    });
    const tooltip = await vi.waitFor(() => {
      const pinned = viewer.querySelector('.heatmap-pinned-tooltip-content');
      if (!pinned) throw new Error('no tooltip yet');
      return pinned;
    });
    expect(tooltip.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'You are at x,y: 6,C score: 0.600 (Likely pathogenic)'
    );
  });
});

// With #391: the tooltips these tracks now open close as a feature's does.
describe('a score tooltip closes', () => {
  it.each<[string, (viewer: ScoreViewer) => unknown]>([
    ['on Escape', () => userEvent.keyboard('{Escape}')],
    [
      'on clearHighlight()',
      (viewer) =>
        (viewer as ScoreViewer & { clearHighlight(): void }).clearHighlight(),
    ],
  ])('%s', async (_how, close) => {
    const viewer = await mountScoreViewer();
    for (const key of ['AF', 'AM']) {
      await tooltipOf(viewer, key, 8);
      await close(viewer);
      const tooltip = viewer.querySelector<HTMLElement>('[role="tooltip"]')!;
      expect(tooltip.hidden, key).toBe(true);
      expect(trackElement(viewer, key)!.getAttribute('highlight'), key).toBe(
        null
      );
    }
  });
});
