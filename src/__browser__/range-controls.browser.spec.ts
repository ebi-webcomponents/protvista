/**
 * The zoom and pan buttons (#419), with the real tracks, ruler and manager.
 * Network-free: `sequence:` configs, inline data, and a stubbed entry for the
 * tests that change the accession.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';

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
import { expectNoA11yViolations } from './axe.js';
import { track, unmountAll } from './mount.js';

type Viewer = HTMLElement & {
  viewerConfig?: unknown;
  accession?: string;
  noPersistLayout?: boolean;
  nostructure?: boolean;
  displayCoordinates: { start?: number; end?: number };
  updateComplete: Promise<unknown>;
  setConfig(config: unknown): Promise<unknown>;
  setTrackData(groupId: string, trackId: string, data: unknown): void;
};

const BUTTONS = {
  out: 'Zoom out',
  in: 'Zoom in',
  left: 'Pan left',
  right: 'Pan right',
  reset: 'Reset zoom',
} as const;
type Name = keyof typeof BUTTONS;
const NAMES = Object.keys(BUTTONS) as Name[];

const inline = (inlineData: unknown) => ({ from: 'inline', inlineData });
const group = (end: number) => ({
  id: 'group',
  label: 'Hits',
  tracks: [
    {
      id: 'a',
      label: 'Domains',
      kind: 'features',
      data: inline([{ type: 'DOMAIN', start: 1, end }]),
    },
  ],
});
const sequenceConfig = (length: number) => ({
  sequence: 'M'.repeat(length),
  rows: [group(Math.min(60, length))],
});

/** One row of each component a track can be drawn with. */
const N = 600;
const EVERY_KIND = {
  sequence: 'MKTAYIAKQR'.repeat(N / 10),
  rows: [
    group(60),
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
        { position: 590, value: 7 },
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

const FOLLOWERS =
  'nightingale-navigation, nightingale-sequence, [id*="-track-"]';

/** Long enough for Nightingale, which draws on the next frame, to answer. */
const settle = async (viewer: Viewer) => {
  await viewer.updateComplete;
  for (let i = 0; i < 3; i += 1) {
    await new Promise((r) => requestAnimationFrame(r));
  }
  await viewer.updateComplete;
};
const el = (viewer: Viewer, selector: string) =>
  viewer.querySelector<HTMLElement>(selector)!;
const button = (viewer: Viewer, name: Name) =>
  el(viewer, `button[aria-label="${BUTTONS[name]}"]`);
const spent = (viewer: Viewer) =>
  NAMES.filter((n) => button(viewer, n).hasAttribute('aria-disabled'));
const announced = (viewer: Viewer) =>
  el(viewer, `.${CSS_PREFIX}-live-region`).textContent!.trim();

/** The range on screen. The host's record and every element must agree. */
function shown(viewer: Viewer): [number, number] {
  const { start, end } = viewer.displayCoordinates;
  const followers = [...viewer.querySelectorAll<HTMLElement>(FOLLOWERS)];
  expect(followers.length).toBeGreaterThan(3);
  for (const f of followers) {
    const own = f as unknown as Record<string, number>;
    const what = `${f.localName}#${f.id}`;
    // Both: the attribute is what the manager wrote, and the property what
    // the element made of it.
    expect(
      [
        Number(f.getAttribute('display-start')),
        Number(f.getAttribute('display-end')),
      ],
      `${what} attributes`
    ).toEqual([start, end]);
    expect(
      [own['display-start'], own['display-end']],
      `${what} properties`
    ).toEqual([start, end]);
  }
  // What the ruler says in words.
  const labels = ['start', 'end'].map(
    (side) => el(viewer, `nightingale-navigation .${side}-label`).textContent
  );
  expect(labels, 'ruler labels').toEqual([`${start}`, `${end}`]);
  return [start!, end!];
}

/** Every `change` with a range that a listener on the host sees. */
function recordRanges(viewer: Viewer) {
  const seen: ProtvistaChangeEvent['detail'][] = [];
  viewer.addEventListener('change', (e) => {
    const { detail } = e as ProtvistaChangeEvent;
    if (detail?.['display-start'] || detail?.['display-end']) seen.push(detail);
  });
  return seen;
}

/** What a drag on the ruler or a scroll over a track sends. */
async function drag(viewer: Viewer, start: number, end: number) {
  el(viewer, 'nightingale-navigation').dispatchEvent(
    new CustomEvent('change', {
      detail: { 'display-start': start, 'display-end': end },
      bubbles: true,
    })
  );
  await settle(viewer);
}

/** Everything the live region goes on to say, emptying it left out. */
function recordSpeech(viewer: Viewer) {
  const said: string[] = [];
  new MutationObserver(() => {
    const text = announced(viewer);
    if (text) said.push(text);
  }).observe(el(viewer, `.${CSS_PREFIX}-live-region`), {
    childList: true,
    characterData: true,
    subtree: true,
  });
  return said;
}
/** Longer than the wait before a range is announced. */
const speechDue = () => new Promise((r) => setTimeout(r, 700));

/** Press with the keyboard: Playwright won't click an `aria-disabled` button. */
async function press(viewer: Viewer, name: Name, key = '{Enter}') {
  button(viewer, name).focus();
  await userEvent.keyboard(key);
  await settle(viewer);
}

async function ready(viewer: Viewer) {
  await vi.waitFor(
    () => {
      if (!viewer.querySelector('nightingale-navigation .end-label')) {
        throw new Error('the ruler has not drawn');
      }
      if (!viewer.querySelector('[id*="-track-"] canvas')) {
        throw new Error('no tracks yet');
      }
    },
    { timeout: 10000 }
  );
  await settle(viewer);
}

async function mountViewer(
  config: unknown,
  props: Partial<Viewer> = {}
): Promise<Viewer> {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const viewer = document.createElement(
    'protvista-uniprot'
  ) as unknown as Viewer;
  viewer.noPersistLayout = true;
  Object.assign(viewer, props);
  viewer.viewerConfig = config;
  track(viewer);
  await ready(viewer);
  return viewer;
}

async function mountEveryKind(): Promise<Viewer> {
  const viewer = await mountViewer(EVERY_KIND);
  viewer.setTrackData('colour', 'colour', { sequence: 'HMLD'.repeat(N / 4) });
  viewer.setTrackData(
    'heat',
    'heat',
    Array.from({ length: N }, (_, i) =>
      ['A', 'C'].map((yValue) => ({ xValue: i + 1, yValue, score: i / N }))
    ).flat()
  );
  await vi.waitFor(
    () => {
      if (!viewer.querySelector('.heatmap-svg')) throw new Error('no heatmap');
    },
    { timeout: 10000 }
  );
  await settle(viewer);
  return viewer;
}

const ENTRIES: Record<string, number> = {
  P00001: 600,
  P00002: 300,
  P00003: 900,
  P00004: 600,
};

async function mountAccession(): Promise<Viewer> {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const known = Object.keys(ENTRIES).find((a) => url.includes(a));
      return known
        ? Response.json({
            sequence: { sequence: 'M'.repeat(ENTRIES[known]) },
          })
        : new Response('Not Found', { status: 404 });
    })
  );
  return mountViewer(
    { rows: [group(60)] },
    { accession: 'P00001', nostructure: true }
  );
}

