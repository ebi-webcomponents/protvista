/**
 * normalize / expand pipeline contract tests.
 *
 * Covers:
 *   - the three `data:` shorthand shapes (string, single descriptor,
 *     array) resolving to `NormalizedDataSource[]`;
 *   - the string-shorthand resolution table on `TrackConfig.data`
 *     (sources key, http(s) URL);
 *   - kind-based adapter inference and explicit-adapter-wins
 *     precedence;
 *   - `from` defaulting (`inline` when `inlineData` is present,
 *     `url` otherwise);
 *   - source → URL resolution through the root `sources` map,
 *     including dedup parity with the runtime-layer behaviour;
 *   - rendering cascade (defaults → group → kind preset → track)
 *     with the kind preset layered between group and track so
 *     canonical ramps win over group colour but lose to explicit
 *     track overrides;
 *   - group `component` inference from child-track components
 *     (all-same / mixed / empty);
 *   - `titleCaseId` fallback for both group and track labels;
 *   - duplicate group / track id detection with spec-exact error
 *     messages;
 *   - kind resolution with and without a registry (no-registry case
 *     is defensive-best-effort; the validator surfaces the real
 *     error downstream).
 */

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  aggregateTracks,
  normalizeConfig,
  titleCaseId,
  type NormalizedConfig,
} from '../normalize.js';
import { loadConfig } from '../load.js';
import { createRegistry } from '../registry.js';
import type {
  GroupConfig,
  ProtvistaViewerConfig,
  TopLevelEntry,
  TrackConfig,
} from '../types.js';

// ─────────────────────────────────────────────────────────────
// Fixture helpers
// ─────────────────────────────────────────────────────────────

/**
 * Minimal config constructor. Keeps each test's input focused on the
 * field under test and avoids the noise of always spelling out
 * `rows: [...]` with a throw-away track.
 */
function cfg(
  partial: Partial<ProtvistaViewerConfig> & { rows: TopLevelEntry[] }
): ProtvistaViewerConfig {
  return partial;
}

function track(partial: Partial<TrackConfig> & { id: string }): TrackConfig {
  return {
    data: 'features',
    ...partial,
  };
}

// ─────────────────────────────────────────────────────────────
// titleCaseId
// ─────────────────────────────────────────────────────────────

describe('titleCaseId', () => {
  it('title-cases an UPPER_SNAKE_CASE id (spec example)', () => {
    expect(titleCaseId('MOLECULE_PROCESSING')).toBe('Molecule processing');
  });

  it('title-cases a kebab-case id', () => {
    expect(titleCaseId('confidence-score')).toBe('Confidence score');
  });

  it('collapses runs of separators into a single space', () => {
    expect(titleCaseId('A__B--C')).toBe('A b c');
  });

  it('leaves simple lowercase ids as-is except for the first letter', () => {
    expect(titleCaseId('signal')).toBe('Signal');
  });

  it('returns the original id if it trims to empty', () => {
    expect(titleCaseId('_-_')).toBe('_-_');
  });
});

// ─────────────────────────────────────────────────────────────
// Label fallback
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — label fallbacks', () => {
  it('title-cases a group id when label is omitted (spec test)', () => {
    const out = normalizeConfig({
      rows: [{ id: 'MOLECULE_PROCESSING', tracks: [] }],
    });
    expect(out.rows[0].label).toBe('Molecule processing');
  });

  it('preserves an explicit group label', () => {
    const out = normalizeConfig({
      rows: [
        { id: 'MOLECULE_PROCESSING', label: 'Processing', tracks: [] },
      ],
    });
    expect(out.rows[0].label).toBe('Processing');
  });

  it('title-cases a track id when label is omitted', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x/{accession}' },
        rows: [
          { id: 'C', tracks: [track({ id: 'signal-peptide' })] },
        ],
      })
    );
    expect(out.rows[0].tracks[0].label).toBe('Signal peptide');
  });
});

describe('normalizeConfig — theme pass-through', () => {
  it('carries a top-level theme through unchanged', () => {
    const out = normalizeConfig({
      rows: [{ id: 'C', tracks: [] }],
      theme: { labelColor: '#e8f5e9', accentColor: 'green' },
    });
    expect(out.theme).toEqual({ labelColor: '#e8f5e9', accentColor: 'green' });
  });

  it('omits theme when the config declares none', () => {
    const out = normalizeConfig({ rows: [{ id: 'C', tracks: [] }] });
    expect(out.theme).toBeUndefined();
  });
});

