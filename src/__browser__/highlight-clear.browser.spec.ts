/**
 * Clearing a click highlight (#391), with the real tracks and manager.
 * Network-free: `sequence:` configs, the `styled.csv` fixture and inline data.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { userEvent } from 'vitest/browser';

// `vi.unmock` cannot lift a setup file's mock in browser mode, so each mock
// is replaced by the real module (as in `variants-colour.browser.spec.ts`).
vi.mock('@nightingale-elements/nightingale-manager', (real) => real());
vi.mock('@nightingale-elements/nightingale-navigation', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-colored-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-track-canvas', (real) => real());
vi.mock('@nightingale-elements/nightingale-linegraph-track', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence-heatmap', (real) => real());
vi.mock('@nightingale-elements/nightingale-variation-canvas', async (real) => ({
  ...(await real<object>()),
  AminoAcid: { Empty: '-' },
  ClinicalSignificance: {},
}));

import '../protvista-uniprot.js';
import { CSS_PREFIX } from '../styles/css-prefix.js';
import type { ProtvistaChangeEvent } from '../events.js';
import { fixtureText } from './playground-page.js';
import { track, unmountAll } from './mount.js';

type Viewer = HTMLElement & {
  viewerConfig?: unknown;
  noPersistLayout?: boolean;
  updateComplete: Promise<unknown>;
  clearHighlight(): void;
  setTrackData(groupId: string, trackId: string, data: unknown): void;
};
type Track = HTMLElement & {
  data: Array<{ start: number; end: number }>;
  getXFromSeqPosition(p: number): number;
  'margin-right': number;
  layoutObj: { getFeatureYPos(f: unknown): number; getFeatureHeight(): number };
};

const E1 = '18:189';
const E2 = '374:565';
/** No feature of `styled.csv` covers 190-289, on any row. */
const EMPTY = 250;

const CONFIG = {
  sequence: 'M'.repeat(600),
  rows: [{ id: 'hits', label: 'Hits', kind: 'features', data: './styled.csv' }],
};

const frame = () => new Promise((r) => requestAnimationFrame(r));
const el = (viewer: Viewer, selector: string) =>
  viewer.querySelector<HTMLElement>(selector)!;
/** What every registered element carries: one value, or `null` for none. */
const highlight = (viewer: Viewer) => {
  const values = new Set(
    [
      ...viewer.querySelectorAll(
        'nightingale-navigation, nightingale-sequence, [id*="-track-"]'
      ),
    ].map((e) => e.getAttribute('highlight'))
  );
  expect(values.size, 'every track agrees').toBe(1);
  return [...values][0];
};

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mountViewer(
  config: unknown = CONFIG,
  ready = 1
): Promise<Viewer> {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/styled.csv')
        ? new Response(fixtureText('styled.csv'))
        : new Response('Not Found', { status: 404 })
    )
  );
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const viewer = document.createElement(
    'protvista-uniprot'
  ) as unknown as Viewer;
  viewer.noPersistLayout = true;
  viewer.viewerConfig = config;
  track(viewer);
  await vi.waitFor(
    () => {
      const tracks = viewer.querySelectorAll('[id*="-track-"] svg');
      if (tracks.length < ready) throw new Error('not drawn yet');
    },
    { timeout: 10000 }
  );
  await viewer.updateComplete;
  await frame();
  return viewer;
}

const featureTrack = (viewer: Viewer) =>
  viewer.querySelector<Track>('nightingale-track-canvas')!;

/** Where sequence position `pos` is in the track, on the row of `feature`. */
const pointAt = (t: Track, pos: number, feature: unknown) => ({
  x: t.getXFromSeqPosition(pos),
  y: t.layoutObj.getFeatureYPos(feature) + t.layoutObj.getFeatureHeight() / 2,
});

/** Click with a real pointer at `pos`, on the E1 domain's row. */
async function clickAt(viewer: Viewer, pos: number): Promise<void> {
  const t = await vi.waitFor(() => {
    const t = featureTrack(viewer);
    if (!t.data?.length || !t.layoutObj) throw new Error('no data yet');
    // Until it has been measured, a track is drawn at a default width, and a
    // position worked out from that scale would miss the feature.
    const right = t.clientWidth - t['margin-right'];
    if (Math.abs(t.getXFromSeqPosition(601) - right) > 1) {
      throw new Error('not at its real width yet');
    }
    return t;
  });
  const e1 = t.data.find((f) => f.start === 18)!;
  await userEvent.click(t.querySelector('svg')!, {
    position: pointAt(t, pos, e1),
  });
  await frame();
}

