/**
 * Image export with real Nightingale: the PNG is decoded and its pixels read,
 * which is the only way to know that the tracks were drawn, at the export
 * scale, and that the controls were not.
 *
 * Network-free: a `sequence:` config with inline data.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { userEvent } from 'vitest/browser';

// `vi.unmock` cannot lift a setup file's mock in browser mode ("mock
// wasn't registered"), so each mock is replaced by the real module.
vi.mock('@nightingale-elements/nightingale-manager', (real) => real());
vi.mock('@nightingale-elements/nightingale-navigation', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-track-canvas', (real) => real());
vi.mock('@nightingale-elements/nightingale-variation-canvas', (real) => real());

// The real library, with a way for a spec to step in.
vi.mock('@zumer/snapdom', async (real) => {
  const library = await real<typeof import('@zumer/snapdom')>();
  return { ...library, snapdom: vi.fn(library.snapdom) };
});

import { snapdom } from '@zumer/snapdom';
import '../protvista-uniprot.js';
import type ProtvistaUniprot from '../protvista-uniprot.js';
import { captureViewer } from '../export/capture.js';
import { CSS_PREFIX } from '../styles/css-prefix.js';
import { track, unmountAll } from './mount.js';
import { expectNoA11yViolations } from './axe.js';

const RESIDUES = 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPILSRV';
/** The feature's `#1f77b4`. */
const FEATURE_RGB = [31, 119, 180];
const WHITE = [255, 255, 255];

const CONFIG = {
  sequence: RESIDUES,
  rows: [
    {
      id: 'lab',
      label: 'Lab hits',
      kind: 'features',
      data: {
        from: 'inline',
        inlineData: [
          {
            type: 'DOMAIN',
            start: 5,
            end: 20,
            description: 'a',
            color: '#1f77b4',
            // The default, 0.9, would blend the colour with the background.
            opacity: 1,
          },
        ],
      },
    },
    {
      id: 'mine',
      label: 'My variants',
      kind: 'variants',
      data: {
        from: 'inline',
        format: 'csv',
        inlineData: 'position,variant,wildType,description\n8,A,K,v\n20,G,S,w',
      },
    },
    {
      id: 'other',
      label: 'Other hits',
      kind: 'features',
      data: {
        from: 'inline',
        inlineData: [{ type: 'REGION', start: 2, end: 9, description: 'b' }],
      },
    },
  ],
};

type CanvasTrack = HTMLElement & {
  canvasScale: number;
  width: number;
  getXFromSeqPosition(position: number): number;
};

const TRACKS = 'nightingale-track-canvas, nightingale-variation-canvas';
const BUTTON = `.${CSS_PREFIX}-image-export`;

const canvasTracks = (el: HTMLElement) => [
  ...el.querySelectorAll<CanvasTrack>(TRACKS),
];
const scales = (el: HTMLElement) =>
  canvasTracks(el).map((t) => [
    t.canvasScale,
    // Back to a plain value too, not the accessor that held it.
    Object.getOwnPropertyDescriptor(t, 'canvasScale')?.get === undefined,
  ]);
const raised = (el: HTMLElement, scale: number) =>
  canvasTracks(el).every((t) => t.canvasScale === scale);
/**
 * What the capture library leaves on the page, other than the empty, hidden
 * frame it keeps for the next capture.
 */
const leftovers = () =>
  document.querySelectorAll(
    '[data-snapdom-sandbox], [data-snapdom-internal]:not(iframe[aria-hidden="true"])'
  ).length;

/** Mount in an 800px host, without waiting for anything. */
function startViewer(attrs: string[] = []): ProtvistaUniprot {
  const host = track(document.createElement('div'));
  host.style.width = '800px';
  const el = document.createElement('protvista-uniprot') as ProtvistaUniprot;
  for (const a of ['no-persist-layout', ...attrs]) el.setAttribute(a, '');
  el.viewerConfig = CONFIG as never;
  host.append(el);
  return el;
}

/** Mount, and wait until every track has drawn. */
async function mountViewer(attrs: string[] = []): Promise<ProtvistaUniprot> {
  const el = startViewer(attrs);
  await vi.waitFor(
    () => {
      if (!el.querySelector('nightingale-navigation svg .tick')) {
        throw new Error('the ruler has not drawn');
      }
      const tracks = canvasTracks(el);
      if (tracks.length !== 3) throw new Error('no tracks yet');
      for (const t of tracks) {
        const canvas = t.querySelector('canvas');
        if (!canvas || !t.width || canvas.width !== Math.floor(t.width)) {
          throw new Error(`${t.localName} has not drawn`);
        }
      }
    },
    { timeout: 10000 }
  );
  await el.updateComplete;
  return el;
}

