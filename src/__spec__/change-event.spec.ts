/**
 * What `<protvista-uniprot>` adds to a track's `change` event before anyone
 * else sees it (`_onChangeCapture`):
 *
 *   - `detail.track` — the row and track the event came from, with the
 *     track's kind *after* `extends` merging, and for a collapsed group the
 *     clicked feature's own source track;
 *   - one spelling of the event type (`nightingale-linegraph-track` sends a
 *     lowercase `eventtype`);
 *   - a feature and coordinates for a line-graph click, so the built-in
 *     popover opens;
 *   - the score and a tooltip for a click on an AlphaFold or AlphaMissense
 *     coloured sequence.
 *
 * Mounted over the real `connectedCallback → _init()` lifecycle with a
 * stubbed `fetch`. The Nightingale tracks are plain `HTMLElement` stubs
 * (`nightingale-mocks.ts`), so events are dispatched from the rendered track
 * elements by hand, the way the real tracks dispatch them.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';

import '../protvista-uniprot.js';
import { CSS_PREFIX } from '../styles/css-prefix.js';
import type { ProtvistaChangeEventDetail } from '../events.js';
import type { ProtvistaViewerConfig } from '../schema/types.js';

const BASE_URL = 'https://example.org/base.json';

/** The base an authored config `extends`: it is where `t`'s kind comes from. */
const BASE: ProtvistaViewerConfig = {
  rows: [
    {
      id: 'G',
      tracks: [
        { id: 't', kind: 'features', data: { from: 'inline', inlineData: [] } },
      ],
    },
  ],
};

const CONFIG: ProtvistaViewerConfig = {
  extends: BASE_URL,
  rows: [
    {
      id: 'G',
      tracks: [
        {
          id: 't',
          data: {
            from: 'inline',
            inlineData: [{ type: 'DOMAIN', start: 1, end: 5 }],
          },
        },
      ],
    },
    {
      id: 'DOMAINS',
      tracks: [
        {
          id: 'domain',
          kind: 'features',
          data: {
            from: 'inline',
            inlineData: [{ type: 'DOMAIN', start: 1, end: 5 }],
          },
        },
        {
          id: 'interpro',
          kind: 'interpro-features',
          data: {
            from: 'inline',
            inlineData: [
              { type: 'InterPro Representative Domain', start: 8, end: 12 },
            ],
          },
        },
      ],
    },
    {
      id: 'depth',
      kind: 'linegraph',
      label: 'Depth',
      data: {
        from: 'inline',
        inlineData: [
          { position: 4, value: 2 },
          { position: 5, value: 7 },
        ],
      },
    },
  ],
};

type El = HTMLElement & {
  viewerConfig?: unknown;
  accession?: string;
  openGroups: string[];
  noPersistLayout?: boolean;
  notooltip?: boolean;
  adapters?: Record<string, (...raw: unknown[]) => unknown>;
  data: Record<string, unknown>;
  updateComplete: Promise<boolean>;
};

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body =
        url === BASE_URL
          ? BASE
          : { sequence: { sequence: 'MSEQENCEMSEQENCE' }, features: [] };
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => JSON.stringify(body),
      } as unknown as Response;
    })
  );
}

const appended: HTMLElement[] = [];

