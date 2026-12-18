/**
 * The AlphaFold and AlphaMissense groups of `src/default-config.yaml`, on a
 * made-up ten-residue protein whose responses are answered by a `fetch` stub.
 * A spec that imports this must replace the stubs of the Nightingale packages
 * it needs with the real modules (`vi.mock(…, (real) => real())`) itself.
 */
import { vi } from 'vitest';

import '../protvista-uniprot.js';
import { CSS_PREFIX } from '../styles/css-prefix.js';
import { track } from './mount.js';

const SEQUENCE = 'MAKVLTGHWE';
const FILES = 'https://alphafold.example/files';

/** Average pathogenicity by residue, one score in each of the adapter's eight
 *  ranges. Residue 9 has none, and residue 10's rounds across a class limit. */
export const PATHOGENICITY: ReadonlyArray<number | undefined> = [
  0.05,
  0.15,
  0.3,
  0.4,
  0.5,
  0.6,
  0.8,
  0.9,
  undefined,
  0.3399,
];

const RESPONSES: Record<string, () => Response> = {
  // The viewer asks for the entry itself here too, for the sequence.
  '/proteins/api/proteins/P00000': () =>
    Response.json({ accession: 'P00000', sequence: { sequence: SEQUENCE } }),
  '/features': () =>
    Response.json({
      accession: 'P00000',
      sequence: SEQUENCE,
      features: [{ type: 'CHAIN', begin: '1', end: '10' }],
    }),
  '/prediction': () =>
    Response.json([
      {
        sequence: SEQUENCE,
        cifUrl: `${FILES}/AF-P00000-F1-model_v6.cif`,
        amAnnotationsUrl: `${FILES}/am.csv`,
      },
    ]),
  '/files/AF-P00000-F1-confidence_v6.json': () =>
    Response.json({
      residueNumber: [...SEQUENCE].map((_, i) => i + 1),
      confidenceScore: [30, 49.88, 50, 69.96, 70, 80, 89.96, 90, 95, 98.5],
      confidenceCategory: [...'DDLLMMMHHH'],
    }),
  '/files/am.csv': () =>
    new Response(
      [
        'protein_variant,am_pathogenicity,am_class',
        ...PATHOGENICITY.flatMap((score, i) =>
          score === undefined ? [] : [`${SEQUENCE[i]}${i + 1}C,${score},Amb`]
        ),
      ].join('\n')
    ),
};

const HOST = 'https://api.example';
const source = [
  `${HOST}/prediction`,
  'https://www.ebi.ac.uk/proteins/api/proteins/P00000',
];
const group = (id: string, theme: string, tracks: unknown[]) => ({
  id,
  label: id,
  rendering: { colorScale: { theme } },
  tracks,
});

const CONFIG = {
  accession: 'P00000',
  rows: [
    {
      id: 'chain',
      label: 'Chain',
      kind: 'features',
      data: { url: `${HOST}/features`, adapter: 'uniprot-features-json' },
    },
    group('AF', 'alphafold-ramp', [
      {
        id: 'confidence',
        label: 'Confidence',
        kind: 'alphafold-confidence',
        data: { url: source },
      },
    ]),
    group('AM', 'alphamissense-ramp', [
      {
        id: 'average',
        label: 'Average',
        kind: 'alphamissense-pathogenicity',
        data: { url: source },
      },
      {
        id: 'heatmap',
        label: 'Heatmap',
        kind: 'alphamissense-heatmap',
        detailOnly: true,
        data: { url: source },
      },
    ]),
  ],
};

export type ScoreViewer = HTMLElement & {
  viewerConfig?: unknown;
  noPersistLayout?: boolean;
  updateComplete: Promise<unknown>;
};

/** The element that draws a track (`AM-average`) or collapsed group (`AM`). */
export const trackElement = (viewer: ScoreViewer, key: string) =>
  viewer.querySelector<HTMLElement>(`#${CSS_PREFIX}-track-${key}`);

/** A residue's rect in a coloured sequence, once the track has drawn it. */
export const residue = (
  viewer: ScoreViewer,
  key: string,
  position: number
): Promise<SVGRectElement> =>
  vi.waitFor(
    () => {
      const rect = trackElement(viewer, key)?.querySelector<SVGRectElement>(
        `rect.base_bg[data-pos="${position}"]`
      );
      if (!rect) throw new Error(`${key}: residue ${position} not drawn yet`);
      return rect;
    },
    { timeout: 10000 }
  );

export const expandGroup = (viewer: ScoreViewer, id: string): void =>
  viewer.querySelector<HTMLElement>(`[data-group-toggle="${id}"]`)!.click();

/** Mount the viewer with both groups collapsed, and wait for them to draw. */
export async function mountScoreViewer(): Promise<ScoreViewer> {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const respond = RESPONSES[new URL(String(input)).pathname];
      return respond?.() ?? new Response('Not Found', { status: 404 });
    })
  );
  const viewer = document.createElement(
    'protvista-uniprot'
  ) as unknown as ScoreViewer;
  viewer.noPersistLayout = true;
  viewer.viewerConfig = CONFIG;
  track(viewer);
  await residue(viewer, 'AF', 10);
  await residue(viewer, 'AM', 10);
  return viewer;
}
