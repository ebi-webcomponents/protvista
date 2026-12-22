/**
 * The 3D structure shares the tracks' highlight (#391): it registers with the
 * viewer's `nightingale-manager`, so clearing the highlight clears it there
 * too. `nightingale-structure` is real. Its own AlphaFold lookup is answered
 * with no models, so it draws nothing and Mol* (WebGL, network) never starts.
 */
import { it, expect, vi, afterEach } from 'vitest';
import { userEvent } from 'vitest/browser';

vi.mock('@nightingale-elements/nightingale-manager', (real) => real());
vi.mock('@nightingale-elements/nightingale-navigation', (real) => real());
vi.mock('@nightingale-elements/nightingale-sequence', (real) => real());
vi.mock('@nightingale-elements/nightingale-track-canvas', (real) => real());
vi.mock('@nightingale-elements/nightingale-structure', (real) => real());
vi.mock('../protvista-uniprot-structure', (real) => real());

import '../protvista-uniprot.js';
import { track, unmountAll } from './mount.js';

type Structure = HTMLElement & { highlightedRegion: { segments: unknown[] } };

const SEQUENCE = 'MKTAYIAKQR'.repeat(20);

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

it('clears on the 3D structure with the tracks', async () => {
  const sequence = { value: SEQUENCE, sequence: SEQUENCE, length: 200 };
  const model = {
    modelEntityId: 'AF-P05067-F1',
    chainId: 'A',
    sequence: SEQUENCE,
    sequenceStart: 1,
    sequenceEnd: 200,
  };
  const answers: Array<[string, unknown]> = [
    ['/proteins/api/proteins/', { accession: 'P05067', sequence }],
    ['rest.uniprot.org', { uniProtKBCrossReferences: [], sequence }],
    ['include_complexes', [model]], // the panel's table
    ['/api/prediction/', []], // the 3D viewer's own lookup
    ['3dbeacons', { structures: [] }],
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const answer = answers.find(([part]) => String(input).includes(part));
      return new Response(JSON.stringify(answer?.[1] ?? null), {
        status: answer ? 200 : 404,
      });
    })
  );
  const viewer = document.createElement('protvista-uniprot');
  Object.assign(viewer, {
    noPersistLayout: true,
    viewerConfig: {
      accession: 'P05067',
      rows: [
        {
          id: 'domains',
          kind: 'features',
          data: {
            from: 'inline',
            inlineData: [{ type: 'DOMAIN', start: 20, end: 60 }],
          },
        },
      ],
    },
  });
  track(viewer);
  const [svg, structure] = await vi.waitFor(
    () => {
      const svg = viewer.querySelector('nightingale-track-canvas svg');
      const structure = viewer.querySelector<Structure>(
        'nightingale-structure'
      );
      if (!svg || !structure?.highlightedRegion) throw new Error('not ready');
      return [svg, structure] as const;
    },
    { timeout: 20000 }
  );
  await new Promise((r) => setTimeout(r, 100));
  const { width, height } = svg.getBoundingClientRect();
  const click = (x: number) =>
    userEvent.click(svg, { position: { x: width * x, y: height / 2 } });

  for (const clear of [
    () => click(0.8),
    () => userEvent.keyboard('{Escape}'),
  ]) {
    await click(0.2);
    expect(structure.getAttribute('highlight')).toBe('20:60');
    expect(structure.highlightedRegion.segments).toEqual([
      { start: 20, end: 60 },
    ]);
    await clear();
    expect(structure.hasAttribute('highlight')).toBe(false);
    expect(structure.highlightedRegion.segments).toEqual([]);
  }
});
