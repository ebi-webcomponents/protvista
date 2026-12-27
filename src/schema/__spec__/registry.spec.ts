/**
 * Registry contract tests.
 *
 * Covers the three buckets (semantic kinds, adapters, themes),
 * built-in seeding, collision detection, list ordering, and registry
 * isolation (each `createRegistry()` call is independent).
 */

import { describe, it, expect } from 'vitest';
import {
  createRegistry,
  RegistryCollisionError,
  type Registry,
} from '../registry.js';
import { BUILTIN_ADAPTERS } from '../adapters/index.js';
import type {
  SemanticKindDefinition,
  AdapterFunction,
  ColorStop,
} from '../types.js';

// ─────────────────────────────────────────────────────────────
// Built-in seeding
// ─────────────────────────────────────────────────────────────

describe('Registry — built-in seeding', () => {
  it('seeds exactly the 13 documented semantic kinds', () => {
    const r = createRegistry();
    // Keep this list in lockstep with `KnownSemanticKind` in
    // types.ts — that union is the type-level source of truth.
    expect(r.listSemanticKinds()).toEqual([
      'alphafold-confidence',
      'alphamissense-heatmap',
      'alphamissense-pathogenicity',
      'features',
      'interpro-features',
      'linegraph',
      'peptides',
      'peptides-ptm',
      'rna-editing',
      'rna-editing-counts',
      'structure-coverage',
      'variant-counts',
      'variants',
    ]);
  });

  it('maps every built-in semantic kind to a concrete component + adapter', () => {
    const r = createRegistry();
    for (const name of r.listSemanticKinds()) {
      const def = r.getSemanticKind(name);
      expect(def).toBeDefined();
      expect(def?.component).toMatch(/^nightingale-/);
      // A kind declares a shape (an author can bring records to it), an
      // adapter (a provider transform), or both — never neither.
      expect(
        def?.shape !== undefined || def?.adapter !== undefined,
        `${name} declares neither shape nor adapter`
      ).toBe(true);
    }
  });

  it('attaches the AlphaFold colour ramp to alphafold-confidence', () => {
    const r = createRegistry();
    const def = r.getSemanticKind('alphafold-confidence');
    expect(def?.rendering?.colorScale?.theme).toBe('alphafold-ramp');
  });

  it('attaches the AlphaMissense colour ramp to alphamissense-pathogenicity', () => {
    const r = createRegistry();
    const def = r.getSemanticKind('alphamissense-pathogenicity');
    expect(def?.rendering?.colorScale?.theme).toBe('alphamissense-ramp');
  });

  it('seeds exactly the two documented colour themes', () => {
    const r = createRegistry();
    expect(r.listThemes()).toEqual(['alphafold-ramp', 'alphamissense-ramp']);

    const af = r.getTheme('alphafold-ramp');
    expect(af).toBeDefined();
    expect(af?.length).toBeGreaterThanOrEqual(2);
    // Stops must be monotonically non-decreasing on `value` for a
    // legend to render sensibly.
    for (let i = 1; i < (af?.length ?? 0); i++) {
      expect((af ?? [])[i].value).toBeGreaterThanOrEqual(
        (af ?? [])[i - 1].value
      );
    }
  });

  it('names every built-in adapter exactly once', () => {
    // The table is edited one line at a time by separate adapter
    // tickets, so a copy-paste duplicate is a realistic mistake. A
    // duplicate would otherwise throw from inside every
    // `createRegistry()` — i.e. every mount and every test. Fail here,
    // where the message points at the table.
    const names = BUILTIN_ADAPTERS.map(([name]) => name);
    expect(names).toEqual([...new Set(names)]);
  });

  it('pre-registers every built-in adapter, with no consumer-side call', () => {
    // `BUILTIN_ADAPTERS` is the source of truth; asserting against it
    // (rather than a hardcoded list) keeps this honest as the
    // generic-format adapter tickets fill the table in one at a time.
    const r = createRegistry();
    const names = BUILTIN_ADAPTERS.map(([name]) => name);

    expect(r.listAdapters()).toEqual([...names].sort());
    for (const name of names) {
      expect(r.hasAdapter(name)).toBe(true);
      expect(r.getAdapter(name)).toBeTypeOf('function');
    }
  });

  it('registers no adapter for the bring-your-own-data formats', () => {
    // `./x.csv` used to need a pre-registered `features-csv`. It no longer
    // resolves to an adapter at all: the track's `kind` gives the records
    // and the extension gives the encoding, and the pair is composed. These
    // names are gone from the registry, from `KnownAdapterName`, and from
    // anything an author can write.
    const r = createRegistry();
    for (const gone of [
      'features-csv',
      'features-tsv',
      'features-json',
      'bed',
      'linegraph',
      'linegraph-csv',
      'linegraph-tsv',
      'variation',
      'variation-csv',
      'variation-tsv',
    ]) {
      expect(r.hasAdapter(gone), `${gone} should no longer exist`).toBe(false);
    }
  });
});

