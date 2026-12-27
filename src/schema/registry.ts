/**
 * ProtVista runtime registry.
 *
 * The registry is the single source of truth for every name referenced
 * from a config: semantic kinds, adapters, colour-scale themes, and
 * component tag names (name → custom-element constructor).
 * It is consumed by:
 *
 *   - the runtime validator to close the open-string unions
 *     declared in `types.ts` / `schema.json` ("Unknown adapter: <name>.
 *     Did you forget to call registerAdapter()?");
 *   - the loader to resolve semantic kinds into concrete
 *     (component, adapter, rendering) tuples at mount time;
 *   - the escape-hatch runtime API (`registerAdapter`,
 *     `registerSemanticKind`, `registerTheme`, `registerComponent`)
 *     exposed on `<protvista-uniprot>` per `ProtvistaRuntimeAPI`.
 *
 * Design notes:
 *
 *   - Built-in semantic kinds and themes are seeded at construction,
 *     not through the public `register*` methods. User code attempting
 *     to register over one throws — the spec's escape-hatch docstrings
 *     say "must not collide with built-ins" and silent overrides would
 *     make the viewer's behaviour depend on call order.
 *   - Built-in *adapters* are the one exception, because they name a
 *     data source rather than a viewer behaviour: an adopter reading a
 *     different feed needs to swap a provider transform such as
 *     `uniprot-features-json` for theirs. `createRegistry()` seeds them first (via
 *     `registerBuiltinAdapters()`, through the same public
 *     `registerAdapter()` path consumers use, so both share one
 *     namespace), and a consumer registering the same name afterwards
 *     overrides. That override is allowed once: registering a name
 *     that is not a built-in twice still throws, so a consumer
 *     colliding with their own adapter is caught as before. To add a
 *     built-in adapter, see `BUILTIN_ADAPTERS` in `./adapters`.
 *   - Registering the *same* value under a name again is a no-op in
 *     every bucket, not a collision. A host that runs its setup twice
 *     against one element (React StrictMode's double-invoked ref
 *     callbacks) is not registering anything new, so it must not throw;
 *     a *different* value under a taken name still does.
 *   - The built-in semantic kinds reference adapter names that are
 *     themselves registered built-ins — the UniProt/EBI domain adapters
 *     in `BUILTIN_ADAPTERS`. `resolveSemanticKind()` returns the adapter
 *     *name* (a string); the loader resolves that name to a function
 *     through this same registry (`getAdapter`) at fetch time, so config
 *     validation and data loading share one source of truth and can no
 *     longer disagree.
 *   - `createRegistry()` is a factory (not a module-level singleton)
 *     so tests and downstream embedders can instantiate isolated
 *     registries. The `<protvista-uniprot>` element will hold one
 *     per instance.
 *
 * A Vega-Lite-style transform engine (with a transforms bucket
 * here for register/get/has/listTransforms +
 * BUILTIN_TRANSFORM_OPERATORS) is left as future work.
 */

import { BUILTIN_ADAPTERS } from './adapters/index.js';
import type {
  SemanticKindDefinition,
  AdapterFunction,
  ColorStop,
  KnownSemanticKind,
  KnownComponentName,
  KnownAdapterName,
  ShapeName,
} from './types.js';

/** Valid custom-element tag name: lowercase, starts with a letter, contains a hyphen. */
const CUSTOM_ELEMENT_NAME = /^[a-z][.0-9_a-z]*-[-.0-9_a-z]*$/;

// ─────────────────────────────────────────────────────────────
// Public Registry interface
// ─────────────────────────────────────────────────────────────

export interface Registry {
  // ── Semantic kinds ────────────────────────────────────────
  registerSemanticKind(name: string, def: SemanticKindDefinition): void;
  getSemanticKind(name: string): SemanticKindDefinition | undefined;
  hasSemanticKind(name: string): boolean;
  listSemanticKinds(): string[];

  // ── Adapters ──────────────────────────────────────────────
  registerAdapter(name: string, fn: AdapterFunction): void;
  /**
   * Swap the set of adapters one caller owns — `previous`, exactly as it
   * last passed it — for `next`, all or nothing. A name from `previous`
   * may take a new function; a name `next` drops is unregistered, falling
   * back to the built-in it overrode. Any other name follows
   * `registerAdapter`'s rules, and if one of them collides nothing changes.
   */
  replaceAdapters(
    previous: Readonly<Record<string, AdapterFunction>> | undefined,
    next: Readonly<Record<string, AdapterFunction>> | undefined
  ): void;
  getAdapter(name: string): AdapterFunction | undefined;
  hasAdapter(name: string): boolean;
  listAdapters(): string[];