/** A PNG's size, and its pixels read in CSS pixels of the captured element. */
async function decode(blob: Blob, scale: number) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const read = (x: number, y: number, w: number, h: number) =>
    ctx.getImageData(
      Math.round(x * scale),
      Math.round(y * scale),
      Math.max(1, Math.round(w * scale)),
      Math.max(1, Math.round(h * scale))
    ).data;
  return {
    width: bitmap.width,
    height: bitmap.height,
    differsFrom: (other: { data: Uint8ClampedArray }) =>
      pixels.some((value, i) => value !== other.data[i]),
    data: pixels,
    pixel: (x: number, y: number) => [...read(x, y, 0, 0)].slice(0, 3),
    /** The distinct colours in a box. */
    colors: (x: number, y: number, w: number, h: number) => {
      const data = read(x, y, w, h);
      const seen = new Set<string>();
      for (let i = 0; i < data.length; i += 4) {
        seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
      }
      return [...seen];
    },
  };
}

/** The middle of the known feature, relative to the viewer. */
function featurePoint(el: HTMLElement) {
  const [lab] = canvasTracks(el);
  const box = lab.getBoundingClientRect();
  const origin = el.getBoundingClientRect();
  return [
    box.left - origin.left + lab.getXFromSeqPosition(12),
    box.top - origin.top + box.height / 2,
  ] as const;
}

/** The box of the track in the last row ("Other hits"), relative to the viewer. */
function lastTrackBox(el: HTMLElement) {
  const box = canvasTracks(el)[2].getBoundingClientRect();
  const origin = el.getBoundingClientRect();
  return [
    box.left - origin.left,
    box.top - origin.top,
    box.width,
    box.height,
  ] as const;
}

const toggleCustomize = (el: HTMLElement) =>
  el.querySelector<HTMLElement>(`.${CSS_PREFIX}-customize-toggle`).click();

/** Past the start of an export, and well before the end of one. */
const midExport = () => new Promise((resolve) => setTimeout(resolve, 5));

/** The Customize cell, relative to the viewer, inside its border. */
function toolbarBox(el: HTMLElement) {
  const origin = el.getBoundingClientRect();
  const r = el
    .querySelector(`.${CSS_PREFIX}-nav-track-label`)
    .getBoundingClientRect();
  return [
    r.left - origin.left + 2,
    r.top - origin.top + 2,
    r.width - 4,
    r.height - 4,
  ] as const;
}

/** The width of every track's canvases (a variants track has two) at `scale`. */
const drawnWidths = (el: HTMLElement, scale: number) =>
  canvasTracks(el).flatMap((t) =>
    [...t.querySelectorAll('canvas')].map(() => Math.floor(t.width * scale))
  );

/** The width of each track's canvas as the capture copies it, in order. */
function watchCopies(): number[] {
  const widths: number[] = [];
  const toDataURL = HTMLCanvasElement.prototype.toDataURL;
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(
    function (this: HTMLCanvasElement, ...args) {
      if (this.closest(TRACKS)) widths.push(this.width);
      return toDataURL.apply(this, args);
    }
  );
  return widths;
}

function expectColor(actual: number[], expected: number[]) {
  actual.forEach((v, i) =>
    expect(Math.abs(v - expected[i]), `${actual}`).toBeLessThanOrEqual(3)
  );
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  unmountAll();
  vi.restoreAllMocks();
});