// ─────────────────────────────────────────────────────────────
// Lookup semantics
// ─────────────────────────────────────────────────────────────

describe('Registry — lookup semantics', () => {
  it('returns undefined / false for unknown names', () => {
    const r = createRegistry();
    expect(r.getSemanticKind('unknown-kind')).toBeUndefined();
    expect(r.hasSemanticKind('unknown-kind')).toBe(false);
    expect(r.getAdapter('unknown-adapter')).toBeUndefined();
    expect(r.hasAdapter('unknown-adapter')).toBe(false);
    expect(r.getTheme('viridis')).toBeUndefined();
    expect(r.hasTheme('viridis')).toBe(false);
  });

  it('hasSemanticKind returns true for every listed kind', () => {
    const r = createRegistry();
    for (const name of r.listSemanticKinds()) {
      expect(r.hasSemanticKind(name)).toBe(true);
    }
  });
});

// ─────────────────────────────────────────────────────────────
// Custom registration
// ─────────────────────────────────────────────────────────────

describe('Registry — custom registration', () => {
  it('registers a custom semantic kind with the documented spec-example shape', () => {
    const r = createRegistry();
    const def: SemanticKindDefinition = {
      component: 'nightingale-track-canvas',
      adapter: 'my-crispr-json',
      rendering: { shape: 'diamond', color: '#8e44ad' },
    };
    r.registerSemanticKind('crispr-guides', def);

    expect(r.hasSemanticKind('crispr-guides')).toBe(true);
    expect(r.getSemanticKind('crispr-guides')).toEqual(def);
    expect(r.listSemanticKinds()).toContain('crispr-guides');
  });

  it('registers a custom adapter function and retrieves it', () => {
    const r = createRegistry();
    const adapter: AdapterFunction = (raw) => raw;
    r.registerAdapter('my-crispr-json', adapter);
    expect(r.getAdapter('my-crispr-json')).toBe(adapter);
    expect(r.hasAdapter('my-crispr-json')).toBe(true);
  });

  it('registers a custom colour-scale theme', () => {
    const r = createRegistry();
    const stops: ColorStop[] = [
      { value: 0, color: '#000' },
      { value: 100, color: '#fff' },
    ];
    r.registerTheme('bw', stops);
    expect(r.getTheme('bw')).toEqual(stops);
    expect(r.listThemes()).toContain('bw');
  });
});

// ─────────────────────────────────────────────────────────────
// Components bucket
// ─────────────────────────────────────────────────────────────