  // ── Themes ────────────────────────────────────────────────
  registerTheme(name: string, stops: ColorStop[]): void;
  getTheme(name: string): ColorStop[] | undefined;
  hasTheme(name: string): boolean;
  listThemes(): string[];

  // ── Components ─────────────────────────────────────────────
  registerComponent(name: string, ctor: CustomElementConstructor): void;
  getComponent(name: string): CustomElementConstructor | undefined;
  hasComponent(name: string): boolean;
  listComponents(): string[];
}

// ─────────────────────────────────────────────────────────────
// Built-in semantic kinds
//
// Each built-in maps a SemanticKind to (component, adapter) plus an
// optional rendering preset. Adapter names follow the spec's
// `<source>-<format>` convention; the loader resolves them to a
// function at fetch time.
// ─────────────────────────────────────────────────────────────

type BuiltinSemanticKindEntry = readonly [
  KnownSemanticKind,
  {
    readonly component: KnownComponentName;
    /** Records a file on this kind must carry; absent = provider feed only. */
    readonly shape?: ShapeName;
    /** Provider transform; absent = the kind renders author records only. */
    readonly adapter?: KnownAdapterName;
    readonly rendering?: SemanticKindDefinition['rendering'];
  },
];

const BUILTIN_SEMANTIC_KINDS: readonly BuiltinSemanticKindEntry[] = [
  [
    'features',
    {
      component: 'nightingale-track-canvas',
      shape: 'feature',
      adapter: 'uniprot-features-json',
    },
  ],
  [
    'interpro-features',
    {
      component: 'nightingale-track-canvas',
      shape: 'feature',
      adapter: 'interpro-entries-json',
    },
  ],
  [
    'variants',
    {
      component: 'nightingale-variation-canvas',
      shape: 'variation',
      adapter: 'uniprot-variation-json',
    },
  ],
  [
    'variant-counts',
    {
      component: 'nightingale-linegraph-track',
      shape: 'point',
      adapter: 'uniprot-variation-counts-json',
    },
  ],
  [
    'rna-editing',
    {
      component: 'nightingale-variation-canvas',
      shape: 'variation',
      adapter: 'uniprot-rna-editing-json',
    },
  ],
  [
    'rna-editing-counts',
    {
      component: 'nightingale-linegraph-track',
      shape: 'point',
      adapter: 'uniprot-rna-editing-counts-json',
    },
  ],
  [
    'peptides',
    {
      component: 'nightingale-track-canvas',
      shape: 'feature',
      adapter: 'uniprot-proteomics-json',
    },
  ],
  [
    'peptides-ptm',
    {
      component: 'nightingale-track-canvas',
      shape: 'feature',
      adapter: 'uniprot-proteomics-ptm-json',
    },
  ],
  [
    'structure-coverage',
    {
      component: 'nightingale-track-canvas',
      shape: 'feature',
      adapter: 'uniprot-proteins-pdb-json',
    },
  ],
  [
    'alphafold-confidence',
    {
      component: 'nightingale-colored-sequence',
      adapter: 'alphafold-prediction-json',
      rendering: { colorScale: { theme: 'alphafold-ramp' } },
    },
  ],
  [
    'alphamissense-pathogenicity',
    {
      component: 'nightingale-colored-sequence',
      adapter: 'alphamissense-average-csv',
      rendering: { colorScale: { theme: 'alphamissense-ramp' } },
    },
  ],
  [
    'alphamissense-heatmap',
    {
      component: 'nightingale-sequence-heatmap',
      adapter: 'alphamissense-full-csv',
      rendering: { colorScale: { theme: 'alphamissense-ramp' } },
    },
  ],
  [
    'linegraph',
    {
      component: 'nightingale-linegraph-track',
      // Shape-only: there is no provider feed for "a graph of your numbers",
      // which is exactly why this kind exists. With no adapter to fall back
      // to, a formatless source is read as this shape's JSON records.
      shape: 'point',
    },
  ],
];

// ─────────────────────────────────────────────────────────────
// Built-in colour themes
//
// Canonical palettes referenced by the
// `alphafold-confidence` / `alphamissense-pathogenicity` /
// `alphamissense-heatmap` semantic kinds. Custom
// themes may be added at runtime via `registerTheme()`.
// Colour-blind and contrast results: docs/accessibility-audit.md.
// ─────────────────────────────────────────────────────────────