describe('normalizeConfig — showWarnings pass-through', () => {
  it('carries author mode through, on or off', () => {
    for (const showWarnings of [true, false]) {
      const out = normalizeConfig({
        rows: [{ id: 'C', tracks: [] }],
        showWarnings,
      });
      expect(out.showWarnings).toBe(showWarnings);
    }
  });

  it('omits it when the config does not set it', () => {
    const out = normalizeConfig({ rows: [{ id: 'C', tracks: [] }] });
    expect('showWarnings' in out).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────
// data shorthand expansion
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — data shorthand expansion', () => {
  it('wraps a single descriptor in an array', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                data: { from: 'url', url: 'https://x' },
              }),
            ],
          },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data;
    expect(Array.isArray(d)).toBe(true);
    expect(d).toHaveLength(1);
    expect(d[0].url).toBe('https://x');
  });

  it('keeps a descriptor array intact (multi-input adapter)', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                data: [
                  { from: 'url', url: 'https://a' },
                  { from: 'url', url: 'https://b' },
                ],
              }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].data).toHaveLength(2);
    expect(out.rows[0].tracks[0].data.map((d) => d.url)).toEqual([
      'https://a',
      'https://b',
    ]);
  });

  it('resolves string shorthand matching a sources key', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://example.com/features/{accession}' },
        rows: [{ id: 'C', tracks: [track({ id: 't', data: 'features' })] }],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('url');
    expect(d.source).toBe('features');
    // Resolution populates `url` alongside `source` so the loader can
    // fetch without consulting the sources map again.
    expect(d.url).toBe('https://example.com/features/{accession}');
  });

  it('resolves string shorthand starting with http(s):// as a literal URL', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          { id: 'C', tracks: [track({ id: 't', data: 'https://x.test/f' })] },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('url');
    expect(d.url).toBe('https://x.test/f');
    expect(d.source).toBeUndefined();
  });

  it('falls back to {from: url, source} for an unresolvable bare string (validator surfaces the error)', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          { id: 'C', tracks: [track({ id: 't', data: 'nonexistent' })] },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('url');
    expect(d.source).toBe('nonexistent');
    expect(d.url).toBeUndefined();
  });

  it('resolves a ./x.csv file path to {from: file, url, feature records read as CSV}', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          { id: 'C', tracks: [track({ id: 't', data: './features.csv' })] },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('file');
    expect(d.url).toBe('./features.csv');
    expect(d.shape).toBe('feature');
    expect(d.format).toBe('csv');
    expect(d.adapter).toBeUndefined();
  });

  it('resolves a ./x.tsv file path to {from: file, url, feature records read as TSV}', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          { id: 'C', tracks: [track({ id: 't', data: '../data/hits.tsv' })] },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('file');
    expect(d.url).toBe('../data/hits.tsv');
    expect(d.shape).toBe('feature');
    expect(d.format).toBe('tsv');
    expect(d.adapter).toBeUndefined();
  });

  it('resolves a ./x.json file path to {from: file, url, feature records read as JSON}', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          { id: 'C', tracks: [track({ id: 't', data: './features.json' })] },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('file');
    expect(d.url).toBe('./features.json');
    expect(d.shape).toBe('feature');
    expect(d.format).toBe('json');
    expect(d.adapter).toBeUndefined();
  });

  it('resolves a ./x.bed file path to {from: file, url, feature records read as BED}', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          { id: 'C', tracks: [track({ id: 't', data: './regions.bed' })] },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('file');
    expect(d.url).toBe('./regions.bed');
    expect(d.shape).toBe('feature');
    expect(d.format).toBe('bed');
    expect(d.adapter).toBeUndefined();
  });

  it('lets an explicit adapter win over file-extension inference', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                data: { from: 'file', url: './features.csv', adapter: 'my-csv' },
              }),
            ],
          },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.adapter).toBe('my-csv');
  });

  it('reads a .csv on a kinded track as that kind’s records', () => {
    // With a registry present, `kind: features` declares the `feature`
    // shape; the `.csv` says how those records are encoded. The file is
    // parsed as CSV rather than fed to the kind's provider adapter, and no
    // adapter name is involved.
    const out = normalizeConfig(
      cfg({
        rows: [
          {
            id: 'C',
            tracks: [
              track({ id: 't', kind: 'features', data: './features.csv' }),
            ],
          },
        ],
      }),
      { registry: createRegistry() }
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('file');
    expect(d.shape).toBe('feature');
    expect(d.format).toBe('csv');
    expect(d.adapter).toBeUndefined();
  });

  it('leaves an unrecognised extension (./x.gff) as a best-effort source key', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          { id: 'C', tracks: [track({ id: 't', data: './notes.gff' })] },
        ],
      })
    );
    const d = out.rows[0].tracks[0].data[0];
    expect(d.from).toBe('url');
    expect(d.source).toBe('./notes.gff');
    expect(d.adapter).toBeUndefined();
  });

});