async function mountWithE1(config?: unknown): Promise<Viewer> {
  const viewer = await mountViewer(config);
  await clickAt(viewer, 100);
  expect(highlight(viewer)).toBe(E1);
  return viewer;
}

/** Highlight a range as the 3D structure does: a `change` with no `eventType`. */
function highlightFromElsewhere(viewer: Viewer, range: string): void {
  el(viewer, 'nightingale-manager').dispatchEvent(
    new CustomEvent('change', { detail: { highlight: range }, bubbles: true })
  );
}

/** The `change` details a listener on `target` sees, zoom and hover aside. */
function recordChanges(target: EventTarget) {
  const seen: ProtvistaChangeEvent['detail'][] = [];
  target.addEventListener('change', (e) => {
    const { detail } = e as ProtvistaChangeEvent;
    if (detail?.eventType === 'click' || detail?.eventType === 'reset') {
      seen.push(detail);
    }
  });
  return seen;
}

describe('a click', () => {
  it('on empty track space clears the highlight everywhere', async () => {
    const viewer = await mountWithE1();
    const rects = () => viewer.querySelectorAll('g.highlighted rect').length;
    expect(rects()).toBeGreaterThan(1);
    const changes = recordChanges(viewer);
    await clickAt(viewer, EMPTY);
    expect(highlight(viewer)).toBeNull();
    await vi.waitFor(() => expect(rects()).toBe(0));
    expect(changes).toEqual([{ eventType: 'reset', highlight: null }]);
    // Nothing left to clear, so nothing to tell anyone.
    await clickAt(viewer, EMPTY);
    expect(changes).toHaveLength(1);
  });

  it('on another feature replaces it', async () => {
    const viewer = await mountWithE1();
    const changes = recordChanges(viewer);
    await clickAt(viewer, 400);
    expect(highlight(viewer)).toBe(E2);
    expect(changes.map((d) => d.eventType)).toEqual(['click']);
    await clickAt(viewer, EMPTY);
    expect(highlight(viewer)).toBeNull();
  });

  it('on empty space still clears after a reset sent outside a click', async () => {
    const viewer = await mountWithE1();
    viewer.clearHighlight();
    highlightFromElsewhere(viewer, '30:40');
    await clickAt(viewer, EMPTY);
    expect(highlight(viewer)).toBeNull();
    highlightFromElsewhere(viewer, '30:40');
    await userEvent.keyboard('{Escape}');
    highlightFromElsewhere(viewer, '30:40');
    await clickAt(viewer, EMPTY);
    expect(highlight(viewer)).toBeNull();
  });

  it('on a label, the navigation, Customize or the tooltip keeps it', async () => {
    const viewer = await mountWithE1();
    for (const selector of [
      '[role="tooltip"]',
      `.${CSS_PREFIX}-track-label`,
      'nightingale-navigation',
      `.${CSS_PREFIX}-customize-toggle`,
    ]) {
      await userEvent.click(el(viewer, selector));
      await frame();
      expect(highlight(viewer), selector).toBe(E1);
    }
  });
});

describe('dragging with the mouse', () => {
  it('to pan keeps the highlight', async () => {
    const viewer = await mountWithE1();
    el(viewer, 'nightingale-manager').dispatchEvent(
      new CustomEvent('change', {
        detail: { 'display-start': 100, 'display-end': 400 },
        bubbles: true,
      })
    );
    await frame();
    await frame();
    const t = featureTrack(viewer);
    const e1 = t.data.find((f) => f.start === 18)!;
    const svg = t.querySelector('svg')!;
    // The browser does end the drag in a click on the track. d3-zoom, which
    // starts listening once the drag does, stops it here on the window.
    const ended = vi.fn((e: Event) => svg.contains(e.target as Node));
    window.addEventListener('click', ended, { capture: true, once: true });
    await userEvent.dragAndDrop(svg, svg, {
      sourcePosition: pointAt(t, 280, e1),
      targetPosition: pointAt(t, 220, e1),
    });
    await frame();
    expect(ended).toHaveReturnedWith(true);
    // It did pan, and it ended over empty space.
    expect(Number(t.getAttribute('display-start'))).toBeGreaterThan(130);
    expect(highlight(viewer)).toBe(E1);
  });

  it('a navigation handle to zoom keeps the highlight', async () => {
    const viewer = await mountWithE1();
    const nav = el(viewer, 'nightingale-navigation');
    const { width, height } = nav.getBoundingClientRect();
    await userEvent.dragAndDrop(
      nav.querySelector('.handle--e')!,
      nav.querySelector('svg')!,
      { targetPosition: { x: width / 2, y: height / 4 } }
    );
    await frame();
    expect(Number(nav.getAttribute('display-end'))).toBeLessThan(400);
    expect(highlight(viewer)).toBe(E1);
  });
});

