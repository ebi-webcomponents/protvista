/**
 * Draw a mounted viewer into a PNG, for `exportImage()` and the
 * "Download image" button.
 *
 * SnapDOM does the capture: it clones the DOM with its computed styles into an
 * SVG image and draws that on a canvas. It is imported on first use, so a page
 * that never exports never downloads it. What this module adds is what the
 * library leaves to its caller:
 *
 *   - canvas tracks are copied at the size they are drawn on screen, so they
 *     are redrawn at the export scale first, and put back afterwards;
 *   - the viewer may still be drawing, or change while it is redrawn, so the
 *     copy waits until it is still;
 *   - the viewer's controls, and the 3D structure, are left out;
 *   - an image that is blank, or smaller than asked for, is not an error to the
 *     library, so the result is checked.
 */

import type { CaptureResult } from '@zumer/snapdom';
import { CSS_PREFIX } from '../styles/css-prefix.js';

/** Options for `exportImage()`. */
export interface ExportImageOptions {
  /**
   * Image pixels per CSS pixel: the image is the viewer's width times this.
   * 3 when omitted.
   */
  scale?: number;
}

/** 3 × the 96 CSS pixels in an inch is 288 dpi, close to print's 300. */
export const DEFAULT_EXPORT_SCALE = 3;

const STRUCTURE = 'protvista-uniprot-structure';

/**
 * What a figure should not show: the controls (the toolbar rows hold Customize,
 * Download image, zoom and pan), anything floating over the tracks, and the 3D
 * structure (WebGL, and not part of the track view). Each is replaced by a
 * spacer, so the cells these sit in keep their size and are
 * simply blank.
 */
const OMITTED = [
  `.${CSS_PREFIX}-toolbar-row`,
  `.${CSS_PREFIX}-live-region`,
  `.${CSS_PREFIX}-note`,
  `.${CSS_PREFIX}-note-popover`,
  `.${CSS_PREFIX}-error-controls`,
  '.protvista-tooltip',
  // The heatmap's own two, which it draws inside the track.
  '.heatmap-tooltip-box',
  '.heatmap-pinned-tooltip-box',
  STRUCTURE,
];
const OMITTED_SELECTOR = OMITTED.join(',');

/** How long to wait for the viewer to finish drawing before giving up. */
const SETTLE_TIMEOUT_MS = 10_000;

/** A Nightingale element that fits its width to the page (`withResizable`). */
interface ResizableTrack extends HTMLElement {
  width: number;
  'min-width'?: number;
}

const isResizable = (el: Element): el is ResizableTrack =>
  typeof (el as Partial<CanvasTrack>).onDimensionsChange === 'function' &&
  !el.hasAttribute('width');

/** A Nightingale element drawn on a canvas (its `withCanvas` mixin). */
interface CanvasTrack extends HTMLElement {
  canvasScale: number;
  width: number;
  onDimensionsChange(): void;
  onCanvasScaleChange(): void;
}

const isCanvasTrack = (el: Element): el is CanvasTrack =>
  typeof (el as Partial<CanvasTrack>).canvasScale === 'number' &&
  typeof (el as Partial<CanvasTrack>).onCanvasScaleChange === 'function';

/** The last capture asked of each viewer, settled or not. */
const queues = new WeakMap<HTMLElement, Promise<unknown>>();

/**
 * The viewer as a PNG. Rejects when there is nothing to draw, when `scale` is
 * not a positive number, and when the browser can't make an image this large.
 *
 * `isRendered` is asked, until it says yes, whether the viewer's own rendering
 * is done.
 *
 * Captures of one viewer run one at a time: each raises the tracks' scale and
 * puts it back, and two at once would take each other's raised value for the
 * original.
 */
export function captureViewer(
  viewer: HTMLElement,
  opts: ExportImageOptions = {},
  isRendered: () => boolean = () => true
): Promise<Blob> {
  const previous = queues.get(viewer) ?? Promise.resolve();
  const run = previous.then(() => capture(viewer, opts, isRendered));
  // A failed capture must not fail the one queued behind it.
  queues.set(
    viewer,
    run.catch(() => undefined)
  );
  return run;
}

async function capture(
  viewer: HTMLElement,
  { scale = DEFAULT_EXPORT_SCALE }: ExportImageOptions,
  isRendered: () => boolean
): Promise<Blob> {
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) {
    throw new RangeError(
      `exportImage: scale must be a number above 0, not ${String(scale)}.`
    );
  }
  const { snapdom } = await import('@zumer/snapdom');

  const raised: RaisedTrack[] = [];
  try {
    const { copy, size } = await copyWhenStill(
      viewer,
      scale,
      raised,
      isRendered,
      () =>
        snapdom(viewer, {
          scale,
          dpr: 1,
          exclude: OMITTED,
          excludeMode: 'hide',
          backgroundColor: backgroundOf(viewer),
          // Never an earlier copy of a viewer that looks the same to it.
          invalidate: true,
        }).catch(cannotDraw)
    );
    const { contentX: x, contentY: y } = copy.meta;
    const canvas = await copy
      .toCanvas({ scale, dpr: 1, crop: { x, y, ...size } })
      .catch(cannotDraw);
    // Past limits of its own, the library makes a smaller image instead.
    if (canvas.width < Math.floor(size.width * scale)) {
      throw tooLarge(size, scale);
    }
    if (isBlank(canvas)) cannotDraw('The image was blank.');
    return await toPng(canvas);
  } finally {
    restoreCanvasScale(raised);
  }
}