const ALPHAFOLD_RAMP: readonly ColorStop[] = [
  { value: 0, color: '#ff7d45', label: 'Very low' },
  { value: 50, color: '#ffdb13', label: 'Low' },
  { value: 70, color: '#65cbf3', label: 'Confident' },
  { value: 90, color: '#0053d6', label: 'Very high' },
];

const ALPHAMISSENSE_RAMP: readonly ColorStop[] = [
  { value: 0, color: '#3457b9', label: 'Benign' },
  { value: 0.5, color: '#d7d7d7', label: 'Ambiguous' },
  { value: 1, color: '#ca1615', label: 'Pathogenic' },
];

const BUILTIN_THEMES: ReadonlyArray<readonly [string, readonly ColorStop[]]> = [
  ['alphafold-ramp', ALPHAFOLD_RAMP],
  ['alphamissense-ramp', ALPHAMISSENSE_RAMP],
];

// ─────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────

/**
 * Thrown when a name is registered twice in the same bucket (semantic
 * kinds, adapters, themes, or components) with a different value.
 * Re-registering the identical value is a no-op. The spec's escape-hatch
 * docstrings require "unique … must not collide with built-ins"; a
 * silent override would make behaviour order-dependent.
 */
/**
 * Thrown when a semantic kind declares neither a `shape` nor an `adapter`.
 *
 * Such a kind can never produce data: there is no provider transform to run,
 * and no record contract a file or inline payload could satisfy. Every config
 * using it would fail in a different place for the same reason, so it is
 * rejected once, at registration, where the mistake actually is. This is a
 * programming error in the registering code — not something an author can
 * cause or fix.
 */
export class InvalidSemanticKindError extends Error {
  public readonly kindName: string;
  constructor(name: string) {
    super(
      `Cannot register semantic kind '${name}': it declares neither 'shape' ` +
        `nor 'adapter', so it can never produce data. Give it a 'shape' (the ` +
        `records an author's file must contain), an 'adapter' (a transform ` +
        `for its provider's feed), or both.`
    );
    this.name = 'InvalidSemanticKindError';
    this.kindName = name;
    Object.setPrototypeOf(this, InvalidSemanticKindError.prototype);
  }
}

function assertKindIsRenderable(
  name: string,
  def: SemanticKindDefinition
): void {
  if (def.shape === undefined && def.adapter === undefined) {
    throw new InvalidSemanticKindError(name);
  }
}

export class RegistryCollisionError extends Error {
  public readonly bucket: string;
  public readonly registeredName: string;
  constructor(bucket: string, name: string) {
    super(
      `Cannot register ${bucket} '${name}': ${
        /^[aeiou]/i.test(bucket) ? 'an' : 'a'
      } ${bucket} with this name is already registered.`
    );
    this.name = 'RegistryCollisionError';
    this.bucket = bucket;
    this.registeredName = name;
    // Maintain prototype chain across transpilation targets so that
    // `error instanceof RegistryCollisionError` works for consumers
    // that down-level this package to ES5.
    Object.setPrototypeOf(this, RegistryCollisionError.prototype);
  }
}

// ─────────────────────────────────────────────────────────────
// Built-in adapters
// ─────────────────────────────────────────────────────────────

/**
 * Register every built-in adapter onto `registry`.
 *
 * Called by `createRegistry()` so the built-ins are present before any
 * config loads. Registration goes through the public
 * `registerAdapter()` — built-ins and consumer adapters share one
 * namespace, and a consumer registering the same name afterwards
 * overrides the built-in.
 *
 * To add a built-in adapter, add a line to `BUILTIN_ADAPTERS` in
 * `./adapters`; this function needs no change.
 *
 * Not idempotent: calling it twice on the same registry re-registers
 * each name, which the second time around burns the built-in's
 * one permitted override.
 *
 * @throws if `BUILTIN_ADAPTERS` names an adapter twice — a library
 *   defect, not a consumer error. See the dedup guard below.
 */
export function registerBuiltinAdapters(registry: Registry): void {
  // Guard the table against itself. Without this, a duplicated row
  // surfaces as a RegistryCollisionError thrown from inside
  // `createRegistry()` — and since every element mount and every test
  // builds a registry, that reads as "the library is broken" rather
  // than "the table has a duplicate line". The table is edited one
  // line at a time by separate adapter tickets, so a copy-paste
  // duplicate is a realistic mistake worth naming precisely.
  const seen = new Set<string>();
  for (const [name] of BUILTIN_ADAPTERS) {
    if (seen.has(name)) {
      throw new Error(
        `BUILTIN_ADAPTERS (src/schema/adapters) registers '${name}' more than ` +
          `once. Each built-in adapter must appear exactly once — remove the ` +
          `duplicate entry.`
      );
    }
    seen.add(name);
  }

  for (const [name, fn] of BUILTIN_ADAPTERS) {
    registry.registerAdapter(name, fn);
  }
}