afterEach(() => {
  for (const el of appended.splice(0)) el.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mount(
  config: ProtvistaViewerConfig = CONFIG,
  readyKeys = ['G-t', 'DOMAINS']
): Promise<El> {
  stubFetch();
  const el = document.createElement('protvista-uniprot') as unknown as El;
  el.accession = 'P05067';
  el.noPersistLayout = true;
  el.viewerConfig = config;
  el.openGroups = ['G', 'DOMAINS'];
  document.body.append(el);
  appended.push(el);
  await vi.waitFor(() => {
    for (const key of readyKeys) {
      expect(el.querySelector(`#${CSS_PREFIX}-track-${key}`)).not.toBeNull();
    }
  });
  return el;
}

const trackEl = (el: El, key: string) =>
  el.querySelector(`#${CSS_PREFIX}-track-${key}`) as HTMLElement;

/** Dispatch a Nightingale-style `change` from `from`; return its detail as seen above the host. */
function fire(
  from: HTMLElement,
  detail: Record<string, unknown>
): ProtvistaChangeEventDetail {
  let seen: ProtvistaChangeEventDetail | undefined;
  const listener = (e: Event) => {
    seen = (e as CustomEvent<ProtvistaChangeEventDetail>).detail;
  };
  document.addEventListener('change', listener);
  from.dispatchEvent(
    new CustomEvent('change', { detail, bubbles: true, cancelable: true })
  );
  document.removeEventListener('change', listener);
  if (!seen) throw new Error('change event did not bubble');
  return seen;
}

describe('detail.track', () => {
  it('names the row and track, with the kind inherited through extends, on the first click', async () => {
    const el = await mount();
    const [feature] = el.data['G-t'] as object[];

    const detail = fire(trackEl(el, 'G-t'), { eventType: 'click', feature });

    expect(detail.track).toEqual({
      rowId: 'G',
      trackId: 't',
      kind: 'features',
      sourceTrackId: 't',
      sourceKind: 'features',
    });
  });

  it('reports a collapsed aggregate with trackId null and the feature’s own source', async () => {
    const el = await mount();
    const [domain, interpro] = el.data.DOMAINS as object[];
    const aggregate = trackEl(el, 'DOMAINS');

    expect(
      fire(aggregate, { eventType: 'click', feature: interpro }).track
    ).toEqual({
      rowId: 'DOMAINS',
      trackId: null,
      kind: null,
      sourceTrackId: 'interpro',
      sourceKind: 'interpro-features',
    });
    expect(
      fire(aggregate, { eventType: 'click', feature: domain }).track?.sourceKind
    ).toBe('features');
  });

  it('keys a standalone track by its own id', async () => {
    const el = await mount();
    const detail = fire(trackEl(el, 'depth-depth'), { eventType: 'mouseout' });
    expect(detail.track).toMatchObject({
      rowId: 'depth',
      trackId: 'depth',
      kind: 'linegraph',
    });
  });

  it('is already set for a bubble listener on the host itself', async () => {
    const el = await mount();
    let track: unknown;
    el.addEventListener('change', (e) => {
      track = (e as CustomEvent<ProtvistaChangeEventDetail>).detail.track;
    });
    fire(trackEl(el, 'G-t'), { eventType: 'mouseover' });
    expect(track).toMatchObject({ rowId: 'G', trackId: 't' });
  });

  it('leaves events from outside a track alone', async () => {
    const el = await mount();
    const detail = fire(el, { 'display-start': 2, 'display-end': 9 });
    expect(detail.track).toBeUndefined();
  });
});

describe('detail.track for a collapsed graph group', () => {
  // A line graph (or coloured sequence) plus a `detailOnly` track, like the
  // default VARIATION group: the aggregate draws only the graph.
  const detailOnly = {
    id: 'detail',
    kind: 'features',
    detailOnly: true,
    data: {
      from: 'inline',
      inlineData: [{ type: 'DOMAIN', start: 1, end: 5 }],
    },
  } as const;
  const GRAPHS: ProtvistaViewerConfig = {
    rows: [
      {
        id: 'VAR',
        tracks: [
          {
            id: 'counts',
            kind: 'linegraph',
            data: {
              from: 'inline',
              inlineData: [
                { position: 4, value: 2 },
                { position: 5, value: 7 },
              ],
            },
          },
          detailOnly,
        ],
      },
      {
        id: 'CONF',
        tracks: [
          {
            id: 'plddt',
            kind: 'features',
            component: 'nightingale-colored-sequence',
            data: {
              from: 'inline',
              inlineData: [{ type: 'PLDDT', start: 1, end: 1, score: 90 }],
            },
          },
          detailOnly,
        ],
      },
    ],
  };
  const graphGroup = (
    rowId: string,
    sourceTrackId: string,
    sourceKind: string
  ) => ({
    rowId,
    trackId: null,
    kind: null,
    sourceTrackId,
    sourceKind,
  });

  it('names the line graph on a click', async () => {
    const el = await mount(GRAPHS, ['VAR']);
    const detail = fire(trackEl(el, 'VAR'), {
      eventtype: 'click',
      feature: undefined,
      highlight: '5:5',
      parentEvent: new MouseEvent('click'),
    });
    expect(detail.feature).toBeDefined();
    expect(detail.track).toEqual(graphGroup('VAR', 'counts', 'linegraph'));
  });

  it('names the line graph on a hover, whose points Nightingale builds', async () => {
    const el = await mount(GRAPHS, ['VAR']);
    const [series] = el.data.VAR as Array<{ name: string }>;
    const detail = fire(trackEl(el, 'VAR'), {
      eventtype: 'mouseover',
      feature: { [series.name]: { position: 5, value: 7 } },
    });
    expect(detail.track).toEqual(graphGroup('VAR', 'counts', 'linegraph'));
  });

  it('names the coloured sequence', async () => {
    const el = await mount(GRAPHS, ['CONF']);
    expect(trackEl(el, 'CONF').localName).toBe('nightingale-colored-sequence');
    const detail = fire(trackEl(el, 'CONF'), { eventType: 'mouseover' });
    expect(detail.track).toEqual(graphGroup('CONF', 'plddt', 'features'));
  });
});

describe('zoom and pan', () => {
  it('records the display range Nightingale sends', async () => {
    const el = await mount();
    // The detail nightingale-new-core's `withZoom` dispatches.
    fire(trackEl(el, 'G-t'), { 'display-start': 10, 'display-end': 50 });
    expect(
      (el as unknown as { displayCoordinates: unknown }).displayCoordinates
    ).toEqual({ start: 10, end: 50 });
  });
});

describe('event type spelling', () => {
  it('copies a lowercase eventtype to eventType', async () => {
    const el = await mount();
    const detail = fire(trackEl(el, 'depth-depth'), { eventtype: 'mouseout' });
    expect(detail.eventType).toBe('mouseout');
  });

  it('leaves an existing eventType alone', async () => {
    const el = await mount();
    const detail = fire(trackEl(el, 'G-t'), { eventType: 'click' });
    expect(detail.eventType).toBe('click');
  });
});

describe('line-graph click', () => {
  // What nightingale-linegraph-track sends for a click at position 5 when
  // rendered with `highlight-on-click`.
  const linegraphClick = () => ({
    eventtype: 'click',
    feature: undefined,
    highlight: '5:5',
    parentEvent: new MouseEvent('click', { clientX: 30, clientY: 40 }),
  });

  it('gets the points at the clicked position, a tooltip and coords', async () => {
    const el = await mount();
    const series = el.data['depth-depth'] as Array<{ name: string }>;

    const detail = fire(trackEl(el, 'depth-depth'), linegraphClick());

    expect(detail.eventType).toBe('click');
    expect(detail.feature).toMatchObject({
      [series[0].name]: { position: 5, value: 7 },
    });
    expect(detail.feature?.tooltipContent).toContain('<p>5</p>');
    expect(detail.feature?.tooltipContent).toContain('<p>7</p>');
    expect(detail.coords).toEqual([30, 40]);
  });

  it('opens the built-in popover', async () => {
    const el = await mount();
    fire(trackEl(el, 'depth-depth'), linegraphClick());

    const popover = el.querySelector('.protvista-tooltip') as HTMLElement;
    expect(popover.hidden).toBe(false);
    expect(popover.textContent).toContain('Position');
  });

  it('adds nothing when the position has no point', async () => {
    const el = await mount();
    const detail = fire(trackEl(el, 'depth-depth'), {
      ...linegraphClick(),
      highlight: '99:99',
    });
    expect(detail.feature).toBeUndefined();
  });
});

describe('score click on a coloured sequence', () => {
  const SEQUENCE = 'MSEQENCE';
  const FILES = 'https://alphafold.example';
  const PREDICTION = 'https://example.org/prediction.json';
  const ENTRY = 'https://example.org/entry.json';
  const SCORES: ProtvistaViewerConfig = {
    rows: [
      {
        id: 'AF',
        tracks: [
          {
            id: 'conf',
            kind: 'alphafold-confidence',
            data: { url: [PREDICTION, ENTRY] },
          },
        ],
      },
      {
        id: 'AM',
        tracks: [
          {
            id: 'average',
            kind: 'alphamissense-pathogenicity',
            data: { url: [PREDICTION, ENTRY] },
          },
        ],
      },
    ],
  };

  type Scored = El & { _loadData(only?: Set<string>): Promise<void> };
  let csv = '';

  async function mountScores(
    config = SCORES,
    adapters?: El['adapters']
  ): Promise<Scored> {
    const rows = ['M1A,0.05,LBen', 'S2A,0.564,LPath', 'Q4A,0.9,LPath'];
    csv = ['header', ...rows].join('\n');
    const el = document.createElement('protvista-uniprot') as unknown as Scored;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('.csv')) return new Response(csv);
        if (url.endsWith('-confidence_v6.json')) {
          return Response.json({
            confidenceScore: [30, 60, 80, 90],
            confidenceCategory: ['D', 'L', 'M', 'H'],
          });
        }
        if (url === PREDICTION) {
          return Response.json([
            {
              sequence: SEQUENCE,
              cifUrl: `${FILES}/AF-P05067-F1-model_v6.cif`,
              amAnnotationsUrl: `${FILES}/am.csv`,
            },
          ]);
        }
        return Response.json({
          sequence: { sequence: SEQUENCE },
          // Nothing else says the entry has data to show.
          features: [{ type: 'DOMAIN', start: 1, end: 5 }],
        });
      })
    );
    el.accession = 'P05067';
    el.noPersistLayout = true;
    if (adapters) el.adapters = adapters;
    el.viewerConfig = config;
    document.body.append(el);
    appended.push(el);
    await vi.waitFor(() => {
      for (const key of ['AF', 'AM']) {
        expect(trackEl(el, key)).not.toBeNull();
        expect(el.data[key]).toBeTypeOf('string');
      }
    });
    return el;
  }

  /** What nightingale-colored-sequence sends for a click on a residue. */
  const residueClick = (el: El, key: string, position: number) => ({
    eventType: 'click',
    feature: {
      start: position,
      end: position,
      aa: (el.data[key] as string)[position - 1],
      value: 0,
      color: '#000',
    },
    coords: [10, 20],
  });

  it('adds the AlphaFold score, and names its band in a tooltip', async () => {
    const el = await mountScores();
    const sent = residueClick(el, 'AF', 4);

    const detail = fire(trackEl(el, 'AF'), { ...sent });

    expect(detail.feature).toEqual({
      ...sent.feature,
      score: 90,
      tooltipContent:
        '<h5>Position</h5><p>4</p><h5>pLDDT</h5><p>90 (Very high)</p>',
    });
    // The component's own datum is left as it was.
    expect(sent.feature).not.toHaveProperty('score');
    const popover = el.querySelector('.protvista-tooltip') as HTMLElement;
    expect(popover.hidden).toBe(false);
    expect(popover.textContent).toContain('90 (Very high)');
  });

  it('adds the AlphaMissense average and class, collapsed and expanded', async () => {
    const el = await mountScores();
    const expected = {
      score: 0.564,
      tooltipContent:
        '<h5>Position</h5><p>2</p>' +
        '<h5>Pathogenicity score</h5><p>0.564 (Uncertain)</p>',
    };
    expect(
      fire(trackEl(el, 'AM'), residueClick(el, 'AM', 2)).feature
    ).toMatchObject(expected);

    el.openGroups = ['AM'];
    await vi.waitFor(() =>
      expect(trackEl(el, 'AM-average')).not.toBeNull()
    );
    expect(
      fire(trackEl(el, 'AM-average'), residueClick(el, 'AM', 2)).feature
    ).toMatchObject(expected);
  });

  it('adds nothing for a residue with no score, or for a hover', async () => {
    const el = await mountScores();
    const noScore = residueClick(el, 'AM', 3);
    expect(noScore.feature.aa).toBe('-');
    expect(fire(trackEl(el, 'AM'), noScore).feature).toBe(noScore.feature);

    const hover = { ...residueClick(el, 'AM', 2), eventType: 'mouseover' };
    expect(fire(trackEl(el, 'AM'), hover).feature).toBe(hover.feature);
  });

  it("adds nothing to a host adapter's string, whose scores are unknown", async () => {
    const own = {
      id: 'own',
      kind: 'alphafold-confidence',
      data: { url: PREDICTION, adapter: 'own-confidence' },
    } as const;
    const el = await mountScores(
      { rows: [own, ...SCORES.rows!] },
      { 'own-confidence': () => 'HMLD' }
    );
    const click = residueClick(el, 'own-own', 1);
    expect(fire(trackEl(el, 'own-own'), click).feature).toBe(click.feature);
  });

  it('uses the new scores after a reload, and none for a residue that lost its own', async () => {
    const el = await mountScores();
    const score = () =>
      fire(trackEl(el, 'AM'), residueClick(el, 'AM', 1)).feature?.score;
    expect(score()).toBe(0.05);

    csv = 'header\nM1A,0.2,LBen';
    await el._loadData(new Set(['AM-average']));
    expect(score()).toBe(0.2);
    // The track that was not reloaded keeps its own.
    expect(
      fire(trackEl(el, 'AF'), residueClick(el, 'AF', 1)).feature?.score
    ).toBe(30);

    csv = 'header\nS2A,0.2,LBen';
    await el._loadData(new Set(['AM-average']));
    expect(score()).toBeUndefined();
  });
});

describe('adapters property', () => {
  // `adapters={{ name: (raw) => … }}` in React hands the element a new
  // function on every render.
  it('takes new functions under the same names on every set', () => {
    const el = document.createElement('protvista-uniprot') as unknown as El;
    el.adapters = {
      'my-adapter': () => [],
      'uniprot-proteomics-json': () => [],
    };
    const next = {
      'my-adapter': () => [],
      'uniprot-proteomics-json': () => [],
    };
    expect(() => {
      el.adapters = next;
    }).not.toThrow();
    expect(el.adapters).toBe(next);
  });

  it('leaves the element unchanged when an entry collides', () => {
    const el = document.createElement('protvista-uniprot') as unknown as El & {
      registerAdapter(name: string, fn: () => unknown): void;
    };
    el.registerAdapter('taken', () => []);
    const first = { 'my-adapter': () => [] };
    el.adapters = first;
    expect(() => {
      el.adapters = { 'my-adapter': () => [], taken: () => [] };
    }).toThrow();
    expect(el.adapters).toBe(first);
  });
});