describe('exportImage()', () => {
  it('returns a PNG at scale × the viewer, with the tracks and without the controls', async () => {
    const el = await mountViewer(['image-export']);
    const before = scales(el);
    const { offsetWidth, offsetHeight } = el;
    const blob = await el.exportImage({ scale: 2 });

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
    const image = await decode(blob, 2);
    // The viewer in whole pixels, as SnapDOM copies it: the zoom and pan row
    // can leave its height a fraction of a pixel over a whole one.
    expect(image.width).toBe(offsetWidth * 2);
    expect(image.width).toBe(1600);
    expect(image.height).toBe(offsetHeight * 2);

    expectColor(image.pixel(...featurePoint(el)), FEATURE_RGB);
    // The Customize cell: one colour, the page's, from edge to edge. On
    // screen it holds three buttons.
    expect(el.querySelector(BUTTON)).not.toBeNull();
    expect(image.colors(...toolbarBox(el))).toEqual([WHITE.join(',')]);

    expect(before).toEqual([
      [1, true],
      [1, true],
      [1, true],
    ]);
    expect(scales(el)).toEqual(before);
    expect(leftovers()).toBe(0);
  });

  it('keeps the range the zoom buttons set, without the buttons', async () => {
    const el = await mountViewer();
    const x = featurePoint(el)[0];
    await userEvent.click(el.querySelector('[aria-label="Zoom in"]'));
    await vi.waitFor(() => expect(featurePoint(el)[0]).not.toBeCloseTo(x, 0));
    const image = await decode(await el.exportImage({ scale: 2 }), 2);
    expect(image.colors(...toolbarBox(el))).toEqual([WHITE.join(',')]);
    expectColor(image.pixel(...featurePoint(el)), FEATURE_RGB);
    // Residues 11 to 30 are shown, so the feature, 5 to 20, now reaches the
    // left edge and ends halfway.
    const [lab] = canvasTracks(el);
    const at = (residue: number) =>
      image.pixel(
        featurePoint(el)[0] +
          lab.getXFromSeqPosition(residue) -
          lab.getXFromSeqPosition(12),
        featurePoint(el)[1]
      );
    expectColor(at(11.5), FEATURE_RGB);
    expectColor(at(20.5), FEATURE_RGB);
    expectColor(at(22), WHITE);
  });

  it('is three times the screen size by default', async () => {
    const el = await mountViewer();
    const image = await decode(await el.exportImage(), 3);
    expect(image.width).toBe(2400);
  });

  it('captures every canvas track drawn at the export scale, variants included', async () => {
    const el = await mountViewer();
    const copied = watchCopies();
    // 6, not 2: a variants track puts its scale back on its own every frame,
    // and at a small scale it can be caught in time by luck.
    await el.exportImage({ scale: 6 });
    expect(copied).toHaveLength(4);
    expect(copied).toEqual(drawnWidths(el, 6));
  });

  it('puts the scale back, and leaves nothing on the page, when the capture fails', async () => {
    const el = await mountViewer();
    const before = scales(el);
    let wasRaised = false;
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
      wasRaised = raised(el, 2);
      cb(null);
    });
    await expect(el.exportImage({ scale: 2 })).rejects.toThrow(
      'could not encode the image'
    );
    expect(wasRaised).toBe(true);
    expect(scales(el)).toEqual(before);
    expect(leftovers()).toBe(0);
    // And a failure does not block the next one.
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockRestore();
    expect((await el.exportImage({ scale: 1 })).size).toBeGreaterThan(0);
  });

  it('keeps concurrent exports apart', async () => {
    const el = await mountViewer();
    const before = scales(el);
    const copied = watchCopies();
    const wanted = [2, 4, 1];
    const images = await Promise.all(
      wanted.map(async (scale) =>
        decode(await el.exportImage({ scale }), scale)
      )
    );
    expect(images.map((i) => i.width)).toEqual([1600, 3200, 800]);
    // Each one copied every track at its own scale, not at another's.
    expect(copied).toEqual(wanted.flatMap((scale) => drawnWidths(el, scale)));
    expect(scales(el)).toEqual(before);
  });

  it('rejects a scale that is not a number above 0', async () => {
    const el = await mountViewer();
    for (const scale of [0, -1, NaN, Infinity, '2' as never]) {
      await expect(el.exportImage({ scale }), `${scale}`).rejects.toThrow(
        RangeError
      );
    }
  });

  it('says so when the image is too large for the browser, and redraws nothing', async () => {
    const el = await mountViewer();
    const redraw = canvasTracks(el).map((t) =>
      vi.spyOn(
        t as never as { onCanvasScaleChange(): void },
        'onCanvasScaleChange'
      )
    );
    await expect(el.exportImage({ scale: 1000 })).rejects.toThrow(
      /^An image of 800000 × \d+ pixels is too large/
    );
    for (const spy of redraw) expect(spy).not.toHaveBeenCalled();
  });

  it('leaves out an open tooltip', async () => {
    const el = await mountViewer();
    const tooltip = el.querySelector<HTMLElement>('.protvista-tooltip');
    const [x, y] = featurePoint(el);
    tooltip.hidden = false;
    tooltip.querySelector('.content').textContent = 'A feature';
    Object.assign(tooltip.style, {
      background: '#f00',
      width: '200px',
      height: '40px',
      position: 'fixed',
      left: `${el.getBoundingClientRect().left + x - 100}px`,
      top: `${el.getBoundingClientRect().top + y - 20}px`,
    });
    const covering = document.elementFromPoint(
      el.getBoundingClientRect().left + x,
      el.getBoundingClientRect().top + y
    );
    expect(tooltip.contains(covering), 'the tooltip covers the feature').toBe(
      true
    );
    const image = await decode(await el.exportImage({ scale: 1 }), 1);
    expectColor(image.pixel(x, y), FEATURE_RGB);
  });

  it('leaves Customize mode first, so a hidden row is not in the image', async () => {
    const el = await mountViewer();
    el.setRowVisibility('other', false);
    await el.updateComplete;
    const height = el.offsetHeight;
    toggleCustomize(el);
    await el.updateComplete;
    expect(el.offsetHeight).toBeGreaterThan(height);

    const image = await decode(await el.exportImage({ scale: 1 }), 1);
    expect(el.querySelector(`.${CSS_PREFIX}--customizing`)).toBeNull();
    expect(image.height).toBe(height);
    // The tracks are rebuilt on the way out of the mode, and drawn by then.
    expectColor(image.pixel(...featurePoint(el)), FEATURE_RGB);
  });

  it('closes Customize mode when it is opened during the export', async () => {
    const el = await mountViewer();
    el.setRowVisibility('other', false);
    await el.updateComplete;
    const height = el.offsetHeight;

    const exported = el.exportImage({ scale: 2 });
    await midExport();
    toggleCustomize(el);
    const image = await decode(await exported, 2);
    expect(el.querySelector(`.${CSS_PREFIX}--customizing`)).toBeNull();
    expect(image.height).toBe(height * 2);
    expectColor(image.pixel(...featurePoint(el)), FEATURE_RGB);
  });

  it('draws the whole viewer when a row appears during the export', async () => {
    const el = await mountViewer();
    el.setRowVisibility('other', false);
    await el.updateComplete;
    const height = el.offsetHeight;

    const exported = el.exportImage({ scale: 2 });
    await midExport();
    el.setRowVisibility('other', true);
    const image = await decode(await exported, 2);
    const now = el.offsetHeight;
    expect(now).toBeGreaterThan(height);
    expect(image.height).toBe(now * 2);
    expect(image.colors(...lastTrackBox(el)).length).toBeGreaterThan(1);
    expect(scales(el)).toEqual([
      [1, true],
      [1, true],
      [1, true],
    ]);
  });

  for (const scale of [1, 3]) {
    it(`waits for the tracks to draw when called as soon as they mount, at scale ${scale}`, async () => {
      const el = startViewer();
      await new Promise<void>((resolve) => {
        new MutationObserver((_, observer) => {
          if (!el.querySelector('nightingale-manager')) return;
          observer.disconnect();
          resolve();
        }).observe(el, { childList: true, subtree: true });
      });
      // Not yet given its width, so nothing is drawn.
      expect(canvasTracks(el)[0].width).toBeLessThan(100);

      const image = await decode(await el.exportImage({ scale }), scale);
      expect(image.height).toBe(el.offsetHeight * scale);
      expectColor(image.pixel(...featurePoint(el)), FEATURE_RGB);
      expect(image.colors(...lastTrackBox(el)).length).toBeGreaterThan(1);
      // The same image as one taken at leisure: ruler, sequence, axis letters.
      const later = await decode(await el.exportImage({ scale }), scale);
      expect(later.height).toBe(image.height);
      expect(image.differsFrom(later)).toBe(false);
    });
  }

  it('rejects when the viewer is removed from the page', async () => {
    const el = await mountViewer();
    const before = scales(el);
    const exported = el.exportImage({ scale: 2 });
    el.remove();
    await expect(exported).rejects.toThrow('removed from the page');
    expect(scales(el)).toEqual(before);
    expect(leftovers()).toBe(0);
  });

  it('rejects while there is nothing to draw', async () => {
    const el = document.createElement('protvista-uniprot') as ProtvistaUniprot;
    el.suspend = true;
    track(el);
    await expect(el.exportImage()).rejects.toThrow('nothing to export yet');
  });
});