// ─────────────────────────────────────────────────────────────
// dataTooltip shorthand expansion
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — dataTooltip shorthand expansion', () => {
  it('promotes a bare-string dataTooltip to a Markdoc template spec', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                kind: 'features',
                dataTooltip: '### {% $name %}',
              }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].dataTooltip).toEqual({
      kind: 'markdown',
      template: '### {% $name %}',
    });
  });

  it('passes a fields-form dataTooltip through unchanged', () => {
    const fieldsSpec = {
      kind: 'fields' as const,
      fields: [{ path: 'name', label: 'Name' }],
    };
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                kind: 'features',
                dataTooltip: fieldsSpec,
              }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].dataTooltip).toEqual(fieldsSpec);
  });

  it('passes a markdown-form dataTooltip (with variables) through unchanged', () => {
    const markdownSpec = {
      kind: 'markdown' as const,
      template: '{% $name %}',
      variables: { siteName: 'demo' },
    };
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                kind: 'features',
                dataTooltip: markdownSpec,
              }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].dataTooltip).toEqual(markdownSpec);
  });

  it('omits dataTooltip from the normalized track when absent on input', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          { id: 'C', tracks: [track({ id: 't', kind: 'features' })] },
        ],
      })
    );
    expect(out.rows[0].tracks[0].dataTooltip).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────
// from defaulting
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — from defaulting', () => {
  it("defaults `from` to 'url' when the descriptor has neither `from` nor inlineData", () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({ id: 't', data: { source: 'features' } }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].data[0].from).toBe('url');
  });

  it("defaults `from` to 'inline' when inlineData is present and `from` is omitted", () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          {
            id: 'C',
            tracks: [
              track({ id: 't', data: { inlineData: [{ start: 1, end: 2 }] } }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].data[0].from).toBe('inline');
  });

  it('respects an explicit `from` even when inlineData is present', () => {
    const out = normalizeConfig(
      cfg({
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                data: { from: 'custom', inlineData: [] },
              }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].data[0].from).toBe('custom');
  });
});

// ─────────────────────────────────────────────────────────────
// Adapter inference
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — adapter inference precedence', () => {
  it('explicit adapter wins over kind inference', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                kind: 'features',
                data: {
                  url: 'https://x.test/f',
                  adapter: 'my-custom-adapter',
                },
              }),
            ],
          },
        ],
      }),
      { registry }
    );
    expect(out.rows[0].tracks[0].data[0].adapter).toBe('my-custom-adapter');
  });

  it('prefers the kind canonical adapter for sources-key shorthand', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://api.example.com/features/{accession}' },
        rows: [
          {
            id: 'C',
            tracks: [track({ id: 't', kind: 'features', data: 'features' })],
          },
        ],
      }),
      { registry }
    );
    // The author explicitly said `kind: features`, so they want the
    // UniProt JSON adapter that the kind resolves to. (A sources URL that
    // names a file format resolves to that format's adapter instead — see
    // "per-kind adapter families" below.)
    expect(out.rows[0].tracks[0].data[0].adapter).toBe(
      'uniprot-features-json'
    );
  });

  it('uses the kind canonical adapter when no explicit adapter is set', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://api.example.com/features/{accession}' },
        rows: [
          {
            id: 'C',
            tracks: [track({ id: 't', kind: 'features', data: 'features' })],
          },
        ],
      }),
      { registry }
    );
    expect(out.rows[0].tracks[0].data[0].adapter).toBe(
      'uniprot-features-json'
    );
  });
});

// ─────────────────────────────────────────────────────────────
// Per-kind adapter families
// ─────────────────────────────────────────────────────────────

/**
 * The resolution table in one place. A `kind:` owns adapter selection: the
 * extension picks a member *within* the kind's family (never away from it),
 * and only a track with no `kind` falls back to extension inference. These
 * cases are the whole contract — if one of them flips, an author's payload
 * is being handed to an adapter that cannot parse it.
 */
