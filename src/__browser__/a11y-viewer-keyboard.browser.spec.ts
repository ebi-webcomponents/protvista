/**
 * Automated browser check (Chromium) of the viewer for the WCAG audit
 * (`docs/accessibility-audit.md`, issue #382): keyboard order and traps,
 * focus visibility and obscuring, what focus and pointer presses do,
 * single-character keys, target sizes, and the reading order of the
 * accessibility tree Chromium builds.
 *
 * Unlike most browser specs, the Nightingale components the viewer draws
 * with are real here (manager, navigation, sequence, feature and variant
 * tracks, the variant filter), so their own tab stops are in the walk. The
 * 3D structure viewer (Mol*, WebGL) stays stubbed: its keyboard behaviour is
 * assessed from its code in the audit, not here.
 *
 * Where the viewer fails a criterion today, the test pins the current
 * behaviour and names the audit's issue letter, so CI stays green and a fix
 * shows up as a test to update.
 *
 * Network-free: a `sequence:` config with inline CSV, a variants file the
 * `fetch` stub answers, one URL that answers 500 (a ⚠ badge and Retry) and
 * one with an undefined variable, which is never fetched (an ⓘ note).
 */
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';

// `vi.unmock` cannot lift a setup file's mock in browser mode, so each mock
// is replaced by the real module (as in `variants-colour.browser.spec.ts`).
vi.mock('@nightingale-elements/nightingale-manager', (real) => real());
vi.mock('@nightingale-elements/nightingale-navigation', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-track-canvas', (real) => real());
vi.mock('@nightingale-elements/nightingale-filter', (real) => real());
vi.mock('@nightingale-elements/nightingale-linegraph-track', (real) => real());
vi.mock(
  '@nightingale-elements/nightingale-variation-canvas',
  async (real) => ({
    ...(await real<object>()),
    AminoAcid: { Empty: '-' },
    ClinicalSignificance: {},
  })
);

import '../protvista-uniprot.js';
import { CSS_PREFIX } from '../styles/css-prefix.js';
import { track, unmountAll } from './mount.js';
import {
  PRINTABLE_KEYS,
  accessibilityTreeWith,
  deepActive,
  deepElements,
  deepContains,
  describeEl,
  focusIndicator,
  outline,
  partlyVisible,
  snapshotLooks,
  stateDiff,
  stateOf,
  tabWalk,
  targetSizes,
} from './a11y-checks.js';

const P = CSS_PREFIX;
const SEQUENCE = 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPILSRV';
const VARIANTS = [
  'position,wildType,variant,description,consequence',
  '10,M,A,first,missense',
  '20,M,V,second,missense',
].join('\n');
const inline = (rows: string) => ({
  from: 'inline',
  format: 'csv',
  inlineData: `type,start,end,description\n${rows}`,
});

/**
 * Two feature groups (one with a failing track, so its header carries a ⚠
 * badge and Retry), a standalone track that is skipped (an ⓘ note in the top
 * bar), and a variants track with the variant filter.
 */
const CONFIG = {
  sequence: SEQUENCE,
  rows: [
    {
      id: 'lab',
      label: 'Lab hits',
      tracks: [
        { id: 'a', label: 'Domains', kind: 'features', data: inline('DOMAIN,5,20,first domain') },
        { id: 'b', label: 'Regions', kind: 'features', data: inline('REGION,25,34,a region') },
      ],
    },
    {
      id: 'broken',
      label: 'Partly broken',
      tracks: [
        { id: 'x', kind: 'features', data: 'https://example.org/fail.json' },
        { id: 'y', kind: 'features', data: inline('DOMAIN,1,4,small') },
      ],
    },
    {
      id: 'partner',
      label: 'Partner data',
      kind: 'features',
      data: 'https://example.org/{dataset}/hits.csv',
    },
    {
      id: 'vars',
      label: 'Variants',
      kind: 'variants',
      data: './variants.csv',
      filterUI: 'nightingale-filter',
    },
  ],
};

type Viewer = HTMLElement & {
  viewerConfig?: unknown;
  openGroups: string[];
  updateComplete: Promise<unknown>;
};

let viewer: Viewer;
let before: HTMLButtonElement;
let after: HTMLButtonElement;
let failedFetches = 0;

const q = <T extends Element = HTMLElement>(sel: string) =>
  viewer.querySelector<T>(sel)!;
const settle = async () => {
  await viewer.updateComplete;
  await new Promise((r) => requestAnimationFrame(() => r(undefined)));
};

beforeEach(async () => {
  await page.viewport(1280, 720);
  failedFetches = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/variants.csv')) return new Response(VARIANTS);
      if (url.includes('/fail.json')) {
        failedFetches += 1;
        return new Response('Server error', { status: 500 });
      }
      return new Response('Not Found', { status: 404 });
    })
  );
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  before = track(Object.assign(document.createElement('button'), { textContent: 'Before the viewer' }));
  viewer = document.createElement('protvista-uniprot') as unknown as Viewer;
  viewer.viewerConfig = CONFIG;
  track(viewer);
  after = track(Object.assign(document.createElement('button'), { textContent: 'After the viewer' }));
  await vi.waitFor(
    () => {
      if (!viewer.querySelector('nightingale-filter input[type="checkbox"]')) {
        throw new Error('the variant filter has not rendered');
      }
      if (!viewer.querySelector(`.${P}-error-badge`)) throw new Error('no ⚠ badge yet');
      if (!viewer.querySelector(`.${P}-nav-track-label .${P}-note`)) throw new Error('no ⓘ yet');
      if (!viewer.querySelector('nightingale-navigation svg .tick')) {
        throw new Error('the ruler has not drawn');
      }
    },
    { timeout: 10000 }
  );
  await settle();
  // Nightingale keeps adding SVG elements (ruler ticks, sequence letters)
  // for a moment after its first paint. Wait until the count holds, so the
  // element count in `stateOf` compares like with like.
  let count = -1;
  await vi.waitFor(
    () => {
      const now = deepElements(viewer).length;
      if (now !== count) {
        count = now;
        throw new Error('still drawing');
      }
    },
    { timeout: 5000, interval: 250 }
  );
});