/**
 * The library's own errors ("Invalid image request.") don't say what to do, so
 * name the usual cause and keep theirs for the console.
 */
function cannotDraw(cause: unknown): never {
  throw Object.assign(
    new Error(
      "The browser could not draw the image. If the page has a Content-Security-Policy, it must allow 'img-src data:'."
    ),
    { cause }
  );
}

/** A copy of the viewer, and the box of it to draw. */
interface ViewerCopy {
  copy: CaptureResult;
  size: { width: number; height: number };
}

/**
 * Wait until the viewer is drawn, with its canvas tracks at `scale`, and
 * nothing in it has changed for a moment; then copy it.
 *
 * The library reads the DOM in one go, but not at once: it may load fonts and
 * images first, and reads some canvases after. So a copy counts only if
 * nothing changed while it was made; otherwise wait, and copy again.
 *
 * Everything is checked again on each turn, because the viewer stays live: a
 * group opened meanwhile changes its height and brings tracks of its own.
 * Nightingale draws on the next frame or from a timer, after the change that
 * asked for it, so a turn with no change in the DOM is what says that no
 * drawing is pending.
 */
async function copyWhenStill(
  viewer: HTMLElement,
  scale: number,
  raised: RaisedTrack[],
  isRendered: () => boolean,
  copyViewer: () => Promise<CaptureResult>
): Promise<ViewerCopy> {
  let still = false;
  const note = (records: MutationRecord[]) => {
    if (records.some(isChange)) still = false;
  };
  const observer = new MutationObserver(note);
  observer.observe(viewer, {
    subtree: true,
    childList: true,
    attributeOldValue: true,
  });
  const deadline = performance.now() + SETTLE_TIMEOUT_MS;
  let checked = '';
  try {
    for (;;) {
      if (!viewer.isConnected) {
        throw new Error(
          'The viewer was removed from the page before its image was made.'
        );
      }
      if (isRendered()) {
        if (!viewer.querySelector('nightingale-manager')) {
          throw new Error(
            'There is nothing to export yet: no tracks are shown.'
          );
        }
        const elements = [...viewer.querySelectorAll('*')];
        if (elements.filter(isResizable).every(isLaidOut)) {
          const size = captureSize(viewer);
          // Before any track is redrawn, so a size that can't work costs
          // nothing; and once for each size, because it is slow.
          if (checked !== `${size.width} ${size.height}`) {
            checkSize(size, scale);
            checked = `${size.width} ${size.height}`;
          }
          const tracks = elements.filter(isCanvasTrack);
          raiseCanvasScale(tracks, scale, raised);
          if (still && tracks.every(isDrawn)) {
            const copy = await copyViewer();
            note(observer.takeRecords());
            const now = captureSize(viewer);
            if (
              still &&
              viewer.isConnected &&
              now.width === size.width &&
              now.height === size.height
            ) {
              return { copy, size };
            }
          }
        }
      }
      if (performance.now() > deadline) {
        throw new Error('The viewer did not finish drawing in time.');
      }
      still = true;
      await turn();
    }
  } finally {
    observer.disconnect();
  }
}

/**
 * Long enough for a track to redraw: a frame, which is when it redraws after a
 * change of highlight or zoom, then a moment for drawing from a timer. Goes on
 * without the frame if none comes, as in a background tab.
 */
async function turn(): Promise<void> {
  await Promise.race([
    new Promise((resolve) => requestAnimationFrame(resolve)),
    new Promise((resolve) => setTimeout(resolve, 100)),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 10));
}

/**
 * Whether a DOM record is of a change to what the image shows. A variants track
 * writes its axes again on every frame, with the same values, and a tooltip
 * follows the pointer: neither may hold the copy up.
 */
function isChange(record: MutationRecord): boolean {
  const target = record.target as Element;
  const changed =
    record.type === 'attributes'
      ? target.getAttribute(record.attributeName!) !== record.oldValue
      : [...record.addedNodes, ...record.removedNodes].some(
          (node) => node instanceof Element
        );
  return changed && !target.closest(OMITTED_SELECTOR);
}

/**
 * Whether a track has taken the width the page gives it, which it does a frame
 * after it is added or resized. Off screen it has none, and takes its minimum.
 */
function isLaidOut(track: ResizableTrack): boolean {
  const width = Math.max(track.clientWidth, track['min-width'] ?? 0);
  // `clientWidth` is rounded.
  return Math.abs(track.width - width) <= 1;
}

/**
 * Whether a track has drawn at its present scale. It resizes its canvas in the
 * task that draws on it, so a canvas of the right size has been drawn.
 */