describe('normalizeConfig — shape and format', () => {
  /**
   * How a source resolved, in one string: `shape/format` when the computed
   * pipeline reads it, or the adapter name when a named transform does.
   * A descriptor carries one mechanism or the other, never both.
   */
  const resolve = (
    track_: Partial<TrackConfig> & { id: string },
    sources: Record<string, string> = {}
  ): string | undefined => {
    const out = normalizeConfig(
      cfg({ sources, rows: [{ id: 'C', tracks: [track(track_)] }] }),
      { registry: createRegistry() }
    );
    const d = out.rows[0].tracks[0].data[0];
    return d.format !== undefined ? `${d.shape}/${d.format}` : d.adapter;
  };

  it.each([
    // The kind fixes the records; the extension says how they are encoded.
    ['features', './hits.csv', 'feature/csv'],
    ['features', './hits.tsv', 'feature/tsv'],
    ['features', './hits.json', 'feature/json'],
    ['features', './regions.bed', 'feature/bed'],
    ['linegraph', './depth.csv', 'point/csv'],
    ['linegraph', './depth.tsv', 'point/tsv'],
    ['linegraph', './depth.json', 'point/json'],
    ['variants', './calls.csv', 'variation/csv'],
    // A kind that declares no shape has no bring-your-own-data path at all,
    // so a file leaves it on its provider adapter — and the validator
    // rejects the pairing. Reinterpreting it as generic features (the old
    // behaviour) hid that behind a second, wrong failure.
    ['alphafold-confidence', './plddt.json', 'alphafold-prediction-json'],
  ])('kind %s + %s → %s', (kind, data, expected) => {
    expect(resolve({ id: 't', kind, data })).toBe(expected);
  });

  it.each([
    ['https://lab.test/hits.csv', 'feature/csv'],
    ['https://lab.test/hits.json', 'feature/json'],
  ])('reads a hosted file %s like a local one → %s', (data, expected) => {
    // The URL/file swap the docs promise: same file, different transport,
    // same reading. A provider endpoint whose URL ends in a known extension
    // is the one thing this misreads — pin `adapter:` there.
    expect(resolve({ id: 't', kind: 'features', data })).toBe(expected);
  });

  it('uses the kind’s own adapter for an extensionless API URL', () => {
    expect(
      resolve({
        id: 't',
        kind: 'features',
        data: 'https://www.ebi.ac.uk/proteins/api/features/{accession}',
      })
    ).toBe('uniprot-features-json');
  });

  it('resolves `source:` before reading the format off the URL', () => {
    // The extension must participate for a sources-keyed descriptor too —
    // otherwise the CSV is fetched as JSON and the track silently empties.
    expect(
      resolve(
        { id: 't', kind: 'linegraph', data: 'depth' },
        { depth: 'https://lab.test/depth.csv' }
      )
    ).toBe('point/csv');
  });

  it('falls back to the feature record only when there is no kind', () => {
    // A kindless track has no shape of its own, and `./x.csv` has always
    // meant the feature record there.
    expect(
      resolve({
        id: 't',
        component: 'nightingale-track-canvas',
        data: './hits.csv',
      })
    ).toBe('feature/csv');
  });

  it('reads an explicit format on a kindless track the same way', () => {
    // `format:` stands in for an extension that isn't there, so a kindless
    // track that honoured `./x.csv` and dropped `format: csv` would disagree
    // with itself about the same file — and the second spelling was silently
    // fetched as JSON.
    expect(
      resolve({
        id: 't',
        component: 'nightingale-track-canvas',
        data: { from: 'url', url: 'https://lab.test/api/feats', format: 'csv' },
      })
    ).toBe('feature/csv');
  });

  it('lets an explicit adapter override the kind family', () => {
    expect(
      resolve({
        id: 't',
        kind: 'linegraph',
        data: { from: 'file', url: './depth.csv', adapter: 'my-parser' },
      })
    ).toBe('my-parser');
  });
});

// ─────────────────────────────────────────────────────────────
// Source → URL resolution (incl. dedupe across tracks)
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — source → url resolution', () => {
  it('deduplicates URLs across tracks sharing the same source key', () => {
    // Two tracks pointing at the same `sources` key should resolve
    // to the same URL string instance — the runtime layer relies on
    // this for cache-key equality.
    const out = normalizeConfig({
      sources: { features: 'https://example.com/features/{accession}' },
      rows: [
        {
          id: 'SITES',
          tracks: [
            { id: 'metal', kind: 'features', filter: 'METAL', data: 'features' },
            { id: 'site', kind: 'features', filter: 'SITE', data: 'features' },
            {
              id: 'binding',
              kind: 'features',
              filter: 'BINDING',
              data: 'features',
            },
          ],
        },
      ],
    });
    const urls = out.rows
      .flatMap((c) => c.tracks)
      .flatMap((t) => t.data)
      .flatMap((d) => (Array.isArray(d.url) ? d.url : [d.url]))
      .filter((u): u is string => Boolean(u));
    expect(new Set(urls).size).toBe(1);
  });

  it('resolves a source array to a URL array', () => {
    const out = normalizeConfig(
      cfg({
        sources: { a: 'https://a', b: 'https://b' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({ id: 't', data: { source: ['a', 'b'] } }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].data[0].url).toEqual([
      'https://a',
      'https://b',
    ]);
  });

  it('leaves `url` untouched when it is already set alongside `source`', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://example.com/features' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                data: { source: 'features', url: 'https://overridden' },
              }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].data[0].url).toBe('https://overridden');
  });
});