describe('what is captured', () => {
  function block(tag: string, css: string, ...children: (Node | string)[]) {
    const el = document.createElement(tag);
    el.style.cssText = `display: block; margin: 0; ${css}`;
    el.append(...children);
    return el;
  }

  /** A stand-in for the viewer, so a spec can shape the page around it. */
  function standIn(children: Node[], background = '') {
    const el = block(
      'div',
      'width: 200px; font: 16px sans-serif',
      block('nightingale-manager', '', ...children)
    );
    track(block('div', `background: ${background}`, el));
    return el;
  }

  it('stops at the top of the 3D structure, leaving no blank space', async () => {
    const el = standIn([
      block('p', 'height: 50px', 'Tracks'),
      block('protvista-uniprot-structure', 'height: 300px; background: #f00'),
    ]);
    expect(el.getBoundingClientRect().height).toBe(350);
    const image = await decode(await captureViewer(el, { scale: 2 }), 2);
    expect([image.width, image.height]).toEqual([400, 100]);
    expect(image.colors(0, 0, 200, 50)).not.toContain('255,0,0');
  });

  it('blends a translucent background with the page behind it, as on screen', async () => {
    const el = standIn(
      [block('p', 'height: 50px; color: #fff', 'Tracks')],
      '#102030'
    );
    el.style.background = 'rgba(255, 0, 0, 0.5)';
    const image = await decode(await captureViewer(el, { scale: 1 }), 1);
    expectColor(image.pixel(198, 48), [136, 16, 24]);
  });

  it('draws a box as ticked or not as it is now, not as it started', async () => {
    // As Nightingale's variant filter has it: `checked` in the markup, and
    // only the property follows the visitor.
    const boxes = [false, true].map((checked) => {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.setAttribute('checked', '');
      box.checked = checked;
      box.style.cssText =
        'margin: 0; width: 20px; height: 20px; accent-color: #f00';
      // In a line of its own, as the filter lays them out.
      return block('div', 'height: 20px', box);
    });
    const el = standIn([...boxes, block('p', 'height: 50px', 'Tracks')]);
    const image = await decode(await captureViewer(el, { scale: 1 }), 1);
    expect(image.colors(0, 0, 20, 20)).not.toContain('255,0,0');
    expect(image.colors(0, 20, 20, 20)).toContain('255,0,0');
  });

  it('is not held up by a track that redraws itself the same', async () => {
    // As a variants track does on every frame, and a tooltip under a moving
    // pointer. Here faster than the capture looks.
    const axis = block('p', 'height: 50px', 'Tracks');
    const tooltip = block('div', 'position: fixed');
    tooltip.className = 'protvista-tooltip';
    const el = standIn([axis, tooltip]);
    let x = 0;
    const timer = setInterval(() => {
      axis.setAttribute('class', 'axis');
      axis.textContent = 'Tracks';
      tooltip.style.left = `${(x += 1)}px`;
    }, 1);
    try {
      const image = await decode(await captureViewer(el, { scale: 1 }), 1);
      expect(image.height).toBe(50);
    } finally {
      clearInterval(timer);
    }
  });

  it('rejects when a track never draws, rather than leave it blank', async () => {
    // A track that has not been given its width, as on a page in a
    // background tab.
    const track = Object.assign(block('div', 'height: 50px', 'Tracks'), {
      width: 10,
      'min-width': 10,
      onDimensionsChange: () => undefined,
    });
    const el = standIn([track]);
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 1000));
    await expect(captureViewer(el)).rejects.toThrow('did not finish drawing');
  });

  it('copies again when the viewer changes while it is being copied', async () => {
    const text = block('p', 'height: 50px; background: #f00', 'Tracks');
    const el = standIn([text]);
    const real = vi.mocked(snapdom).getMockImplementation();
    vi.mocked(snapdom).mockClear();
    vi.mocked(snapdom).mockImplementationOnce(async (...args) => {
      const copy = await real(...args);
      text.style.background = '#00f';
      text.style.height = '80px';
      return copy;
    });
    const image = await decode(await captureViewer(el, { scale: 1 }), 1);
    expect(snapdom).toHaveBeenCalledTimes(2);
    expect(image.height).toBe(80);
    expectColor(image.pixel(198, 78), [0, 0, 255]);
  });

  it('rejects when the library makes a smaller image than asked for', async () => {
    const el = standIn([block('p', 'height: 50px', 'Tracks')]);
    const real = vi.mocked(snapdom).getMockImplementation();
    vi.mocked(snapdom).mockImplementationOnce(async (...args) => {
      const copy = await real(...args);
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      return { ...copy, meta: copy.meta, toCanvas: async () => canvas };
    });
    await expect(captureViewer(el, { scale: 2 })).rejects.toThrow(
      'An image of 400 × 100 pixels is too large'
    );
  });

  it("says what to check when the library can't draw", async () => {
    const el = standIn([block('p', 'height: 50px', 'Tracks')]);
    vi.mocked(snapdom).mockRejectedValueOnce(
      new Error('Invalid image request.')
    );
    await expect(captureViewer(el)).rejects.toThrow('Content-Security-Policy');
  });

  it('rejects a blank image rather than saving one', async () => {
    const el = standIn([block('p', 'height: 50px')]);
    await expect(captureViewer(el)).rejects.toThrow('could not draw the image');
  });

  it('rejects a viewer that is not on screen', async () => {
    const el = standIn([block('p', '', 'Tracks')]);
    el.style.display = 'none';
    await expect(captureViewer(el)).rejects.toThrow('has no size');
  });
});