/** The pointer leaving a feature: the manager then sends its range again. */
async function hover(viewer: Viewer) {
  el(viewer, '[id*="-track-"]').dispatchEvent(
    new CustomEvent('change', {
      detail: { eventType: 'mouseout', highlight: null },
      bubbles: true,
    })
  );
  await settle(viewer);
}

afterEach(async () => {
  unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await page.viewport(1280, 720);
});

describe('the zoom and pan buttons', () => {
  it.each<[string, (viewer: Viewer, name: Name) => Promise<unknown>]>([
    ['Enter', (v, name) => press(v, name)],
    ['Space', (v, name) => press(v, name, '[Space]')],
    [
      'a click',
      async (v, name) => {
        await userEvent.click(button(v, name));
        await settle(v);
      },
    ],
  ])('work with %s: every track and the ruler follow', async (_how, use) => {
    const viewer = await mountEveryKind();
    const kinds = new Set(
      [...viewer.querySelectorAll(FOLLOWERS)].map((f) => f.localName)
    );
    expect(kinds.size, [...kinds].join()).toBe(7);
    const changes = recordRanges(viewer);
    const steps: [Name, [number, number]][] = [
      ['in', [151, 450]],
      ['in', [226, 375]],
      ['right', [301, 450]],
      ['left', [226, 375]],
      ['left', [151, 300]],
      ['out', [76, 375]],
      ['reset', [1, 600]],
    ];
    for (const [name, expected] of steps) {
      await use(viewer, name);
      expect(shown(viewer), name).toEqual(expected);
      expect(document.activeElement, name).toBe(button(viewer, name));
    }
    // One event a press, and nothing a pointer listener would act on.
    expect(changes).toEqual(
      steps.map(([, [start, end]]) => ({
        'display-start': start,
        'display-end': end,
      }))
    );
  });

  it('reach two residues, every part of the sequence, and the whole again', async () => {
    const viewer = await mountViewer(sequenceConfig(40));
    while (!spent(viewer).includes('in')) await press(viewer, 'in');
    const [start, end] = shown(viewer);
    expect(end - start).toBe(1);
    const seen = new Set<number>();
    const look = () => shown(viewer).forEach((residue) => seen.add(residue));
    for (const way of ['left', 'right'] as const) {
      while (!spent(viewer).includes(way)) {
        await press(viewer, way);
        look();
      }
    }
    expect(seen.size).toBe(40);
    while (!spent(viewer).includes('out')) await press(viewer, 'out');
    expect(shown(viewer)).toEqual([1, 40]);
  });

  it('say so when they can do nothing, keep focus, and then send nothing', async () => {
    const viewer = await mountViewer(sequenceConfig(8));
    expect(spent(viewer)).toEqual(['out', 'left', 'right', 'reset']);
    await press(viewer, 'in');
    expect(spent(viewer)).toEqual([]);
    await press(viewer, 'in');
    expect(shown(viewer)).toEqual([4, 5]);
    // The press that reached the limit leaves focus on its button.
    expect(spent(viewer)).toEqual(['in']);
    expect(document.activeElement).toBe(button(viewer, 'in'));
    const changes = recordRanges(viewer);
    await press(viewer, 'in');
    expect(changes).toEqual([]);
    expect(document.activeElement).toBe(button(viewer, 'in'));
    await press(viewer, 'right', '{Enter}{Enter}{Enter}');
    expect(shown(viewer)).toEqual([7, 8]);
    expect(spent(viewer)).toEqual(['in', 'right']);
    await press(viewer, 'reset');
    expect(spent(viewer)).toEqual(['out', 'left', 'right', 'reset']);
    expect(document.activeElement).toBe(button(viewer, 'reset'));
  });

  it.each([1, 2, 3])('handle a sequence of %i residues', async (length) => {
    const viewer = await mountViewer(sequenceConfig(length));
    if (length < 3) {
      expect(spent(viewer)).toEqual(NAMES);
      const changes = recordRanges(viewer);
      for (const name of NAMES) await press(viewer, name);
      expect(changes).toEqual([]);
      return;
    }
    await press(viewer, 'in');
    const [start, end] = shown(viewer);
    expect(end - start).toBe(1);
    await press(viewer, 'reset');
    expect(shown(viewer)).toEqual([1, 3]);
  });

  it('start from where a drag left off, and follow it', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    await drag(viewer, 100.37, 199.81);
    expect(spent(viewer)).toEqual([]);
    await press(viewer, 'right');
    expect(shown(viewer)).toEqual([150, 249]);
    await drag(viewer, 1, 300.5);
    expect(spent(viewer)).toEqual(['left']);
    await drag(viewer, 1, 600);
    expect(spent(viewer)).toEqual(['out', 'left', 'right', 'reset']);
  });

  it('keep a click highlight', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    el(viewer, 'nightingale-manager').dispatchEvent(
      new CustomEvent('change', {
        detail: { highlight: '30:40', eventType: 'click' },
        bubbles: true,
      })
    );
    for (const name of ['in', 'out', 'in', 'left', 'right', 'reset'] as const) {
      await userEvent.click(button(viewer, name));
      await settle(viewer);
      for (const f of viewer.querySelectorAll(FOLLOWERS)) {
        expect(f.getAttribute('highlight'), `${name} ${f.id}`).toBe('30:40');
      }
    }
  });

  // With #430: the click that closes a note is the button's too.
  it('close an open note with a click, and still act', async () => {
    const viewer = await mountViewer({
      ...sequenceConfig(N),
      rows: [
        ...sequenceConfig(N).rows,
        // An undefined variable is never fetched: an ⓘ note in the top bar.
        { id: 'x', kind: 'features', data: 'https://example.org/{nope}/x.csv' },
      ],
    });
    el(viewer, 'nightingale-manager').dispatchEvent(
      new CustomEvent('change', {
        detail: { highlight: '30:40', eventType: 'click' },
        bubbles: true,
      })
    );
    const note = await vi.waitFor(() => {
      const found = viewer.querySelector<HTMLElement>(`.${CSS_PREFIX}-note`);
      if (!found) throw new Error('no note yet');
      return found;
    });
    for (const [name, expected] of [
      ['in', [151, 450]],
      ['right', [301, 600]],
      ['reset', [1, 600]],
    ] as const) {
      await userEvent.click(note);
      await viewer.updateComplete;
      expect(note.getAttribute('aria-expanded'), name).toBe('true');
      await userEvent.click(button(viewer, name));
      await settle(viewer);
      expect(note.getAttribute('aria-expanded'), name).toBe('false');
      expect(shown(viewer), name).toEqual(expected);
      expect(el(viewer, 'nightingale-sequence').getAttribute('highlight')).toBe(
        '30:40'
      );
    }
  });

  it('say the new range once, after the last of several presses', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    const said = recordSpeech(viewer);
    button(viewer, 'in').focus();
    await userEvent.keyboard('{Enter}{Enter}{Enter}');
    await vi.waitFor(() => expect(said).not.toEqual([]), { timeout: 3000 });
    expect(said).toEqual(['Showing residues 264 to 338 of 600.']);
    // A drag says nothing: it would talk the whole way.
    await drag(viewer, 1, 600);
    await speechDue();
    expect(said).toHaveLength(1);
  });

  // A live region whose text does not change says nothing.
  it('say a range again when a drag came in between', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    const said = recordSpeech(viewer);
    await press(viewer, 'in');
    await press(viewer, 'reset');
    await speechDue();
    const whole = 'Showing residues 1 to 600 of 600.';
    expect(said).toEqual([whole]);
    await drag(viewer, 74, 527);
    // Nor does it go on naming a range that is no longer on screen.
    expect(announced(viewer)).toBe('');
    await press(viewer, 'reset');
    await speechDue();
    expect(said).toEqual([whole, whole]);
  });

  it('say nothing of a range that a drag has already replaced', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    const said = recordSpeech(viewer);
    await press(viewer, 'in');
    await drag(viewer, 74, 527);
    await speechDue();
    expect(said).toEqual([]);
  });

  it('leave the other announcements alone', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    el(viewer, `.${CSS_PREFIX}-customize-toggle`).click();
    await settle(viewer);
    const message = announced(viewer);
    expect(message).not.toBe('');
    await drag(viewer, 74, 527);
    expect(announced(viewer)).toBe(message);
  });
});