// ─────────────────────────────────────────────────────────────
// Rendering cascade
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — rendering cascade', () => {
  it('merges defaults → group → track, with track winning', () => {
    const out = normalizeConfig(
      cfg({
        defaults: {
          rendering: { color: 'red', height: 10, layout: 'non-overlapping' },
        },
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            rendering: { color: 'blue' }, // overrides defaults.color
            tracks: [
              track({
                id: 't',
                rendering: { height: 20 }, // overrides defaults.height
              }),
            ],
          },
        ],
      })
    );
    const r = out.rows[0].tracks[0].rendering;
    expect(r.color).toBe('blue'); // from group
    expect(r.height).toBe(20); // from track
    expect(r.layout).toBe('non-overlapping'); // from defaults
  });

  it('layers a kind preset between group and track', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            rendering: { color: 'red' }, // would cascade to tracks
            tracks: [
              track({ id: 't', kind: 'alphafold-confidence', data: 'features' }),
            ],
          },
        ],
      }),
      { registry }
    );
    // alphafold-confidence kind carries `colorScale.theme: alphafold-ramp`;
    // the group's `color: red` is NOT overridden because the kind
    // preset doesn't touch that field. This proves the merge is
    // field-wise, not whole-object.
    const r = out.rows[0].tracks[0].rendering;
    expect(r.color).toBe('red');
    expect(r.colorScale?.theme).toBe('alphafold-ramp');
  });

  it('track rendering overrides the kind preset', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                kind: 'alphafold-confidence',
                data: 'features',
                rendering: { colorScale: { theme: 'my-custom' } },
              }),
            ],
          },
        ],
      }),
      { registry }
    );
    expect(
      out.rows[0].tracks[0].rendering.colorScale?.theme
    ).toBe('my-custom');
  });

  it('always produces a defined rendering object on each track (even when nothing is set)', () => {
    const out = normalizeConfig(
      cfg({
        rows: [{ id: 'C', tracks: [track({ id: 't' })] }],
      })
    );
    expect(out.rows[0].tracks[0].rendering).toEqual({});
    expect(out.defaults.rendering).toEqual({});
    expect(out.rows[0].rendering).toEqual({});
  });
});

// ─────────────────────────────────────────────────────────────
// Component resolution
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — component resolution', () => {
  it('resolves track component from kind via the registry', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({ id: 't', kind: 'alphafold-confidence', data: 'features' }),
            ],
          },
        ],
      }),
      { registry }
    );
    expect(out.rows[0].tracks[0].component).toBe(
      'nightingale-colored-sequence'
    );
  });

  it('explicit component on track wins over kind resolution', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({
                id: 't',
                kind: 'alphafold-confidence',
                component: 'nightingale-track-canvas',
                data: 'features',
              }),
            ],
          },
        ],
      }),
      { registry }
    );
    expect(out.rows[0].tracks[0].component).toBe(
      'nightingale-track-canvas'
    );
  });

  it('falls back to group component when neither kind nor track.component is set', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            component: 'nightingale-linegraph-track',
            tracks: [track({ id: 't' })],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].component).toBe(
      'nightingale-linegraph-track'
    );
  });

  it('defaults to nightingale-track-canvas when nothing else resolves', () => {
    const out = normalizeConfig(
      cfg({
        rows: [{ id: 'C', tracks: [track({ id: 't' })] }],
      })
    );
    expect(out.rows[0].tracks[0].component).toBe(
      'nightingale-track-canvas'
    );
  });

  it("preserves the track's kind string verbatim for downstream introspection", () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [track({ id: 't', kind: 'features', data: 'features' })],
          },
        ],
      }),
      { registry }
    );
    expect(out.rows[0].tracks[0].kind).toBe('features');
  });
});

// ─────────────────────────────────────────────────────────────
// Group component inference from children
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — group component inference', () => {
  it('uses the shared child component when all tracks agree', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({ id: 't1', kind: 'features' }),
              track({ id: 't2', kind: 'peptides' }),
            ],
          },
        ],
      }),
      { registry }
    );
    // features → nightingale-track-canvas
    // peptides → nightingale-track-canvas
    expect(out.rows[0].component).toBe('nightingale-track-canvas');
  });

  it('falls back to nightingale-track-canvas for a mixed-component group', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [
              track({ id: 't1', kind: 'features' }), // canvas
              track({ id: 't2', kind: 'variants' }), // variation
            ],
          },
        ],
      }),
      { registry }
    );
    expect(out.rows[0].component).toBe('nightingale-track-canvas');
  });

  it('preserves an explicit group component even when children disagree', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            component: 'nightingale-linegraph-track',
            tracks: [
              track({ id: 't1', kind: 'features' }),
              track({ id: 't2', kind: 'variants' }),
            ],
          },
        ],
      }),
      { registry }
    );
    expect(out.rows[0].component).toBe('nightingale-linegraph-track');
  });

  it('picks a default component for a zero-track group', () => {
    // Spec: zero-track groups are skipped at render time with a
    // warning; we still need *some* component so downstream code
    // doesn't crash if it iterates empty groups.
    const out = normalizeConfig(
      cfg({
        rows: [{ id: 'EMPTY', tracks: [] }],
      })
    );
    expect(out.rows[0].component).toBe('nightingale-track-canvas');
  });
});

// ─────────────────────────────────────────────────────────────
// detailOnly — tracks that don't feed the collapsed aggregate
// ─────────────────────────────────────────────────────────────

describe('aggregateTracks', () => {
  type Item = { id: string; detailOnly?: boolean };

  it('keeps the tracks that are not detailOnly, in order', () => {
    const a: Item = { id: 'a' };
    const b: Item = { id: 'b', detailOnly: true };
    const c: Item = { id: 'c', detailOnly: false };
    const d: Item = { id: 'd' };
    expect(aggregateTracks([a, b, c, d])).toEqual([a, c, d]);
  });

  it('returns an empty list when every track is detailOnly', () => {
    expect(aggregateTracks([{ id: 'a', detailOnly: true }])).toEqual([]);
  });
});