describe('the Download image button', () => {
  let downloads: { name: string; href: string }[];
  beforeEach(() => {
    downloads = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloads.push({ name: this.download, href: this.href });
    });
  });

  const status = (el: HTMLElement) =>
    el.querySelector(`.${CSS_PREFIX}-live-region`).textContent.trim();

  it('is absent without the attribute', async () => {
    const el = await mountViewer();
    expect(el.querySelector(BUTTON)).toBeNull();
    expect(el.textContent).not.toContain('Download image');
  });

  it('saves the PNG once, shows that it is busy, and keeps focus', async () => {
    const el = await mountViewer(['image-export']);
    const button = el.querySelector<HTMLButtonElement>(BUTTON);
    expect(button.textContent.trim()).toBe('Download image');
    const toggle = el.querySelector(`.${CSS_PREFIX}-customize-toggle`);
    expect(button.previousElementSibling).toBe(toggle);
    await expectNoA11yViolations(el);

    const exportImage = vi.spyOn(el, 'exportImage');
    button.focus();
    await userEvent.keyboard('{Enter}{Enter}');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(status(el)).toBe('Preparing image…');

    await vi.waitFor(() => expect(status(el)).toBe('Image downloaded.'), {
      timeout: 10000,
    });
    expect(exportImage).toHaveBeenCalledTimes(1);
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toBe('protvista.png');
    expect(downloads[0].href).toMatch(/^blob:/);
    expect(button.hasAttribute('aria-busy')).toBe(false);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it('saves and reports nothing once the viewer has left the page', async () => {
    const el = await mountViewer(['image-export']);
    const onError = vi.fn();
    el.addEventListener('protvista-error', onError);
    const exportImage = vi.spyOn(el, 'exportImage');
    el.querySelector<HTMLElement>(BUTTON).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    el.remove();
    await exportImage.mock.results[0].value.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(downloads).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
  });

  for (const quiet of [false, true]) {
    it(`reports a failure and keeps the viewer${quiet ? ', with notices off' : ''}`, async () => {
      const unhandled = vi.fn();
      window.addEventListener('unhandledrejection', unhandled);
      const el = await mountViewer([
        'image-export',
        ...(quiet ? ['quiet-notices'] : []),
      ]);
      const errors: { phase: string; severity: string; message: string }[] = [];
      el.addEventListener('protvista-error', (e) =>
        errors.push((e as CustomEvent).detail)
      );
      const button = el.querySelector<HTMLButtonElement>(BUTTON);
      const notice = () => el.querySelector(`.${CSS_PREFIX}-note--notice`);
      vi.spyOn(el, 'exportImage').mockRejectedValueOnce(new Error('no luck'));

      button.click();
      await vi.waitFor(() => expect(errors).toHaveLength(1));
      await el.updateComplete;
      expect(errors[0]).toMatchObject({
        phase: 'image-export',
        severity: 'warning',
        message: 'Could not export the image: no luck',
      });
      expect(downloads).toEqual([]);
      expect(canvasTracks(el)).toHaveLength(3);
      expect(button.hasAttribute('aria-busy')).toBe(false);
      expect(notice() !== null).toBe(!quiet);
      // Past the delay a note's own announcement waits, which would replace it.
      await new Promise((r) => setTimeout(r, 400));
      expect(status(el)).toBe(
        "The image couldn't be made. If the view is very long, close some groups and try again."
      );

      // The next attempt works, and clears the note.
      button.click();
      await vi.waitFor(() => expect(downloads).toHaveLength(1), {
        timeout: 10000,
      });
      await el.updateComplete;
      expect(notice()).toBeNull();
      expect(errors).toHaveLength(1);
      expect(unhandled).not.toHaveBeenCalled();
      window.removeEventListener('unhandledrejection', unhandled);
    });
  }
});
