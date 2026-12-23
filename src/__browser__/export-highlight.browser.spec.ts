/**
 * Image export (#392) together with the click highlight (#391), with real
 * Nightingale. Network-free: a `sequence:` config with inline data.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { userEvent } from 'vitest/browser';

// `vi.unmock` cannot lift a setup file's mock in browser mode, so each mock
// is replaced by the real module (as in `export.browser.spec.ts`).
vi.mock('@nightingale-elements/nightingale-manager', (real) => real());
vi.mock('@nightingale-elements/nightingale-navigation', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-track-canvas', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence-heatmap', (real) => real());

import '../protvista-uniprot.js';
import type ProtvistaUniprot from '../protvista-uniprot.js';
import { CSS_PREFIX } from '../styles/css-prefix.js';
import { track, unmountAll } from './mount.js';

// Encoding a PNG can wait seconds for an idle page: see `export.browser.spec.ts`.
vi.setConfig({ testTimeout: 60_000 });

const N = 40;
const CONFIG = {
  sequence: 'M'.repeat(N),
  rows: [
    {
      id: 'hits',
      kind: 'features',
      data: {
        from: 'inline',
        inlineData: [{ type: 'DOMAIN', start: 5, end: 20 }],
      },
    },
    // By component: the kind it draws needs a UniProt accession.
    {
      id: 'heat',
      component: 'nightingale-sequence-heatmap',
      data: { from: 'custom' },
    },
  ],
};
const DOMAIN = '5:20';
const PINNED = '.heatmap-pinned-tooltip-content';

type Track = HTMLElement & {
  canvasScale: number;
  getXFromSeqPosition(position: number): number;
  'margin-right': number;
};

const hits = (viewer: HTMLElement) =>
  viewer.querySelector<Track>('nightingale-track-canvas');
const highlight = (viewer: HTMLElement) =>
  hits(viewer).getAttribute('highlight');

async function mountViewer(): Promise<ProtvistaUniprot> {
  const viewer = document.createElement(
    'protvista-uniprot'
  ) as ProtvistaUniprot;
  viewer.noPersistLayout = true;
  viewer.imageExport = true;
  viewer.viewerConfig = CONFIG as never;
  track(viewer);
  await vi.waitFor(
    () => {
      const t = hits(viewer);
      // At its real width, so that a position is where it will be clicked.
      const right = t.clientWidth - t['margin-right'];
      expect(
        Math.abs(t.getXFromSeqPosition(N + 1) - right)
      ).toBeLessThanOrEqual(1);
      expect(t.querySelector('svg')).not.toBeNull();
    },
    { timeout: 10000 }
  );
  await viewer.updateComplete;
  return viewer;
}

/** Highlight the domain with a real click on it. */
async function clickDomain(viewer: HTMLElement): Promise<void> {
  const t = hits(viewer);
  await userEvent.click(t, {
    position: { x: t.getXFromSeqPosition(12), y: t.clientHeight / 2 },
  });
  await vi.waitFor(() => expect(highlight(viewer)).toBe(DOMAIN));
}

/** At once, where `userEvent` could be too late for the moment meant. */
const press = (key: string) =>
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  );

/** The pixel at a point of the window, in `blob`, an image at scale 1. */
async function pixelAt(viewer: HTMLElement, blob: Blob, x: number, y: number) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const { left, top } = viewer.getBoundingClientRect();
  return [...ctx.getImageData(x - left, y - top, 1, 1).data];
}

/** The pixel above the domain, which only its highlight colours. */
function aboveDomain(viewer: HTMLElement, blob: Blob) {
  const t = hits(viewer);
  const { left, top } = t.getBoundingClientRect();
  return pixelAt(viewer, blob, left + t.getXFromSeqPosition(12), top + 2);
}

const WHITE = [255, 255, 255, 255];

let downloads: number;
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  downloads = 0;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    downloads += 1;
  });
});

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe('exporting with a feature highlighted', () => {
  it('Download image keeps the highlight, and draws it', async () => {
    const viewer = await mountViewer();
    const plain = await viewer.exportImage({ scale: 1 });
    expect(await aboveDomain(viewer, plain)).toEqual(WHITE);

    await clickDomain(viewer);
    const exportImage = vi.spyOn(viewer, 'exportImage');
    await userEvent.click(viewer.querySelector(`.${CSS_PREFIX}-image-export`));
    expect(highlight(viewer)).toBe(DOMAIN);
    await exportImage.mock.results[0].value;
    await vi.waitFor(() => expect(downloads).toBe(1));
    expect(highlight(viewer)).toBe(DOMAIN);

    const image = await viewer.exportImage({ scale: 1 });
    expect(await aboveDomain(viewer, image)).not.toEqual(WHITE);
    expect(highlight(viewer)).toBe(DOMAIN);
  });

  it('Escape before the copy is made clears the highlight, and the image is whole', async () => {
    const viewer = await mountViewer();
    const scale = hits(viewer).canvasScale;
    await clickDomain(viewer);
    const exported = viewer.exportImage({ scale: 1 });
    press('Escape');
    expect(highlight(viewer)).toBeNull();
    const image = await exported;
    const { width, height } = await createImageBitmap(image);
    expect([width, height]).toEqual([viewer.offsetWidth, viewer.offsetHeight]);
    expect(await aboveDomain(viewer, image)).toEqual(WHITE);
    expect(hits(viewer).canvasScale).toBe(scale);
  });

  it('Escape after the copy is made clears the highlight, but not in the image', async () => {
    const viewer = await mountViewer();
    const scale = hits(viewer).canvasScale;
    await clickDomain(viewer);
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      function (this: HTMLCanvasElement, ...args) {
        press('Escape');
        toBlob.apply(this, args);
      }
    );
    const image = await viewer.exportImage({ scale: 1 });
    expect(highlight(viewer)).toBeNull();
    expect(await aboveDomain(viewer, image)).not.toEqual(WHITE);
    expect(hits(viewer).canvasScale).toBe(scale);
  });

  it("leaves out the heatmap's pinned tooltip, and leaves it open", async () => {
    const viewer = await mountViewer();
    viewer.setTrackData(
      'heat',
      'heat',
      Array.from({ length: N }, (_, i) =>
        ['A', 'C'].map((yValue) => ({ xValue: i + 1, yValue, score: i / N }))
      ).flat()
    );
    await vi.waitFor(() =>
      expect(viewer.querySelector('.heatmap-svg')).not.toBeNull()
    );
    const plain = await viewer.exportImage({ scale: 1 });
    await userEvent.click(viewer.querySelector('nightingale-sequence-heatmap'));
    await vi.waitFor(() => expect(viewer.querySelector(PINNED)).not.toBeNull());
    // Its black border, at the corner furthest from the highlighted column.
    const { right, bottom } = viewer
      .querySelector(PINNED)
      .getBoundingClientRect();
    const corner = [right - 0.5, bottom - 0.5] as const;
    const image = await viewer.exportImage({ scale: 1 });
    expect(await pixelAt(viewer, image, ...corner)).toEqual(
      await pixelAt(viewer, plain, ...corner)
    );
    expect(viewer.querySelector(PINNED)).not.toBeNull();
  });
});