describe('normalizeConfig — detailOnly', () => {
  const groupComponent = (
    tracks: TrackConfig[],
    component?: GroupConfig['component']
  ) =>
    normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [{ id: 'G', ...(component ? { component } : {}), tracks }],
      }),
      { registry: createRegistry() }
    ).rows[0].component;

  it('infers the shared component when every track has the same kind', () => {
    expect(
      groupComponent([
        track({ id: 'a', kind: 'linegraph' }),
        track({ id: 'b', kind: 'linegraph' }),
      ])
    ).toBe('nightingale-linegraph-track');
  });

  it('falls back to the canvas track when the kinds are mixed', () => {
    expect(
      groupComponent([
        track({ id: 'a', kind: 'variant-counts' }),
        track({ id: 'b', kind: 'variants' }),
      ])
    ).toBe('nightingale-track-canvas');
  });

  it('ignores a detailOnly track when inferring the component', () => {
    expect(
      groupComponent([
        track({ id: 'a', kind: 'variant-counts' }),
        track({ id: 'b', kind: 'variants', detailOnly: true }),
      ])
    ).toBe('nightingale-linegraph-track');
  });

  it('ignores a detailOnly track even when it comes first', () => {
    expect(
      groupComponent([
        track({ id: 'a', kind: 'alphamissense-heatmap', detailOnly: true }),
        track({ id: 'b', kind: 'alphamissense-pathogenicity' }),
      ])
    ).toBe('nightingale-colored-sequence');
  });

  it('falls back to the canvas track when every track is detailOnly', () => {
    expect(
      groupComponent([
        track({ id: 'a', kind: 'linegraph', detailOnly: true }),
        track({ id: 'b', kind: 'linegraph', detailOnly: true }),
      ])
    ).toBe('nightingale-track-canvas');
  });

  it('lets an explicit group component win over inference', () => {
    expect(
      groupComponent(
        [
          track({ id: 'a', kind: 'variant-counts' }),
          track({ id: 'b', kind: 'variants', detailOnly: true }),
        ],
        'nightingale-track-canvas'
      )
    ).toBe('nightingale-track-canvas');
  });

  it('carries detailOnly onto the normalized track, and omits it when unset', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'G',
            tracks: [
              track({ id: 'a', kind: 'linegraph' }),
              track({ id: 'b', kind: 'linegraph', detailOnly: true }),
            ],
          },
        ],
      }),
      { registry: createRegistry() }
    );
    expect(out.rows[0].tracks[0]).not.toHaveProperty('detailOnly');
    expect(out.rows[0].tracks[1].detailOnly).toBe(true);
  });
});

describe('default-config.yaml — groups that pair a summary with a detail track', () => {
  const loadDefault = async () =>
    loadConfig(
      await readFile(
        resolve(
          dirname(fileURLToPath(import.meta.url)),
          '../../default-config.yaml'
        ),
        'utf8'
      ),
      { registry: createRegistry(), accession: 'P05067' }
    );

  it.each([
    ['VARIATION', 'nightingale-linegraph-track'],
    ['RNA_EDITING', 'nightingale-linegraph-track'],
    ['PREDICTED', 'nightingale-colored-sequence'],
  ])('%s resolves its collapsed view to %s', async (id, component) => {
    const config = await loadDefault();
    const row = config.rows.find((r) => r.id === id);
    expect(row?.component).toBe(component);
  });

  it('colours the Predicted collapsed view with the AlphaFold ramp, and each track with its own', async () => {
    const config = await loadDefault();
    const row = config.rows.find((r) => r.id === 'PREDICTED');
    expect(row?.rendering.colorScale).toEqual({ theme: 'alphafold-ramp' });
    const ramps = Object.fromEntries(
      row!.tracks.map((t) => [t.id, t.rendering.colorScale])
    );
    expect(ramps).toMatchObject({
      alphafold_confidence: { theme: 'alphafold-ramp' },
      alphamissense_pathogenicity: { theme: 'alphamissense-ramp' },
      alphamissense_pathogenicity_heatmap: { theme: 'alphamissense-ramp' },
    });
  });
});