describe('the range the buttons set', () => {
  it('survives opening a group and Customize', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    await press(viewer, 'in');
    await userEvent.click(el(viewer, '[data-group-toggle="group"]'));
    await settle(viewer);
    expect(el(viewer, `[id$="-group-a"]`).getClientRects().length).toBe(1);
    expect(shown(viewer)).toEqual([151, 450]);
    for (let i = 0; i < 2; i += 1) {
      el(viewer, `.${CSS_PREFIX}-customize-toggle`).click();
      await settle(viewer);
      expect(shown(viewer)).toEqual([151, 450]);
    }
  });

  it.each([
    ['a sequence', () => mountViewer(sequenceConfig(N))],
    ['an accession', mountAccession],
  ])('survives a move to another parent, with %s', async (_what, mountIt) => {
    const viewer = await mountIt();
    await press(viewer, 'in');
    const changes = recordRanges(viewer);
    const fetches = () =>
      vi.isMockFunction(fetch) ? vi.mocked(fetch).mock.calls.length : 0;
    const fetched = fetches();
    const parent = document.createElement('div');
    document.body.append(parent);
    parent.append(viewer);
    // The entry is fetched again; give its answer time to land.
    if (fetched) {
      await vi.waitFor(() => expect(fetches()).toBeGreaterThan(fetched));
    }
    await new Promise((r) => setTimeout(r, 100));
    await ready(viewer);
    expect(shown(viewer)).toEqual([151, 450]);
    // The manager holds it too: a hover doesn't bring back another range.
    await hover(viewer);
    expect(shown(viewer)).toEqual([151, 450]);
    expect(changes).toEqual([]);
    viewer.remove();
    parent.remove();
  });

  it('survives a new config for the same protein', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    await press(viewer, 'in');
    const changes = recordRanges(viewer);
    await viewer.setConfig({ ...sequenceConfig(N), rows: [group(90)] });
    await ready(viewer);
    expect(shown(viewer)).toEqual([151, 450]);
    await hover(viewer);
    expect(shown(viewer)).toEqual([151, 450]);
    expect(changes).toEqual([]);
  });
});