afterEach(async () => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await page.viewport(1280, 720);
});

/** The tab stops between the two sentinel buttons, described. */
const described = (stops: Element[]) =>
  stops
    .filter((s) => s !== before && s !== after)
    .map((s) => describeEl(s).replace(/#\S+?(?=[ [])/, ''));

/** The tab stops the viewer has today, in order (collapsed groups). */
const EXPECTED_STOPS = [
  /^button "Customize"$/,
  /^button "Notes about this view \(1\)"$/,
  // Those that can do nothing at the whole sequence are `aria-disabled`, and
  // still stops.
  /^button "Zoom out"$/,
  /^button "Zoom in"$/,
  /^button "Pan left"$/,
  /^button "Pan right"$/,
  /^button "Reset zoom"$/,
  /^div\[role=button\] "Lab hits"$/,
  /^div\[role=button\] "Partly broken/,
  /^button "Some tracks in this group failed to load"$/,
  /^button "Retry loading/,
  // nightingale-filter 5.11: each class is a focusable <label> and then its
  // checkbox, so every filter takes two Tab presses (#424).
  ...[
    'Likely pathogenic or pathogenic',
    'Predicted consequence',
    'Likely benign or benign',
    'Uncertain significance',
    'UniProt reviewed',
    'ClinVar',
    'Large scale studies',
  ].flatMap((name) => [
    new RegExp(`^label "${name}"$`),
    new RegExp(`^input "${name}"$`),
  ]),
];

/** Whether `b` comes after `a` in reading order on screen. */
function followsVisually(a: Element, b: Element): boolean {
  if (deepContains(a, b)) return true;
  const ra = a.getBoundingClientRect();
  const rb = b.getBoundingClientRect();
  if (rb.top >= ra.bottom - 4) return true; // a later line
  const sameLine = rb.top < ra.bottom && ra.top < rb.bottom;
  return sameLine && rb.left >= ra.left - 1;
}

describe('viewer: keyboard order and traps (2.1.2, 2.4.3)', () => {
  it('Tab reaches every control once, in reading order, and leaves the viewer', async () => {
    const walk = await tabWalk(before, after);
    const names = described(walk.stops);
    expect(names.length, names.join('\n')).toBe(EXPECTED_STOPS.length);
    names.forEach((name, i) => expect(name).toMatch(EXPECTED_STOPS[i]));
    expect(walk.lost).toEqual([]);
    expect(new Set(walk.stops).size).toBe(walk.stops.length);

    const inner = walk.stops.slice(0, -1);
    const outOfOrder = inner
      .slice(1)
      .filter((el, i) => !followsVisually(inner[i], el))
      .map((el) => describeEl(el));
    expect(outOfOrder).toEqual([]);
  });

  it('Shift+Tab walks the same stops backwards and leaves the viewer', async () => {
    const forward = described((await tabWalk(before, after)).stops);
    const back = await tabWalk(after, before, { back: true });
    expect(described(back.stops)).toEqual([...forward].reverse());
    expect(back.lost).toEqual([]);
  });

  // The top bar carries an ⓘ note here (the skipped partner row). Opening
  // the mode must not push it onto a line of its own, which would add a
  // row to the nav cell and move every track down — the manager's own top
  // does not change, so measure a row below the navigation instead.
  it('opening Customize keeps the top-bar notes on the line and the rows in place', async () => {
    const note = q(`.${P}-nav-track-label .${P}-note`);
    const row = q(`#${P}-group_lab`);
    const rowTop = row.getBoundingClientRect().top;
    const toggle = q<HTMLButtonElement>(`.${P}-customize-toggle`);
    toggle.click();
    await settle();
    // Beside the Customize line (which may itself wrap), not below it.
    const line = q(`.${P}-customize-line`).getBoundingClientRect();
    const box = note.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(line.right - 1);
    expect(box.top).toBeGreaterThanOrEqual(line.top - 1);
    expect(box.bottom).toBeLessThanOrEqual(line.bottom + 1);
    expect(q(`#${P}-group_lab`).getBoundingClientRect().top).toBe(rowTop);
    toggle.click();
    await settle();
  });

  // The default label column is 20vw, so below a ~1500px screen the
  // Customize line wraps. It must wrap the same way in both modes: the rows stay put at
  // every width, wrapped or not.
  it('opening Customize moves no row at narrow label columns either', async () => {
    const toggle = q<HTMLButtonElement>(`.${P}-customize-toggle`);
    for (const width of ['220px', '180px', '150px', '120px']) {
      viewer.style.setProperty('--protvista-label-width', width);
      await settle();
      const rowTop = q(`#${P}-group_lab`).getBoundingClientRect().top;
      toggle.click();
      await settle();
      expect(q(`#${P}-group_lab`).getBoundingClientRect().top, width).toBe(rowTop);
      toggle.click();
      await settle();
    }
    viewer.style.removeProperty('--protvista-label-width');
  });

  it('in Customize mode, Tab reaches every control and leaves the viewer', async () => {
    q(`.${P}-customize-toggle`).focus();
    await userEvent.keyboard('{Enter}');
    await settle();
    // The toggle carries its state in its label (no aria-pressed).
    expect(q(`.${P}-customize-toggle`).textContent!.trim()).toBe('Done');
    const looks = snapshotLooks([viewer]);
    const noRing: string[] = [];
    const hidden: string[] = [];
    const walk = await tabWalk(before, after, {
      max: 200,
      each: (el) => {
        if (el === after) return;
        if (!focusIndicator(el, looks)) noRing.push(describeEl(el));
        if (!partlyVisible(el)) hidden.push(describeEl(el));
      },
    });
    expect(walk.lost).toEqual([]);
    expect(hidden).toEqual([]);
    const stops = walk.stops.filter((s) => s !== after);
    // Every control Customize mode shows is reached: each enabled, drawn
    // element in the viewer that takes Tab focus. A disabled control (the
    // first row's "Move up", Reset before any change, the switch of a track
    // with no data) is rightly not a stop.
    const focusable = deepElements(viewer).filter((el) => {
      const h = el as HTMLElement & { disabled?: boolean };
      return h.tabIndex >= 0 && !h.disabled && !el.closest('[hidden]') && el.getClientRects().length > 0;
    });
    const missed = focusable.filter((el) => !stops.includes(el)).map(describeEl);
    expect(missed).toEqual([]);
    // Each kind of Customize control is among them.
    const kinds = {
      switch: '[role="switch"]',
      move: `.${P}-row-control--move`,
      collapse: `.${P}-row-collapse`,
      done: `.${P}-customize-action`,
    };
    for (const [kind, selector] of Object.entries(kinds)) {
      expect(
        stops.some((el) => el.matches(selector)),
        `${kind}: ${stops.map(describeEl).join('\n')}`
      ).toBe(true);
    }
    // Only the variant filter's labels (#424).
    expect(noRing.filter((n) => !n.startsWith('label "'))).toEqual([]);
  });

  it('Tab leaves an open ⓘ note, closing it, and Escape returns focus to its button', async () => {
    const note = q(`.${P}-nav-track-label .${P}-note`);
    note.focus();
    await userEvent.keyboard('{Enter}');
    await settle();
    const popover = viewer.querySelector<HTMLElement>(`#${note.id}-pop`)!;
    expect(popover.hidden).toBe(false);
    await userEvent.keyboard('{Escape}');
    await settle();
    expect(popover.hidden).toBe(true);
    expect(document.activeElement).toBe(note);

    await userEvent.keyboard('{Enter}');
    await settle();
    expect(popover.hidden).toBe(false);
    await userEvent.keyboard('{Tab}');
    await settle();
    expect(popover.hidden).toBe(true);
    expect(deepContains(viewer, document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(note);
  });

  it('the feature tooltip takes focus on a click; Tab moves on, Escape drops focus to the page (#416)', async () => {
    q(`.${P}-group-label[data-group-toggle="lab"]`).click();
    await settle();
    const canvas = await domainsTrack();
    await clickFeature(canvas, 12);
    const tooltip = await vi.waitFor(() => {
      const t = viewer.querySelector<HTMLElement>('[role="tooltip"]');
      if (!t || t.hidden) throw new Error('no tooltip');
      return t;
    });
    expect(document.activeElement).toBe(tooltip);
    expect(tooltip.textContent).toContain('first domain');
    await userEvent.keyboard('{Tab}');
    expect(tooltip.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).not.toBe(document.body);

    await clickFeature(canvas, 12);
    await vi.waitFor(() => expect(tooltip.hidden).toBe(false));
    await userEvent.keyboard('{Escape}');
    expect(tooltip.hidden).toBe(true);
    // Issue #416. Escape closes the tooltip but hands focus back to
    // nothing: it was opened by a click on a canvas, which takes no focus,
    // and `popover.ts` does not restore focus to the page body, so focus
    // falls there when the tooltip hides. The next Tab starts again at the
    // viewer's first control, not near the feature. When the tooltip returns
    // focus to the feature or its track, expect that here.
    expect(document.activeElement).toBe(document.body);
    await userEvent.keyboard('{Tab}');
    expect(describeEl(deepActive())).toBe('button "Customize"');
  });
});

/**
 * A locator for `el`. Vitest cannot build a selector for some of the
 * viewer's elements (the group header among them), so tag the element.
 */
let testIds = 0;
function byTestId(el: Element) {
  if (!el.getAttribute('data-testid')) {
    el.setAttribute('data-testid', `a11y-${(testIds += 1)}`);
  }
  return page.getByTestId(el.getAttribute('data-testid')!);
}

type TrackCanvas = HTMLElement & { getXFromSeqPosition(n: number): number };

/**
 * The expanded "Lab hits" group's Domains track (`lab` › `a`), once it is
 * drawn with its features laid out. Not the first canvas in the viewer:
 * that is the group's collapsed (aggregate) track, which expanding hides.
 */
async function domainsTrack(): Promise<TrackCanvas> {
  return vi.waitFor(() => {
    const c = viewer.querySelector<TrackCanvas>('nightingale-track-canvas[id$="lab-a"]');
    const ready =
      c?.getXFromSeqPosition &&
      c.getClientRects().length > 0 &&
      (c as unknown as { fragmentCollection?: unknown }).fragmentCollection;
    if (!ready) {
      const ids = [...viewer.querySelectorAll('nightingale-track-canvas')].map((t) => t.id);
      throw new Error(`the Domains track is not ready (${ids.join(', ')})`);
    }
    return c;
  });
}

/** Click residue `at` of a real feature track, as a visitor would. */
async function clickFeature(
  canvas: HTMLElement & { getXFromSeqPosition(n: number): number },
  at: number
) {
  // Rest the pointer on the feature until the track reports it under the
  // pointer: on a fresh page the track can take a moment to place its
  // features where `getXFromSeqPosition` says.
  let nudge = 0;
  const position = await vi.waitFor(
    async () => {
      const box = canvas.getBoundingClientRect();
      const at_ = {
        x: Math.round(canvas.getXFromSeqPosition(at + 0.5)) + (nudge++ % 2),
        y: Math.round(box.height / 2),
      };
      let over = false;
      const seen = (e: Event) => {
        const d = (e as CustomEvent<{ eventType?: string; feature?: unknown }>).detail;
        if (d?.feature && d.eventType !== 'mouseout') over = true;
      };
      canvas.addEventListener('change', seen);
      await userEvent.hover(canvas, { position: at_ });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      canvas.removeEventListener('change', seen);
      if (!over) throw new Error(`no feature under the pointer at residue ${at}`);
      return at_;
    },
    { timeout: 5000, interval: 100 }
  );
  await userEvent.click(canvas, { position });
}

describe('viewer: focus visible and not obscured (2.4.7, 2.4.11)', () => {
  it('every stop but the variant filter labels shows focus (#424)', async () => {
    const looks = snapshotLooks([viewer]);
    const rings: string[] = [];
    const none: string[] = [];
    await tabWalk(before, after, {
      each: (el) => {
        if (el === after) return;
        const how = focusIndicator(el, looks);
        (how ? rings : none).push(describeEl(el));
      },
    });
    expect(rings.length).toBeGreaterThan(0);
    // nightingale-filter 5.11 sets `outline: none` on its focusable labels.
    expect(none).toEqual([
      'label "Likely pathogenic or pathogenic"',
      'label "Predicted consequence"',
      'label "Likely benign or benign"',
      'label "Uncertain significance"',
      'label "UniProt reviewed"',
      'label "ClinVar"',
      'label "Large scale studies"',
    ]);
  });

  it('focus is never entirely hidden in a short window, and an open note closes before it could cover the next stop', async () => {
    await page.viewport(1280, 400);
    await settle();
    const hidden: string[] = [];
    await tabWalk(before, after, {
      each: (el) => {
        if (!partlyVisible(el)) hidden.push(describeEl(el));
      },
    });
    expect(hidden).toEqual([]);

    // A note opens over the controls below its button. While it is open,
    // its button (which has focus) shows; Tab on from it closes it (focus
    // leaving the note closes it, `_onNoteFocusMove`), so the next stop is
    // never drawn under it. The note's own placement over other controls
    // is not what is measured here: it can never be over the focused one.
    const note = q(`.${P}-nav-track-label .${P}-note`);
    note.focus();
    await userEvent.keyboard('{Enter}');
    await settle();
    const popover = viewer.querySelector<HTMLElement>(`#${note.id}-pop`)!;
    expect(popover.hidden).toBe(false);
    expect(partlyVisible(note)).toBe(true);
    await userEvent.keyboard('{Tab}');
    await settle();
    expect(document.activeElement).not.toBe(note);
    expect(popover.hidden).toBe(true);
    expect(partlyVisible(document.activeElement!)).toBe(true);
  });
});

describe('viewer: focus and input change nothing by themselves (3.2.1)', () => {
  it('moving focus through every control opens, toggles and moves nothing', async () => {
    const start = stateOf([viewer]);
    const changes: string[] = [];
    await tabWalk(before, after, {
      each: (el) => {
        const diff = stateDiff(start, stateOf([viewer]));
        if (diff.length) changes.push(`${describeEl(el)}: ${diff.join('; ')}`);
      },
    });
    await tabWalk(after, before, { back: true });
    expect(changes).toEqual([]);
    expect(stateOf([viewer])).toBe(start);
  });
});

describe('viewer: single-character keys (2.1.4)', () => {
  // About 600 key presses over the DevTools protocol: slow in CI, which runs
  // this under coverage beside the unit suite.
  it('no printable key does anything, on any control or on the page', async () => {
    const start = stateOf([viewer]);
    const changed: string[] = [];
    const targets: (HTMLElement | null)[] = [
      null, // focus on <body>
      q(`.${P}-customize-toggle`),
      q(`.${P}-group-label[data-group-toggle="lab"]`),
      q(`.${P}-nav-track-label .${P}-note`),
      q(`.${P}-error-badge`),
      q('nightingale-filter label'),
    ];
    for (const target of targets) {
      if (target) target.focus();
      else (document.activeElement as HTMLElement | null)?.blur();
      // The pointer rests over the tracks, where a canvas listening for keys
      // would take them. (The Mol* 3D view is stubbed in this file: its
      // single-key shortcuts are assessed from its code, issue #431.)
      await userEvent.hover(q('nightingale-navigation'));
      await userEvent.keyboard(PRINTABLE_KEYS);
      await settle();
      const diff = stateDiff(start, stateOf([viewer]));
      if (diff.length) changed.push(`${describeEl(target)}: ${diff.join('; ')}`);
    }
    expect(changed).toEqual([]);
  }, 60_000);
});

describe('viewer: pointer cancellation (2.5.2)', () => {
  /**
   * Press on `el`, move off it and release on the sentinel button: nothing
   * may change. Then a plain click must change something, so the check is
   * not vacuous.
   */
  async function pressAndMoveOff(el: HTMLElement, position?: { x: number; y: number }) {
    const start = stateOf([viewer]);
    const fetches = failedFetches;
    await userEvent.dragAndDrop(byTestId(el), byTestId(after), position ? { sourcePosition: position } : {});
    await settle();
    expect(stateDiff(start, stateOf([viewer])), describeEl(el)).toEqual([]);
    expect(failedFetches).toBe(fetches);
  }

  // Six press-drag-release and click rounds, then a retried fetch: slow in
  // CI, which runs this under coverage beside the unit suite.
  it('releasing off a control does not activate it; a click does', async () => {
    // Selectors, not elements: a re-render can replace a control.
    const controls = [
      `.${P}-customize-toggle`,
      `.${P}-nav-track-label .${P}-note`,
      `.${P}-range-control--zoom-in`,
      `.${P}-group-label[data-group-toggle="lab"]`,
      `.${P}-error-badge`,
      'nightingale-filter input[type="checkbox"]',
    ];
    for (const selector of controls) {
      await pressAndMoveOff(q(selector));
      const start = stateOf([viewer]);
      await userEvent.click(q(selector));
      await settle();
      expect(stateOf([viewer]), `a click on ${selector}`).not.toBe(start);
      // Undo, so the next control starts from the same state.
      if (viewer.querySelector(`[id$="-pop"]:not([hidden])`)) {
        await userEvent.keyboard('{Escape}');
      } else if (selector.endsWith('zoom-in')) {
        await userEvent.click(q(`.${P}-range-control--reset`));
      } else {
        await userEvent.click(q(selector));
      }
      await settle();
    }

    const retry = q(`.${P}-error-retry`);
    await pressAndMoveOff(retry);
    const fetches = failedFetches;
    await userEvent.click(retry);
    await vi.waitFor(() => expect(failedFetches).toBeGreaterThan(fetches));
  }, 60_000);

  it('pressing on a feature and releasing off it opens no tooltip; a click does', async () => {
    q(`.${P}-group-label[data-group-toggle="lab"]`).click();
    await settle();
    const canvas = await domainsTrack();
    const box = canvas.getBoundingClientRect();
    await userEvent.dragAndDrop(byTestId(canvas), byTestId(after), {
      sourcePosition: { x: Math.round(canvas.getXFromSeqPosition(12.5)), y: Math.round(box.height / 2) },
    });
    await settle();
    const tooltip = viewer.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.hidden).toBe(true);
    await clickFeature(canvas, 12);
    await vi.waitFor(() => expect(tooltip.hidden).toBe(false));
  });

  /** Open the top bar's note with a real click. */
  async function openNote() {
    const note = q(`.${P}-nav-track-label .${P}-note`);
    await userEvent.click(byTestId(note));
    await settle();
    const popover = q(`#${note.id}-pop`);
    expect(popover.hidden).toBe(false);
    return { note, popover };
  }

  /** Every click the page is sent, wherever d3-zoom may stop it later. */
  function clickTargets() {
    const targets: EventTarget[] = [];
    const seen = (e: Event) => void targets.push(e.target!);
    window.addEventListener('click', seen, true);
    onTestFinished(() => window.removeEventListener('click', seen, true));
    return targets;
  }

  /** Press `from` at one point, move, and release on `to` at another. */
  async function drag(
    from: Element,
    to: Element,
    sourcePosition?: { x: number; y: number },
    targetPosition?: { x: number; y: number }
  ) {
    await userEvent.dragAndDrop(byTestId(from), byTestId(to), {
      ...(sourcePosition && { sourcePosition }),
      ...(targetPosition && { targetPosition }),
    });
    await settle();
  }

  /** Open the failing group's ⚠ badge popover with a real click. */
  async function openBadge() {
    const label = q(`.${P}-group-label[data-group-toggle="broken"]`);
    const badge = label.querySelector<HTMLElement>(`.${P}-error-badge`)!;
    await userEvent.click(byTestId(badge));
    await settle();
    const popover = q(`#${badge.id}-pop`);
    expect(popover.hidden).toBe(false);
    return { label, popover };
  }

  /** Pen and touch input, which `userEvent` lacks, over DevTools. */
  function send(method: string, params: object) {
    // See `accessibilityTree` for the cast.
    const session = cdp() as unknown as {
      send(method: string, params?: object): Promise<unknown>;
    };
    return session.send(method, params);
  }

  /** Where `el` is for DevTools, which counts from the page around the test's frame. */
  function pointOn(el: Element, dx = 0) {
    const frame = window.frameElement!.getBoundingClientRect();
    const scale = frame.width / window.innerWidth;
    const box = el.getBoundingClientRect();
    return {
      x: frame.x + scale * (box.x + box.width / 2 + dx),
      y: frame.y + scale * (box.y + box.height / 2),
    };
  }

  // Issue #430. Chromium ends such a press in a click on whatever is around
  // both places, and the press itself moves focus to a button.
  it('an open note stays open when a press outside it is released elsewhere (#430)', async () => {
    const { note, popover } = await openNote();
    const customize = q(`.${P}-customize-toggle`);
    const clicks = clickTargets();

    await drag(customize, after);
    expect(clicks, 'the press ended in a click').toEqual([document.body]);
    expect(document.activeElement, 'the press moved focus').toBe(customize);
    expect(customize.textContent!.trim()).toBe('Customize');
    expect(popover.hidden, 'from a button in the viewer').toBe(false);

    await drag(after, customize);
    expect(document.activeElement).toBe(after);
    expect(popover.hidden, 'from a button outside it').toBe(false);

    // Both ends on the page's own background.
    const bottom = document.documentElement.getBoundingClientRect().height - 1;
    await drag(document.documentElement, document.documentElement, { x: 2, y: 2 }, { x: 2, y: bottom });
    expect(popover.hidden, 'on empty space').toBe(false);

    await drag(customize, popover.firstElementChild!);
    expect(popover.hidden, 'released on the note').toBe(false);

    // A right-click sends no click: it opens the browser's menu.
    await userEvent.click(byTestId(after), { button: 'right' });
    await settle();
    expect(popover.hidden, 'after a right-click').toBe(false);
    expect(note.getAttribute('aria-expanded')).toBe('true');
  });

  it('an open note closes on a click outside it, on a control or on nothing', async () => {
    for (const target of [after, document.documentElement, q('nightingale-navigation')]) {
      const { note, popover } = await openNote();
      await userEvent.click(byTestId(target), { position: { x: 3, y: 3 } });
      await settle();
      expect(popover.hidden, describeEl(target)).toBe(true);
      expect(note.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement, 'focus is not pulled back').not.toBe(note);
    }
    // Pressed at one end of a wide control and released at the other: it was
    // clicked, so it toggles, and the note closes.
    const { popover } = await openNote();
    const group = q(`.${P}-group-label[data-group-toggle="lab"]`);
    const { width, height } = group.getBoundingClientRect();
    await drag(group, group, { x: 8, y: height / 2 }, { x: width - 8, y: height / 2 });
    expect(group.getAttribute('aria-expanded')).toBe('true');
    expect(popover.hidden).toBe(true);
  });

  it('a press that starts in an open note never closes it, and its button still does', async () => {
    const { note, popover } = await openNote();
    const title = popover.firstElementChild!;
    const clicks = clickTargets();
    // Selecting its text and running past its edge.
    await drag(title, after);
    expect(clicks).toEqual([document.body]);
    expect(popover.hidden, 'released outside').toBe(false);
    await drag(note, after);
    expect(popover.hidden, 'from its button').toBe(false);
    await userEvent.click(byTestId(title));
    await settle();
    expect(popover.hidden, 'a click on its text').toBe(false);
    await userEvent.click(byTestId(note));
    await settle();
    expect(popover.hidden, 'a click on its button').toBe(true);
  });

  // The ⚠ badge and its popover sit inside the group's label (#417), so this
  // press ends in a click on the label.
  it('selecting text in a ⚠ badge popover and releasing on its group label toggles nothing', async () => {
    const { label, popover } = await openBadge();
    const clicks = clickTargets();
    await drag(popover.firstElementChild!, label.querySelector(`.${P}-label-text`)!);
    expect(clicks).toEqual([label]);
    expect(label.getAttribute('aria-expanded')).toBe('false');
    expect(popover.hidden).toBe(false);
  });

  it('pressing a group label and releasing on its open ⚠ badge or popover toggles nothing', async () => {
    const { label, popover } = await openBadge();
    const text = label.querySelector(`.${P}-label-text`)!;
    const clicks = clickTargets();
    for (const to of [popover.firstElementChild!, label.querySelector(`.${P}-error-badge`)!]) {
      await drag(text, to);
      // Pressing on text that is selected would drag the text instead.
      getSelection()!.removeAllRanges();
      expect(label.getAttribute('aria-expanded'), describeEl(to)).toBe('false');
      expect(popover.hidden, describeEl(to)).toBe(false);
    }
    expect(clicks).toEqual([label, label]);
    // A click on the label still toggles the group, and closes the note.
    await userEvent.click(byTestId(text));
    await settle();
    expect(label.getAttribute('aria-expanded')).toBe('true');
    expect(popover.hidden).toBe(true);
  });

  it('a pen press released elsewhere leaves an open note open; a pen tap closes it', async () => {
    q(`.${P}-group-label[data-group-toggle="lab"]`).click();
    await settle();
    const canvas = await domainsTrack();
    const { popover } = await openNote();
    const clicks = clickTargets();
    const pen = async (from: { x: number; y: number }, to = from) => {
      const at = (type: string, point: { x: number; y: number }, buttons: number) =>
        send('Input.dispatchMouseEvent', {
          type, ...point, buttons, button: 'left', clickCount: 1, pointerType: 'pen',
        });
      await at('mousePressed', from, 1);
      await at('mouseMoved', to, 1);
      await at('mouseReleased', to, 0);
      await settle();
    };
    const types: string[] = [];
    const seen = (e: PointerEvent) => void types.push(e.pointerType);
    document.addEventListener('pointerdown', seen, true);
    onTestFinished(() => document.removeEventListener('pointerdown', seen, true));
    const customize = q(`.${P}-customize-toggle`);

    await pen(pointOn(customize), pointOn(before));
    expect(clicks, 'the press ended in a click').toEqual([document.body]);
    expect(popover.hidden, 'from a button').toBe(false);
    await pen(pointOn(canvas, 100), pointOn(canvas, -50));
    expect(clicks, 'and so did the pan').toHaveLength(2);
    expect(popover.hidden, 'after a pan').toBe(false);
    await pen(pointOn(before));
    expect(popover.hidden, 'after a tap').toBe(true);
    expect(types).toEqual(['pen', 'pen', 'pen']);
  });

  // A touch that turns into a scroll starts a press and sends no click. The
  // next click may come without a press of its own: from a script or assistive
  // technology.
  it('a press in an open note that never clicks does not swallow a later click', async () => {
    const customize = q(`.${P}-customize-toggle`);
    const touch = (type: string, on?: Element) =>
      send('Input.dispatchTouchEvent', { type, touchPoints: on ? [pointOn(on)] : [] });
    const presses: string[] = [];
    const seen = (e: Event) => void presses.push(e.type);
    for (const type of ['pointerdown', 'pointercancel']) {
      document.addEventListener(type, seen, true);
      onTestFinished(() => document.removeEventListener(type, seen, true));
    }
    const clickWithCount = () =>
      customize.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, detail: 1 })
      );
    /** The click reached Customize and closed the note. Then back to the start. */
    const acted = async (popover: HTMLElement, when: string) => {
      await settle();
      expect(customize.textContent!.trim(), when).not.toBe('Customize');
      expect(popover.hidden, when).toBe(true);
      customize.click();
      await settle();
      expect(customize.textContent!.trim()).toBe('Customize');
    };

    let { popover } = await openNote();
    presses.length = 0;
    await touch('touchStart', popover.firstElementChild!);
    await touch('touchCancel');
    expect(presses).toEqual(['pointerdown', 'pointercancel']);
    clickWithCount();
    await acted(popover, 'after a cancelled press');

    ({ popover } = await openNote());
    await touch('touchStart', popover.firstElementChild!);
    customize.click();
    await acted(popover, 'a click that no pointer made');
    await touch('touchCancel');

    ({ popover } = await openNote());
    await touch('touchStart', popover.firstElementChild!);
    await userEvent.keyboard('{Escape}');
    await settle();
    expect(popover.hidden).toBe(true);
    const note = q(`.${P}-nav-track-label .${P}-note`);
    note.click();
    await settle();
    expect(popover.hidden).toBe(false);
    clickWithCount();
    await acted(popover, 'after the note closed and opened again');
    await touch('touchCancel');
  });

  it('keyboard focus moving on still closes a note left open by a press released elsewhere', async () => {
    const customize = q(`.${P}-customize-toggle`);
    // Focus is left on a button in the viewer, or on one outside it.
    for (const [from, to] of [
      [customize, after],
      [after, customize],
    ]) {
      const { popover } = await openNote();
      await drag(from, to);
      expect(document.activeElement).toBe(from);
      expect(popover.hidden).toBe(false);
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
      await settle();
      expect(document.activeElement).not.toBe(from);
      expect(popover.hidden, describeEl(from)).toBe(true);
    }
    // And so does using the control the press left focus on.
    const { popover } = await openNote();
    await drag(customize, after);
    await userEvent.keyboard('{Enter}');
    await settle();
    expect(customize.textContent!.trim()).not.toBe('Customize');
    expect(popover.hidden).toBe(true);
  });

  // d3-zoom stops the click that ends a drag on a track, on the window, and
  // counts any movement at all as a drag.
  it('a click on a track closes a note even if the hand moves a little; panning does not', async () => {
    q(`.${P}-group-label[data-group-toggle="lab"]`).click();
    await settle();
    const canvas = await domainsTrack();
    const y = Math.round(canvas.getBoundingClientRect().height / 2);
    const { popover } = await openNote();
    const reached = vi.fn();
    document.addEventListener('click', reached, true);
    onTestFinished(() => document.removeEventListener('click', reached, true));
    const svg = canvas.querySelector('svg')!;
    await drag(svg, svg, { x: 600, y }, { x: 500, y });
    expect(popover.hidden, 'after a pan').toBe(false);
    await drag(svg, svg, { x: 600, y }, { x: 602, y });
    expect(popover.hidden, 'after a click').toBe(true);
    expect(reached, 'd3-zoom stopped both clicks').not.toHaveBeenCalled();
  });
});