// ─────────────────────────────────────────────────────────────
// Duplicate id detection
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — duplicate id detection', () => {
  it('rejects duplicate top-level ids (spec test)', () => {
    expect(() =>
      normalizeConfig({
        rows: [
          { id: 'DUPED', tracks: [] },
          { id: 'DUPED', tracks: [] },
        ],
      })
    ).toThrow(/Duplicate top-level id 'DUPED'/);
  });

  it('rejects a standalone-track id colliding with a group id', () => {
    expect(() =>
      normalizeConfig({
        sources: { features: 'https://x' },
        rows: [
          { id: 'shared', tracks: [] },
          { id: 'shared', kind: 'features', data: 'features' },
        ],
      })
    ).toThrow(/Duplicate top-level id 'shared'/);
  });

  it('rejects duplicate track ids within a group', () => {
    expect(() =>
      normalizeConfig(
        cfg({
          sources: { features: 'https://x' },
          rows: [
            {
              id: 'C',
              tracks: [track({ id: 't' }), track({ id: 't' })],
            },
          ],
        })
      )
    ).toThrow(/Duplicate track id 't' in group 'C'/);
  });

  it('allows identical track ids across different groups', () => {
    expect(() =>
      normalizeConfig(
        cfg({
          sources: { features: 'https://x' },
          rows: [
            { id: 'A', tracks: [track({ id: 'signal' })] },
            { id: 'B', tracks: [track({ id: 'signal' })] },
          ],
        })
      )
    ).not.toThrow();
  });
});

// ─────────────────────────────────────────────────────────────
// Top-level fields
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — top-level fields', () => {
  it("defaults `version` to '1.0' when omitted", () => {
    const out = normalizeConfig({
      rows: [{ id: 'C', tracks: [] }],
    });
    expect(out.version).toBe('1.0');
  });

  it('preserves accession when set', () => {
    const out = normalizeConfig({
      accession: 'P05067',
      rows: [{ id: 'C', tracks: [] }],
    });
    expect(out.accession).toBe('P05067');
  });

  it('preserves variables when set', () => {
    const out = normalizeConfig({
      variables: { species: 'human', build: 'v2024.12' },
      rows: [{ id: 'C', tracks: [] }],
    });
    expect(out.variables).toEqual({ species: 'human', build: 'v2024.12' });
  });

  it('omits variables when the config has none', () => {
    const out = normalizeConfig({
      rows: [{ id: 'C', tracks: [] }],
    });
    expect('variables' in out).toBe(false);
  });

  it('always produces a sources object (empty when omitted)', () => {
    const out = normalizeConfig({
      rows: [{ id: 'C', tracks: [] }],
    });
    expect(out.sources).toEqual({});
  });

  it('always produces a defaults object with a rendering sub-object', () => {
    const out = normalizeConfig({
      rows: [{ id: 'C', tracks: [] }],
    });
    expect(out.defaults.rendering).toEqual({});
  });
});

// ─────────────────────────────────────────────────────────────
// No-registry behaviour
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — without a registry', () => {
  it("keeps unresolved kinds on tracks rather than throwing", () => {
    // Tests can exercise expansion/inheritance without setting up a
    // registry at all. The validator raises "Unknown semantic
    // kind" later.
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'C',
            tracks: [track({ id: 't', kind: 'features', data: 'features' })],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].kind).toBe('features');
    // Adapter stays undefined because there's no registry to look up
    // the kind's canonical adapter.
    expect(out.rows[0].tracks[0].data[0].adapter).toBeUndefined();
    // Component falls through to the default.
    expect(out.rows[0].tracks[0].component).toBe(
      'nightingale-track-canvas'
    );
  });
});

// ─────────────────────────────────────────────────────────────
// End-to-end shape guarantees
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — output shape guarantees', () => {
  it('produces a fully-populated NormalizedConfig for a canonical input', () => {
    const registry = createRegistry();
    const out: NormalizedConfig = normalizeConfig(
      {
        accession: 'P05067',
        defaults: { rendering: { layout: 'non-overlapping' } },
        sources: { features: 'https://x/{accession}' },
        rows: [
          {
            id: 'DOMAINS',
            tracks: [
              {
                id: 'domain',
                kind: 'features',
                filter: 'DOMAIN',
                data: 'features',
              },
            ],
          },
        ],
      },
      { registry }
    );

    expect(out.version).toBe('1.0');
    expect(out.accession).toBe('P05067');
    expect(out.sources.features).toBe('https://x/{accession}');
    expect(out.defaults.rendering.layout).toBe('non-overlapping');

    const c = out.rows[0];
    expect(c.id).toBe('DOMAINS');
    expect(c.label).toBe('Domains');
    expect(c.component).toBe('nightingale-track-canvas');
    expect(c.rendering.layout).toBe('non-overlapping');

    const t = c.tracks[0];
    expect(t.id).toBe('domain');
    expect(t.label).toBe('Domain');
    expect(t.kind).toBe('features');
    expect(t.component).toBe('nightingale-track-canvas');
    expect(t.filter).toBe('DOMAIN');
    expect(t.rendering.layout).toBe('non-overlapping');

    expect(t.data).toHaveLength(1);
    expect(t.data[0].from).toBe('url');
    expect(t.data[0].source).toBe('features');
    expect(t.data[0].url).toBe('https://x/{accession}');
    expect(t.data[0].adapter).toBe('uniprot-features-json');
  });
});