describe('another protein', () => {
  async function change(viewer: Viewer, accession: string) {
    viewer.accession = accession;
    await vi.waitFor(() =>
      expect(el(viewer, 'nightingale-navigation').getAttribute('length')).toBe(
        `${ENTRIES[accession]}`
      )
    );
    await settle(viewer);
  }

  // Without the fix, the ruler kept the last protein's range, and any hover
  // sent every track back to it.
  it.each([
    ['shorter', 'P00002'],
    ['longer', 'P00003'],
  ])('that is %s shows whole, and stays whole', async (_size, accession) => {
    const viewer = await mountAccession();
    await press(viewer, 'in');
    await press(viewer, 'right');
    const changes = recordRanges(viewer);
    await change(viewer, accession);
    const whole = [1, ENTRIES[accession]];
    expect(shown(viewer)).toEqual(whole);
    expect(changes).toEqual([
      { 'display-start': whole[0], 'display-end': whole[1] },
    ]);
    await hover(viewer);
    expect(shown(viewer)).toEqual(whole);
    expect(spent(viewer)).toEqual(['out', 'left', 'right', 'reset']);
    await press(viewer, 'in');
    expect(shown(viewer)[1] - shown(viewer)[0] + 1).toBe(whole[1] / 2);
  });

  it('is not announced with the range of the last one', async () => {
    const viewer = await mountAccession();
    await press(viewer, 'in');
    await change(viewer, 'P00002');
    await speechDue();
    expect(announced(viewer)).toBe('');
  });

  it('that cannot be loaded leaves the ruler and the tracks in step', async () => {
    const viewer = await mountAccession();
    await press(viewer, 'in');
    viewer.accession = 'P99999';
    const dismiss = await vi.waitFor(() => {
      const b = el(viewer, `.${CSS_PREFIX}-error-panel button`);
      if (!b) throw new Error('no panel yet');
      return b;
    });
    // Back to the protein that was on screen, drawn afresh.
    await userEvent.click(dismiss);
    await ready(viewer);
    expect(shown(viewer)).toEqual([151, 450]);
  });

  it('from a new config shows whole too', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    await press(viewer, 'in');
    const changes = recordRanges(viewer);
    await viewer.setConfig(sequenceConfig(300));
    await ready(viewer);
    expect(shown(viewer)).toEqual([1, 300]);
    expect(changes).toEqual([]);
    expect(spent(viewer)).toEqual(['out', 'left', 'right', 'reset']);
  });

  it('is not announced to listeners on the first load', async () => {
    const seen = vi.fn();
    const onChange = (e: Event) => {
      if ((e as ProtvistaChangeEvent).detail?.['display-start']) seen();
    };
    document.addEventListener('change', onChange);
    await mountAccession();
    document.removeEventListener('change', onChange);
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('where the buttons are', () => {
  it.each([1280, 640, 320])(
    'at %i px: whole, and no track moves sideways',
    async (width) => {
      await page.viewport(width, 720);
      const viewer = await mountViewer(sequenceConfig(N));
      const column = el(
        viewer,
        `.${CSS_PREFIX}-nav-track-label`
      ).getBoundingClientRect();
      for (const name of NAMES) {
        const b = button(viewer, name).getBoundingClientRect();
        expect(b.width, name).toBeGreaterThanOrEqual(24);
        expect(b.height, name).toBeGreaterThanOrEqual(24);
        expect(b.left, name).toBeGreaterThanOrEqual(column.left);
        expect(b.right, name).toBeLessThanOrEqual(column.right);
        expect(b.bottom, name).toBeLessThanOrEqual(column.bottom);
      }
      const boxes = () =>
        [...viewer.querySelectorAll(FOLLOWERS)]
          .filter((f) => f.getClientRects().length)
          .map((f) => {
            const { left, width: w } = f.getBoundingClientRect();
            return `${left} ${w}`;
          });
      expect(new Set(boxes()).size, boxes().join()).toBe(1);
      const rowTop = () =>
        el(viewer, `#${CSS_PREFIX}-group_group`).getBoundingClientRect().top;
      const before = [...boxes(), rowTop()];
      await press(viewer, 'in');
      expect([...boxes(), rowTop()]).toEqual(before);
    }
  );

  it('axe finds nothing, at the whole sequence or zoomed in', async () => {
    const viewer = await mountViewer(sequenceConfig(N));
    await expectNoA11yViolations(viewer);
    await press(viewer, 'in');
    await expectNoA11yViolations(viewer);
  });
});