describe('Escape', () => {
  it('clears the highlight and closes the tooltip in one press', async () => {
    const viewer = await mountWithE1();
    const tooltip = el(viewer, '[role="tooltip"]');
    expect(tooltip.hidden).toBe(false);
    const changes = recordChanges(document);
    await userEvent.keyboard('{Escape}');
    expect(tooltip.hidden).toBe(true);
    expect(highlight(viewer)).toBeNull();
    expect(changes).toEqual([{ eventType: 'reset', highlight: null }]);
    await userEvent.keyboard('{Escape}');
    expect(changes, 'nothing highlighted, nothing sent').toHaveLength(1);
  });

  it('clears every viewer on the page', async () => {
    const a = await mountWithE1();
    const b = await mountWithE1();
    expect(highlight(a)).toBe(E1);
    await userEvent.keyboard('{Escape}');
    expect([highlight(a), highlight(b)]).toEqual([null, null]);
  });

  it('closes an open note first', async () => {
    // A URL with an undefined variable is never fetched: an ⓘ in the top bar.
    const viewer = await mountWithE1({
      ...CONFIG,
      rows: [
        ...CONFIG.rows,
        { id: 'x', kind: 'features', data: 'https://example.org/{nope}/x.csv' },
      ],
    });
    const note = await vi.waitFor(() => {
      const button = el(viewer, `.${CSS_PREFIX}-note`);
      if (!button) throw new Error('no note yet');
      return button;
    });
    const open = async () => {
      note.focus();
      await userEvent.keyboard('{Enter}');
      await viewer.updateComplete;
      expect(note.getAttribute('aria-expanded')).toBe('true');
    };
    await open();
    await userEvent.keyboard('{Escape}');
    await viewer.updateComplete;
    expect(note.getAttribute('aria-expanded')).toBe('false');
    expect(highlight(viewer)).toBe(E1);

    // The same with focus on nothing, as Safari leaves it after a click on a
    // button. Focus comes back to the note's button.
    await open();
    note.blur();
    expect(document.activeElement).toBe(document.body);
    await userEvent.keyboard('{Escape}');
    await viewer.updateComplete;
    expect(note.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(note);
    expect(highlight(viewer)).toBe(E1);

    await userEvent.keyboard('{Escape}');
    expect(highlight(viewer)).toBeNull();
  });

  it('is left alone when something else handled it', async () => {
    const viewer = await mountWithE1();
    const e = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    document.body.addEventListener('keydown', (k) => k.preventDefault(), {
      once: true,
    });
    document.body.dispatchEvent(e);
    expect(highlight(viewer)).toBe(E1);
  });

  it('does nothing to a viewer taken off the page', async () => {
    const viewer = await mountWithE1();
    const changes = recordChanges(viewer);
    viewer.remove();
    await userEvent.keyboard('{Escape}');
    expect(changes).toEqual([]);
  });
});

it('clearHighlight() closes the click tooltip too', async () => {
  const viewer = await mountWithE1();
  const tooltip = el(viewer, '[role="tooltip"]');
  expect(tooltip.hidden).toBe(false);
  viewer.clearHighlight();
  expect(highlight(viewer)).toBeNull();
  expect(tooltip.hidden).toBe(true);
});

it('clearHighlight() before anything has loaded does nothing', () => {
  const viewer = document.createElement(
    'protvista-uniprot'
  ) as unknown as Viewer;
  expect(() => viewer.clearHighlight()).not.toThrow();
});

describe('each kind of track', () => {
  const N = 200;
  const inline = (inlineData: unknown) => ({ from: 'inline', inlineData });
  const domain = inline([{ type: 'DOMAIN', start: 20, end: 60 }]);
  const KINDS = {
    sequence: 'MKTAYIAKQR'.repeat(N / 10),
    rows: [
      { id: 'group', tracks: [{ id: 'a', kind: 'features', data: domain }] },
      {
        id: 'variants',
        kind: 'variants',
        data: {
          from: 'inline',
          format: 'csv',
          inlineData: 'position,wildType,variant\n50,M,A',
        },
      },
      {
        id: 'line',
        kind: 'linegraph',
        data: inline([
          { position: 4, value: 2 },
          { position: 190, value: 7 },
        ]),
      },
      // By component: the kinds these two draw need a UniProt accession.
      {
        id: 'colour',
        component: 'nightingale-colored-sequence',
        data: { from: 'custom' },
      },
      {
        id: 'heat',
        component: 'nightingale-sequence-heatmap',
        data: { from: 'custom' },
      },
    ],
  };

  async function mountKinds(): Promise<Viewer> {
    const viewer = await mountViewer(KINDS, 3);
    const cells = Array.from({ length: N }, (_, i) =>
      ['A', 'C'].map((yValue) => ({ xValue: i + 1, yValue, score: i / N }))
    ).flat();
    viewer.setTrackData('colour', 'colour', { sequence: 'HMLD'.repeat(N / 4) });
    viewer.setTrackData('heat', 'heat', cells);
    await vi.waitFor(() => {
      if (!viewer.querySelector('.heatmap-svg')) throw new Error('no heatmap');
    });
    highlightFromElsewhere(viewer, '30:40');
    return viewer;
  }

  /** Click four fifths of the way along, where no feature or variant is. */
  async function clickFarRight(viewer: Viewer, selector: string) {
    const target = el(viewer, selector);
    target.scrollIntoView({ block: 'center' });
    const { width, height } = target.getBoundingClientRect();
    await userEvent.click(target, {
      position: { x: width * 0.8, y: height / 2 },
    });
    await frame();
  }

  it.each([
    ['a collapsed group', `#${CSS_PREFIX}-track-group`],
    ['a variants track', 'nightingale-variation-canvas'],
    ['the sequence', 'nightingale-sequence'],
    ['a coloured sequence, zoomed out', 'nightingale-colored-sequence'],
  ])('empty space in %s clears', async (_name, selector) => {
    const viewer = await mountKinds();
    await clickFarRight(viewer, selector);
    expect(highlight(viewer)).toBeNull();
  });

  // Neither has empty space: a click anywhere selects that position.
  it.each([
    ['a line graph', 'nightingale-linegraph-track'],
    ['a heatmap', 'nightingale-sequence-heatmap'],
  ])('a click in %s highlights the position', async (_name, selector) => {
    const viewer = await mountKinds();
    await clickFarRight(viewer, selector);
    expect(highlight(viewer)).toMatch(/^1[56]\d:1[56]\d$/);
  });

  it("a click on the heatmap's pinned tooltip keeps the highlight", async () => {
    const viewer = await mountKinds();
    await clickFarRight(viewer, 'nightingale-sequence-heatmap');
    const before = highlight(viewer);
    expect(before).not.toBeNull();
    await userEvent.click(el(viewer, '.heatmap-pinned-tooltip-content'));
    expect(highlight(viewer)).toBe(before);
  });

  it.each<[string, (viewer: Viewer) => unknown]>([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['clearHighlight()', (viewer) => viewer.clearHighlight()],
    [
      'a click on empty space in another track',
      (viewer) => clickFarRight(viewer, 'nightingale-variation-canvas'),
    ],
  ])("%s closes the heatmap's pinned tooltip", async (_name, clear) => {
    const viewer = await mountKinds();
    const pinned = () =>
      viewer.querySelectorAll('[class^="heatmap-pinned-tooltip"]').length;
    await clickFarRight(viewer, 'nightingale-sequence-heatmap');
    expect(pinned()).toBeGreaterThan(0);
    const changes = vi.fn();
    viewer.addEventListener('change', (e) =>
      changes((e as ProtvistaChangeEvent).detail)
    );
    await clear(viewer);
    expect(pinned()).toBe(0);
    expect(highlight(viewer)).toBeNull();
    const cleared = changes.mock.calls.filter(
      ([d]) => 'highlight' in d || d.type === 'highlight'
    );
    expect(cleared, 'one event').toEqual([
      [{ eventType: 'reset', highlight: null }],
    ]);
    // It opens again on the next click.
    await clickFarRight(viewer, 'nightingale-sequence-heatmap');
    expect(pinned()).toBeGreaterThan(0);
  });
});