// ─────────────────────────────────────────────────────────────
// Standalone top-level tracks (wrapped in a synthetic group)
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — standalone top-level tracks', () => {
  it('wraps a standalone track in a synthetic single-track group flagged standalone', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'signal_peptide',
            label: 'Signal peptide',
            kind: 'features',
            filter: 'SIGNAL',
            data: 'features',
          },
        ],
      }),
      { registry }
    );
    expect(out.rows).toHaveLength(1);
    const g = out.rows[0];
    expect(g.standalone).toBe(true);
    // Wrapper mirrors the wrapped track: same id, label === track.label,
    // same resolved component.
    expect(g.id).toBe('signal_peptide');
    expect(g.label).toBe('Signal peptide');
    expect(g.tracks).toHaveLength(1);
    expect(g.label).toBe(g.tracks[0].label);
    expect(g.component).toBe(g.tracks[0].component);
    expect(g.tracks[0].filter).toBe('SIGNAL');
  });

  it('genuine one-track groups are NOT flagged standalone (collapse preserved)', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'DOMAINS',
            tracks: [track({ id: 'domain', kind: 'features', data: 'features' })],
          },
        ],
      })
    );
    expect(out.rows[0].standalone).toBeUndefined();
  });

  it('preserves declaration order across mixed standalone tracks and groups', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          { id: 'signal_peptide', kind: 'features', filter: 'SIGNAL', data: 'features' },
          {
            id: 'DOMAINS',
            tracks: [track({ id: 'domain', kind: 'features', data: 'features' })],
          },
          { id: 'confidence', kind: 'features', data: 'features' },
        ],
      })
    );
    expect(out.rows.map((g) => g.id)).toEqual([
      'signal_peptide',
      'DOMAINS',
      'confidence',
    ]);
    expect(out.rows.map((g) => g.standalone)).toEqual([
      true,
      undefined,
      true,
    ]);
  });

  it('standalone cascade skips the group-rendering layer (defaults → kind → track)', () => {
    const registry = createRegistry();
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        defaults: { rendering: { layout: 'non-overlapping', color: 'red' } },
        rows: [
          { id: 'confidence', kind: 'alphafold-confidence', data: 'features' },
        ],
      }),
      { registry }
    );
    const r = out.rows[0].tracks[0].rendering;
    // Inherited straight from defaults (no group layer to intercept),
    // with the alphafold-confidence kind preset layered on top.
    expect(r.layout).toBe('non-overlapping');
    expect(r.color).toBe('red');
    expect(r.colorScale?.theme).toBe('alphafold-ramp');
    // The synthetic wrapper's own rendering is the defaults layer only.
    expect(out.rows[0].rendering.color).toBe('red');
    expect(out.rows[0].rendering.colorScale).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────
// hidden — authored initial-mount default
// ─────────────────────────────────────────────────────────────

describe('normalizeConfig — hidden default', () => {
  it('carries a group-level hidden through to the NormalizedRow', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'DOMAINS',
            hidden: true,
            tracks: [track({ id: 'domain', kind: 'features', data: 'features' })],
          },
        ],
      })
    );
    expect(out.rows[0].hidden).toBe(true);
  });

  it('carries a track-level hidden through to the NormalizedTrack', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'DOMAINS',
            tracks: [
              track({ id: 'domain', kind: 'features', data: 'features' }),
              track({ id: 'region', kind: 'features', data: 'features', hidden: true }),
            ],
          },
        ],
      })
    );
    expect(out.rows[0].tracks[0].hidden).toBeUndefined();
    expect(out.rows[0].tracks[1].hidden).toBe(true);
  });

  it('mirrors a standalone track hidden onto its synthetic wrapper row and track', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          { id: 'signal_peptide', kind: 'features', data: 'features', hidden: true },
        ],
      })
    );
    expect(out.rows[0].hidden).toBe(true);
    expect(out.rows[0].tracks[0].hidden).toBe(true);
  });

  it('leaves hidden undefined when not authored (visible by default)', () => {
    const out = normalizeConfig(
      cfg({
        sources: { features: 'https://x' },
        rows: [
          {
            id: 'DOMAINS',
            tracks: [track({ id: 'domain', kind: 'features', data: 'features' })],
          },
        ],
      })
    );
    expect(out.rows[0].hidden).toBeUndefined();
    expect(out.rows[0].tracks[0].hidden).toBeUndefined();
  });
});

describe('normalizeConfig — sequence', () => {
  const config: ProtvistaViewerConfig = {
    rows: [
      { id: 'g', tracks: [{ id: 't', kind: 'features', data: './x.csv' }] },
    ],
  };

  it('passes a resolved sequence through', () => {
    const sequence = { residues: 'MKTAYIAKQR', header: 'my construct v2' };
    expect(normalizeConfig(config, { sequence }).sequence).toEqual(sequence);
  });

  it('leaves the key absent when there is none', () => {
    expect('sequence' in normalizeConfig(config)).toBe(false);
  });
});