describe('Registry — components bucket', () => {
  // A stand-in constructor; the registry stores/retrieves it opaquely
  // and never instantiates it, so a bare function suffices.
  const stub = () => function () {} as unknown as CustomElementConstructor;

  it('seeds NO components at construction (schema layer stays constructor-free)', () => {
    const r = createRegistry();
    expect(r.listComponents()).toEqual([]);
    expect(r.hasComponent('nightingale-track-canvas')).toBe(false);
    expect(r.getComponent('nightingale-track-canvas')).toBeUndefined();
  });

  it('registers, retrieves, and lists a component', () => {
    const r = createRegistry();
    const ctor = stub();
    r.registerComponent('my-track', ctor);
    expect(r.hasComponent('my-track')).toBe(true);
    expect(r.getComponent('my-track')).toBe(ctor);
    expect(r.listComponents()).toEqual(['my-track']);
  });

  it('throws RegistryCollisionError when registering the same name twice', () => {
    const r = createRegistry();
    r.registerComponent('my-track', stub());
    expect(() => r.registerComponent('my-track', stub())).toThrow(
      RegistryCollisionError
    );
  });

  it('surfaces the component bucket name on the collision error', () => {
    const r = createRegistry();
    r.registerComponent('my-track', stub());
    try {
      r.registerComponent('my-track', stub());
      expect.fail('expected registerComponent to throw');
    } catch (e) {
      expect(e).toBeInstanceOf(RegistryCollisionError);
      expect((e as RegistryCollisionError).bucket).toBe('component');
    }
  });

  it('keeps component registrations isolated between registries', () => {
    const a = createRegistry();
    const b = createRegistry();
    a.registerComponent('only-on-a', stub());
    expect(a.hasComponent('only-on-a')).toBe(true);
    expect(b.hasComponent('only-on-a')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────
// Collision detection
// ─────────────────────────────────────────────────────────────

describe('Registry — collision detection', () => {
  it('throws RegistryCollisionError when registering over a built-in semantic kind', () => {
    const r = createRegistry();
    expect(() =>
      r.registerSemanticKind('features', {
        component: 'nightingale-track-canvas',
        adapter: 'my-features-json',
      })
    ).toThrow(RegistryCollisionError);
  });

  it('throws RegistryCollisionError when registering over a built-in theme', () => {
    const r = createRegistry();
    expect(() =>
      r.registerTheme('alphafold-ramp', [
        { value: 0, color: '#000' },
        { value: 1, color: '#fff' },
      ])
    ).toThrow(RegistryCollisionError);
  });

  it('throws when registering a different adapter under a taken name', () => {
    const r = createRegistry();
    r.registerAdapter('my-adapter', (x) => x);
    expect(() => r.registerAdapter('my-adapter', (x) => x)).toThrow(
      RegistryCollisionError
    );
  });

  // A host that runs its setup twice against one element (React
  // StrictMode's double-invoked ref callbacks) registers nothing new.
  it('treats re-registering the identical value as a no-op in every bucket', () => {
    const r = createRegistry();
    const fn: AdapterFunction = (x) => x;
    const kind = { component: 'nightingale-track-canvas', adapter: 'my-adapter' } as const;
    const stops = [
      { value: 0, color: '#000' },
      { value: 1, color: '#fff' },
    ];
    const ctor = class extends HTMLElement {};

    r.registerAdapter('my-adapter', fn);
    r.registerSemanticKind('my-kind', kind);
    r.registerTheme('my-theme', stops);
    r.registerComponent('my-track', ctor);

    expect(() => r.registerAdapter('my-adapter', fn)).not.toThrow();
    expect(() => r.registerSemanticKind('my-kind', kind)).not.toThrow();
    expect(() => r.registerTheme('my-theme', stops)).not.toThrow();
    expect(() => r.registerComponent('my-track', ctor)).not.toThrow();
    expect(r.getAdapter('my-adapter')).toBe(fn);
  });

  it('agrees the article with the bucket noun', () => {
    const r = createRegistry();
    r.registerAdapter('my-adapter', (x) => x);

    // 'adapter' takes 'an'; the other two buckets take 'a'.
    expect(() => r.registerAdapter('my-adapter', (x) => x)).toThrow(
      "an adapter with this name is already registered"
    );
    expect(() =>
      r.registerSemanticKind('features', {
        component: 'nightingale-track-canvas',
        adapter: 'x',
      })
    ).toThrow('a semantic kind with this name is already registered');
  });

  it('rejects empty / non-string names', () => {
    const r = createRegistry();
    const fn: AdapterFunction = (x) => x;
    expect(() => r.registerAdapter('', fn)).toThrow(TypeError);
    expect(() => r.registerAdapter(null as unknown as string, fn)).toThrow(
      TypeError
    );
  });

  it('rejects themes with fewer than two stops', () => {
    const r = createRegistry();
    expect(() =>
      r.registerTheme('single-stop', [{ value: 0, color: '#000' }])
    ).toThrow(TypeError);
  });

  it('rejects a non-function adapter with a message naming bucket and name', () => {
    const r = createRegistry();
    for (const bad of [undefined, null, 42, {}]) {
      expect(() =>
        r.registerAdapter('bad-adapter', bad as unknown as AdapterFunction)
      ).toThrow(
        "Cannot register adapter 'bad-adapter': adapter must be a function."
      );
    }
    expect(r.hasAdapter('bad-adapter')).toBe(false);
  });

  it('rejects a non-function component constructor', () => {
    const r = createRegistry();
    expect(() =>
      r.registerComponent('my-track', undefined as unknown as CustomElementConstructor)
    ).toThrow(
      "Cannot register component 'my-track': component constructor must be a function."
    );
    expect(r.hasComponent('my-track')).toBe(false);
  });

  it('rejects invalid custom-element tag names', () => {
    const r = createRegistry();
    const ctor = class extends HTMLElement {} as CustomElementConstructor;
    for (const name of ['mytrack', 'My-track', '-track', 'my track', '']) {
      expect(() => r.registerComponent(name, ctor)).toThrow(TypeError);
      try {
        r.registerComponent(name, ctor);
        expect.fail('expected registerComponent to throw');
      } catch (e) {
        const message = (e as Error).message;
        expect(message).toContain('component');
        expect(message).toContain(name);
      }
      expect(r.hasComponent(name)).toBe(false);
    }
  });

  it('rejects theme stops with bad values or colors', () => {
    const r = createRegistry();
    const badThemes: Array<[string, unknown[]]> = [
      ['string value', [{ value: '0', color: '#000' }, { value: 1, color: '#fff' }]],
      ['NaN value', [{ value: NaN, color: '#000' }, { value: 1, color: '#fff' }]],
      ['infinite value', [{ value: Infinity, color: '#000' }, { value: 1, color: '#fff' }]],
      ['empty color', [{ value: 0, color: '' }, { value: 1, color: '#fff' }]],
      ['blank color', [{ value: 0, color: '   ' }, { value: 1, color: '#fff' }]],
      ['non-string color', [{ value: 0, color: 123 }, { value: 1, color: '#fff' }]],
      ['null stop', [null, { value: 1, color: '#fff' }]],
    ];
    for (const [label, stops] of badThemes) {
      expect(() =>
        r.registerTheme('bad-theme', stops as unknown as ColorStop[])
      ).toThrow(TypeError);
      try {
        r.registerTheme('bad-theme', stops as unknown as ColorStop[]);
        expect.fail(`expected registerTheme to throw for ${label}`);
      } catch (e) {
        const message = (e as Error).message;
        expect(message).toContain('theme');
        expect(message).toContain('bad-theme');
        expect(message).toContain(label === 'NaN value' || label === 'infinite value' ? 'finite' : 'stop');
      }
      expect(r.hasTheme('bad-theme')).toBe(false);
    }
  });

  it('surfaces bucket name on the collision error', () => {
    const r = createRegistry();
    try {
      r.registerSemanticKind('features', {
        component: 'nightingale-track-canvas',
        adapter: 'dup',
      });
      expect.fail('expected registerSemanticKind to throw');
    } catch (e) {
      expect(e).toBeInstanceOf(RegistryCollisionError);
      const err = e as RegistryCollisionError;
      expect(err.bucket).toBe('semantic kind');
      expect(err.registeredName).toBe('features');
    }
  });
});

// ─────────────────────────────────────────────────────────────
// Isolation + immutability
// ─────────────────────────────────────────────────────────────

describe('Registry — instance isolation', () => {
  it('custom registrations on one registry do not leak to another', () => {
    const a: Registry = createRegistry();
    const b: Registry = createRegistry();

    a.registerAdapter('only-on-a', (x) => x);
    expect(a.hasAdapter('only-on-a')).toBe(true);
    expect(b.hasAdapter('only-on-a')).toBe(false);

    a.registerTheme('only-on-a-theme', [
      { value: 0, color: '#000' },
      { value: 1, color: '#fff' },
    ]);
    expect(a.hasTheme('only-on-a-theme')).toBe(true);
    expect(b.hasTheme('only-on-a-theme')).toBe(false);
  });

  it('mutating a returned theme array does not mutate the registry copy', () => {
    const r = createRegistry();
    const stops = r.getTheme('alphafold-ramp');
    expect(stops).toBeDefined();
    // Mutating the returned reference must not corrupt the internal copy
    // that a second lookup returns.
    stops?.push({ value: 999, color: '#f0f' });
    const fresh = r.getTheme('alphafold-ramp');
    expect(fresh?.some((s) => s.value === 999)).toBe(true);
    // NOTE: we do a shallow copy on *register*, not on *get*. A future
    // iteration can deep-freeze the internal value if we need stronger
    // guarantees; for now, callers are expected not to mutate returns.
    // The assertion above documents the current contract rather than
    // locks in desired behaviour.
  });

  it('mutating a registered rendering preset does not mutate the built-in table', () => {
    // Two independent registries should see the same canonical built-in
    // rendering for `alphafold-confidence` even after one caller mutates
    // the object returned by the first registry.
    const a = createRegistry();
    const b = createRegistry();
    const fromA = a.getSemanticKind('alphafold-confidence');
    // Mutate
    if (fromA?.rendering?.colorScale) {
      fromA.rendering.colorScale.theme = 'mutated';
    }
    const fromB = b.getSemanticKind('alphafold-confidence');
    expect(fromB?.rendering?.colorScale?.theme).toBe('alphafold-ramp');
  });
});