function isDrawn(track: CanvasTrack): boolean {
  const width = Math.floor(track.width * track.canvasScale);
  // A variants track has two.
  return [...track.querySelectorAll('canvas')].every(
    (canvas) => canvas.width === width
  );
}

/**
 * The box to capture: the viewer, down to the top of the 3D structure. The
 * structure comes last and is left out, so going further would only add blank
 * space. In whole CSS pixels, which is how the library crops. The library
 * copies the viewer's `offsetWidth` × `offsetHeight`, the box as the browser
 * snaps it to whole pixels, which is often not the box rounded up. A crop
 * larger than the copy comes out short, and a width short of the crop reads as
 * too large for the browser.
 */
function captureSize(viewer: HTMLElement): { width: number; height: number } {
  const structure = viewer.querySelector(STRUCTURE)?.getBoundingClientRect();
  const height =
    structure && structure.height > 0
      ? Math.min(
          viewer.offsetHeight,
          Math.round(structure.top - viewer.getBoundingClientRect().top)
        )
      : viewer.offsetHeight;
  return { width: viewer.offsetWidth, height };
}

/** Throw when an image of `size` at `scale` can't be made. */
function checkSize(
  size: { width: number; height: number },
  scale: number
): void {
  const width = Math.floor(size.width * scale);
  const height = Math.floor(size.height * scale);
  if (width < 1 || height < 1) {
    throw new Error('There is nothing to export: the viewer has no size.');
  }
  if (!canvasFits(width, height)) {
    throw tooLarge(size, scale);
  }
}

function tooLarge(
  size: { width: number; height: number },
  scale: number
): Error {
  const width = Math.floor(size.width * scale);
  const height = Math.floor(size.height * scale);
  return new Error(
    `An image of ${width} × ${height} pixels is too large for this browser. Use a smaller scale, or close some groups.`
  );
}

/**
 * Whether this browser can draw on a canvas of this size. The limits differ
 * between browsers and devices, and past them a canvas is silently blank, so
 * try it: paint the far corner and read it back.
 */
export function canvasFits(width: number, height: number): boolean {
  const canvas = document.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.fillRect(width - 1, height - 1, 1, 1);
    return ctx.getImageData(width - 1, height - 1, 1, 1).data[3] !== 0;
  } catch {
    return false;
  } finally {
    // Frees the memory now, ahead of the capture's own canvas.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Whether every pixel is the same colour. No viewer is: it has labels and a
 * ruler. Read in strips, so an ordinary image stops at the first one.
 */
export function isBlank(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.width || !canvas.height) return true;
  const STRIP = 64;
  let first: number | undefined;
  for (let y = 0; y < canvas.height; y += STRIP) {
    const rows = Math.min(STRIP, canvas.height - y);
    const { data } = ctx.getImageData(0, y, canvas.width, rows);
    const pixels = new Uint32Array(data.buffer);
    first ??= pixels[0];
    if (pixels.some((pixel) => pixel !== first)) return false;
  }
  return true;
}

function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else
        reject(new Error('The browser could not encode the image as a PNG.'));
    }, 'image/png');
  });
}

/**
 * The colour behind the viewer, which usually has none of its own: the
 * nearest opaque background up the page, so text stays readable on a dark
 * page. White when there is none.
 */
function backgroundOf(viewer: HTMLElement): string {
  for (let el: Element | null = viewer; el; el = el.parentElement) {
    const color = getComputedStyle(el).backgroundColor;
    // `rgba(…)` and `… / alpha` are how a computed colour says translucent.
    if (color && color !== 'transparent' && !/^rgba\(|\//.test(color)) {
      return color;
    }
  }
  return '#ffffff';
}

/** A track drawn at the export scale, and the scale to put back. */
interface RaisedTrack {
  track: CanvasTrack;
  was: number;
}

/**
 * Redraw the canvas tracks at `scale`, recording each in `raised` as it goes.
 * A track already as sharp, on a high-density screen or raised before, is left
 * alone.
 *
 * The value is held by an accessor on the element, because setting it does
 * not last: Nightingale puts `canvasScale` back to `devicePixelRatio` on every
 * resize, and `nightingale-variation-canvas` on every frame. Its writes are
 * kept for the restore instead, so a real change of `devicePixelRatio` during
 * the capture isn't lost.
 */
function raiseCanvasScale(
  tracks: CanvasTrack[],
  scale: number,
  raised: RaisedTrack[]
): void {
  for (const track of tracks) {
    if (track.canvasScale >= scale) continue;
    const entry = { track, was: track.canvasScale };
    raised.push(entry);
    Object.defineProperty(track, 'canvasScale', {
      configurable: true,
      enumerable: true,
      get: () => scale,
      set: (value: number) => {
        entry.was = value;
      },
    });
    track.onCanvasScaleChange();
  }
}

function restoreCanvasScale(raised: RaisedTrack[]): void {
  for (const { track, was } of raised) {
    delete (track as Partial<CanvasTrack>).canvasScale;
    track.canvasScale = was;
    track.onCanvasScaleChange();
  }
}