describe('viewer: target size (2.5.8)', () => {
  it('every control is at least 24×24 px or has 24 px of clear space', async () => {
    const targets = [
      q(`.${P}-customize-toggle`),
      q(`.${P}-nav-track-label .${P}-note`),
      ...viewer.querySelectorAll<HTMLElement>(`.${P}-range-control`),
      q(`.${P}-group-label[data-group-toggle="lab"]`),
      q(`.${P}-group-label[data-group-toggle="broken"]`),
      q(`.${P}-error-badge`),
      q(`.${P}-error-retry`),
      ...viewer.querySelectorAll<HTMLElement>('nightingale-filter input[type="checkbox"]'),
      // Each filter's <label> is a tab stop of its own (#424).
      ...viewer.querySelectorAll<HTMLElement>('nightingale-filter label'),
    ];
    const sizes = targetSizes(targets);
    const failing = sizes.filter((s) => !s.big && !s.spaced);
    expect(failing).toEqual([]);
    // The variant filter's checkboxes are the browser's 13 px default, and
    // pass only by spacing: their rows are 24 px apart.
    const boxes = sizes.filter((s) => s.what.startsWith('input'));
    expect(boxes.every((s) => !s.big && s.spaced)).toBe(true);
    // The zoom and pan buttons pass on their own size.
    const range = sizes.filter((s) => /^button.*"(Zoom|Pan|Reset zoom)/.test(s.what));
    expect(range.map((s) => s.big)).toEqual([true, true, true, true, true]);
  });

  it('in Customize mode, every control is at least 24×24 px or has 24 px of clear space', async () => {
    q(`.${P}-customize-toggle`).focus();
    await userEvent.keyboard('{Enter}');
    await settle();
    const targets = deepElements(viewer).filter((el) => {
      const h = el as HTMLElement & { disabled?: boolean };
      return (
        (h.tabIndex >= 0 || el.matches('button')) &&
        !el.closest('[hidden]') &&
        !el.closest('nightingale-filter') &&
        el.getClientRects().length > 0
      );
    });
    const sizes = targetSizes(targets);
    const failing = sizes.filter((s) => !s.big && !s.spaced);
    expect(failing).toEqual([]);
    // The Customize controls were measured: Show switches, move and
    // collapse buttons, and Done.
    for (const selector of ['[role="switch"]', `.${P}-row-control--move`, `.${P}-row-collapse`, `.${P}-customize-action`]) {
      expect(targets.some((el) => el.matches(selector)), selector).toBe(true);
    }
  });
});

describe('viewer: reading order in the accessibility tree (1.3.2)', () => {
  it('reads the top bar, then each group header before its controls, then the filter', async () => {
    const expected = [
      /^button "Before the viewer"$/,
      /^button "Customize"$/,
      /^button "Notes about this view \(1\)"$/,
      /^button "Zoom out"$/,
      /^button "Reset zoom"$/,
      /^button "Lab hits"$/,
      /^button "Partly broken/,
      /^heading "Filter Consequence"$/,
      /^checkbox "Likely pathogenic or pathogenic"$/,
      /^heading "Filter Provenance"$/,
      /^button "After the viewer"$/,
    ];
    const lines = outline(
      await accessibilityTreeWith((tree) => {
        const read = outline(tree);
        return expected.every((re) => read.some((l) => re.test(l)));
      })
    );
    const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
    const order = expected.map(at);
    expect(order.every((i) => i >= 0), lines.join('\n')).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The ⚠ badge and Retry sit inside the "Partly broken" button
    // (`nested-interactive`, issue #417), so they come straight after it.
    const broken = at(/^button "Partly broken/);
    expect(lines[broken + 1]).toMatch(/^button "Some tracks in this group failed to load"$/);
    expect(lines[broken + 2]).toMatch(/^button "Retry loading/);
    // Track contents are not in the tree at all (#416).
    expect(lines.some((l) => /first domain|a region/.test(l))).toBe(false);
  });

  it('an opened note is read straight after its button', async () => {
    const note = q(`.${P}-nav-track-label .${P}-note`);
    await userEvent.click(note);
    await settle();
    const tree = await accessibilityTreeWith((t) => t.some((n) => n.name.includes('Partner data')));
    const i = tree.findIndex((n) => n.role === 'button' && /^Notes about this view/.test(n.name));
    const next = tree.slice(i + 1).find((n) => n.role !== 'StaticText' && n.role !== 'generic');
    expect(next, tree.slice(i, i + 6).map((n) => `${n.role} ${n.name}`).join('\n')).toBeDefined();
    const text = tree
      .slice(i + 1, i + 8)
      .map((n) => n.name)
      .join(' ');
    expect(text).toContain('Partner data');
  });
});