// ─────────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────────

/**
 * Create a new registry seeded with all documented built-ins.
 *
 * The returned value is the single source of truth for name lookups
 * for one viewer instance. Multiple viewers on the same page can hold
 * independent registries so that custom registrations do not leak
 * between them.
 */
export function createRegistry(): Registry {
  const semanticKinds = new Map<string, SemanticKindDefinition>();
  const adapters = new Map<string, AdapterFunction>();
  const themes = new Map<string, ColorStop[]>();
  // Component tag name → custom-element constructor. Left empty at
  // construction so the schema layer never statically imports the heavy
  // Nightingale / Mol* constructors (keeping `validateConfig` runnable
  // standalone). The element seeds the built-ins from
  // `src/built-in-components.ts` via `registerBuiltinComponents()`, and
  // consumers extend the bucket through the public `registerComponent()`.
  const components = new Map<string, CustomElementConstructor>();

  // Names seeded by `registerBuiltinAdapters()` below. A consumer may
  // register over any of these once; the name is dropped from the set
  // on override so a second registration collides like any other.
  const builtinAdapterNames = new Set<string>();
  // Every built-in's own function, kept so `replaceAdapters` can put one
  // back when the caller that overrode it lets the name go.
  const builtinAdapterFns = new Map<string, AdapterFunction>();
  let seedingBuiltinAdapters = false;

  // Seed built-in semantic kinds. Rendering presets are copied
  // (shallow) so callers mutating the returned def do not mutate the
  // shared built-in table.
  for (const [name, def] of BUILTIN_SEMANTIC_KINDS) {
    semanticKinds.set(name, {
      component: def.component,
      // Both are optional and both are omitted rather than set to
      // `undefined`, so `'shape' in def` stays a usable question and a
      // provider-only kind doesn't look like one with an unset shape.
      ...(def.shape ? { shape: def.shape } : {}),
      ...(def.adapter ? { adapter: def.adapter } : {}),
      ...(def.rendering
        ? { rendering: structuredCloneCompat(def.rendering) }
        : {}),
    });
  }

  // Seed built-in themes (array copy to prevent mutation).
  for (const [name, stops] of BUILTIN_THEMES) {
    themes.set(
      name,
      stops.map((s) => ({ ...s }))
    );
  }

  // Themes are stored as copies, so a repeat registration is recognised
  // by the stops array the caller passed rather than the stored value.
  const themeSources = new Map<string, ColorStop[]>();

  // ── register* helpers with collision detection ─────────────
  function registerInto<T>(
    bucket: string,
    map: Map<string, T>,
    name: string,
    value: T
  ): void {
    if (typeof name !== 'string' || name.length === 0) {
      throw new TypeError(
        `Cannot register ${bucket}: name must be a non-empty string.`
      );
    }
    if (map.has(name)) {
      // Re-registering the same value is a no-op, not a collision.
      if (map.get(name) === value) return;
      throw new RegistryCollisionError(bucket, name);
    }
    map.set(name, value);
  }

  const registry: Registry = {
    // ── Semantic kinds ──────────────────────────────────────
    registerSemanticKind(name, def) {
      assertKindIsRenderable(name, def);
      registerInto('semantic kind', semanticKinds, name, def);
    },
    getSemanticKind(name) {
      return semanticKinds.get(name);
    },
    hasSemanticKind(name) {
      return semanticKinds.has(name);
    },
    listSemanticKinds() {
      return [...semanticKinds.keys()].sort();
    },

    // ── Adapters ────────────────────────────────────────────
    registerAdapter(name, fn) {
      if (typeof fn !== 'function') {
        throw new TypeError(
          `Cannot register adapter '${String(name)}': adapter must be a function.`
        );
      }
      if (seedingBuiltinAdapters) {
        registerInto('adapter', adapters, name, fn);
        builtinAdapterNames.add(name);
        builtinAdapterFns.set(name, fn);
        return;
      }
      // Same function again (including a built-in's own): nothing changes,
      // and a built-in stays overridable.
      if (adapters.get(name) === fn) return;
      if (builtinAdapterNames.has(name)) {
        // Consumer override of a built-in: allowed, and allowed once.
        // Forgetting the built-in status here means a second
        // registration of the same name collides like any other
        // consumer duplicate.
        builtinAdapterNames.delete(name);
        adapters.set(name, fn);
        return;
      }
      registerInto('adapter', adapters, name, fn);
    },
    replaceAdapters(previous, next) {
      // The caller owns the names it registered that still hold its
      // function.
      const owned = new Set(
        Object.entries(previous ?? {})
          .filter(([name, fn]) => adapters.get(name) === fn)
          .map(([name]) => name)
      );
      const entries = Object.entries(next ?? {});
      const kept = new Set(entries.map(([name]) => name));
      // Check every entry before touching the map, so a collision part-way
      // through leaves the registry as it was.
      for (const [name, fn] of entries) {
        if (name.length === 0) {
          throw new TypeError(
            'Cannot register adapter: name must be a non-empty string.'
          );
        }
        if (
          adapters.has(name) &&
          adapters.get(name) !== fn &&
          !owned.has(name) &&
          !builtinAdapterNames.has(name)
        ) {
          throw new RegistryCollisionError('adapter', name);
        }
      }
      for (const name of owned) {
        if (kept.has(name)) continue;
        const builtin = builtinAdapterFns.get(name);
        if (builtin) {
          // Back to the built-in, overridable once more.
          adapters.set(name, builtin);
          builtinAdapterNames.add(name);
        } else {
          adapters.delete(name);
        }
      }
      for (const [name, fn] of entries) {
        if (owned.has(name)) adapters.set(name, fn);
        else registry.registerAdapter(name, fn);
      }
    },
    getAdapter(name) {
      return adapters.get(name);
    },
    hasAdapter(name) {
      return adapters.has(name);
    },
    listAdapters() {
      return [...adapters.keys()].sort();
    },

    // ── Themes ──────────────────────────────────────────────
    registerTheme(name, stops) {
      if (!Array.isArray(stops) || stops.length < 2) {
        throw new TypeError(
          `Cannot register theme '${name}': stops must be an array of at least 2 ColorStop entries.`
        );
      }
      for (const [i, stop] of stops.entries()) {
        const value = stop?.value;
        const color = stop?.color;
        if (
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          typeof color !== 'string' ||
          color.trim().length === 0
        ) {
          throw new TypeError(
            `Cannot register theme '${String(name)}': stop ${i} must have a finite numeric value and a non-empty color.`
          );
        }
      }
      if (themeSources.get(name) === stops) return;
      registerInto(
        'theme',
        themes,
        name,
        stops.map((s) => ({ ...s }))
      );
      themeSources.set(name, stops);
    },
    getTheme(name) {
      return themes.get(name);
    },
    hasTheme(name) {
      return themes.has(name);
    },
    listThemes() {
      return [...themes.keys()].sort();
    },

    // ── Components ──────────────────────────────────────────
    registerComponent(name, ctor) {
      if (typeof ctor !== 'function') {
        throw new TypeError(
          `Cannot register component '${String(name)}': component constructor must be a function.`
        );
      }
      if (typeof name !== 'string' || !CUSTOM_ELEMENT_NAME.test(name)) {
        throw new TypeError(
          `Cannot register component '${String(name)}': tag must be a valid custom-element name (lowercase, contains a hyphen).`
        );
      }
      registerInto('component', components, name, ctor);
    },
    getComponent(name) {
      return components.get(name);
    },
    hasComponent(name) {
      return components.has(name);
    },
    listComponents() {
      return [...components.keys()].sort();
    },
  };

  // Seed built-in adapters through the public path, exactly once, so a
  // config that names one loads without consumer-side registration.
  // The flag marks the names as overridable; it is safe because
  // `registerBuiltinAdapters` is synchronous.
  seedingBuiltinAdapters = true;
  try {
    registerBuiltinAdapters(registry);
  } finally {
    seedingBuiltinAdapters = false;
  }

  return registry;
}

// ─────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────

/**
 * `structuredClone` was added to jsdom late; fall back to JSON for
 * the small, plain-data rendering presets we seed with. The fallback
 * is fine because our built-in `rendering` blocks are pure data (no
 * functions, Dates, or Maps) — `JSON.parse(JSON.stringify(...))` is
 * a semantically equivalent clone for this shape.
 */
function structuredCloneCompat<T>(value: T): T {
  if (typeof globalThis.structuredClone === 'function') {
    return globalThis.structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}
