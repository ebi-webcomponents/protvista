# Spec: ProtVista Viewer Configuration Schema (v1)

## Purpose

Make ProtVista a **low-friction tool** that external labs, bioinformaticians, and non-EBI integrators can point at their own data and view it — ideally without writing JavaScript. To that end, this spec defines a JSON configuration schema that fully describes a ProtVista viewer instance: the rows it displays, the tracks within each group, where data comes from, and how tracks are rendered. The viewer is assembled declaratively from a single configuration file instead of hardcoded logic. The schema cleanly separates **Intent** (what the viewer should show and how) from **Representation** (the data payloads that tracks consume), and it preserves escape hatches for advanced programmatic customisation when the declarative path is not enough.

The bring-your-own-data path is a first-class use case, not an afterthought.

### Ownership boundaries

This schema is ProtVista's concern. Nightingale does not own the configuration format, semantic kind vocabulary, adapter naming conventions, colour-scale themes, or tooltip templates — those are all ProtVista concerns defined in this spec. ProtVista deliberately does not couple itself to specific cross-viewer protocols during the grant period; alignment with emerging standards like SVS is a long-term goal to be revisited outside the grant (see [Relationship to 3D viewers](#relationship-to-3d-viewers-molstar--svs)).

## Quick look

The target workflow — an external lab inheriting the full EBI UniProt viewer and adding one custom track with a handful of lines of YAML:

```yaml
# Inherit the published EBI UniProt config, then add one custom track.
# Nothing else needs to be restated — `sources`, `defaults`, all 15 EBI
# groups, every built-in colour theme: all pulled in from the base.
# The exact URL / distribution mechanism for the shipped default is
# still open — see the Open Question on distribution below.
extends: '<published-uniprot-default-config-url>'

sources:
  my_hotspots: 'https://my-lab.example.org/protvista/hotspots/{accession}'

rows:
  - id: MY_LAB
    label: My lab
    tracks:
      - id: hotspots
        kind: features
        data: my_hotspots
```

A bench scientist writes only domain-level concepts (`kind: features`, the `my_hotspots` source-key) — never Nightingale component names, adapter names, or JavaScript. See [Example 4](#example-4-extending-the-ebi-default--one-line-one-new-track) for the full behaviour.

> **Note.** An author points a track at a local file with a `data: ./hotspots.csv` shorthand. **CSV, TSV, JSON, and BED all ship today** — no adapter is named or registered for any of them: the track's `kind` says which records it needs and the extension says how they are encoded (see "Shape and format" below). BED is 0-based half-open per its spec; reading it converts coordinates to the viewer's 1-based inclusive convention (`start = bedStart + 1`, `end = bedEnd`), and because that conversion is part of the format, BED can only carry feature records. For a feed no format describes, the BYO-data path goes through a hosted URL or a `registerAdapter()`-supplied custom adapter pinned with `adapter: <name>` on the descriptor.

## Non-Goals

- Defining the payload/data schemas for individual track types or adapters (those will be specified separately per track type; this schema only references them by name).
- Implementing the runtime config loader, validator, or UI (this spec defines the _contract_; implementation is a separate task).
- Redesigning the underlying Nightingale component API. The resolver translates this schema onto the existing Nightingale attribute surface; changes to Nightingale itself are out of scope.
- Supporting components not currently implemented in Nightingale (the schema is extensible, but v1 covers the six existing `ComponentName` values).
- Deep integration with SVS or any equivalent cross-viewer protocol during the grant. Alignment with SVS is a long-term goal outside the grant. Where individual ideas from SVS fit naturally into ProtVista's low-friction model (e.g. the `kind` discriminator used below), they may be adopted à la carte without committing to the full protocol — see [Relationship to 3D viewers](#relationship-to-3d-viewers-molstar--svs).
- Handling viewer-to-viewer synchronisation, whether ProtVista↔ProtVista or ProtVista↔3D. The existing `nightingale-structure` SIFTS path continues to provide 1D↔3D coordination for standalone deployments and is unchanged by this spec.
- A declarative data-transform pipeline (`filter | calculate | rename | pick | limit` à la Vega-Lite). Planned as future work — the track-level `filter: "<value>"` shortcut covers every shipped config today. The full design brief (schema, types, runtime, tests, SQL-WHERE expression grammar) lives in [`specs/transform-engine.md`](../specs/transform-engine.md).
- Specifying _transient_ UI state. Zoom, highlight, selection, and group collapse/expand are viewer state, not config: they change constantly, mean nothing to a second reader, and have no authored counterpart.

  **Layout is the exception, and is deliberately in scope.** Row order, track order within a row, and per-row/per-track `hidden` are all things an author can already write, so when a user rearranges them in the viewer the edit goes into the config itself rather than into a parallel overlay. `getConfig()` exports the result, which is what makes an arranged view saveable, shareable, and re-loadable — and it is what an imported dataset needs, since an import has no authored config to fall back on. Two consequences follow: movement is limited to what the config can express (rows reorder among rows, tracks within their own row — a track cannot leave its group), and what the viewer persists to `localStorage` / `?layout=` is a compact diff against the authored config, not the config itself. See `docs/src/content/docs/customize-layout.md`. This reverses the earlier position that layout was orthogonal to the schema.

## Data Model

The schema is split into two conceptual layers:

1. **Intent** — the `ProtvistaViewerConfig` object that describes _what_ the viewer should display and _how_.
2. **Representation** — the data payloads returned by adapters and consumed by Nightingale track components. This spec does not define payload schemas, but the `DataSourceDescriptor` within Intent declares how to obtain them.

### Intent Layer

**Template variables.** Every `{token}` in a data URL — a `sources` value or a descriptor `url:` — resolves against one merged variables dictionary fed by three sources, lowest precedence first: the config's top-level `variables:` block (baseline values shared by every mount of that config), the host element's `data-*` attributes (`<protvista-uniprot data-species="mouse">` supplies `{species}`; HTML's reserved `data-*` namespace keeps author variables clear of `class` / `id` / `aria-*`), and the named `accession` attribute, which is an alias for `data-accession` and wins over it on conflict, so `<protvista-uniprot accession="P05067">` stays the zero-learning-curve path. The element only loads track data once it has a protein: an accession (the named attribute, or the config's `accession:` copied into it), so inside the element `{accession}` always comes from that, and `data-accession` never reaches a URL; only a direct `loadProtvistaData` caller sees it. A `sequence:` config has no accession at all: the element withholds `accession` from the merged dictionary (from `data-accession` and `variables:` too), and validation rejects every `{accession}` data URL. Token names match `[A-Za-z][A-Za-z0-9_]*` and are case-sensitive; braces that don't match (`{foo-bar}`) are literal text. `data-*` values are read through `element.dataset`, so the DOM's kebab → camelCase rule applies: `data-dataset-id` supplies `{datasetId}` — write `data-species` in HTML and `{species}` in URLs. Values are URL-encoded when substituted (`encodeURIComponent`), so a value cannot add a path segment, query, or fragment. A value encoding can't make safe is refused, and its URL is skipped with a console warning: exactly `.` or `..` (a dot-segment the URL parser would collapse, climbing out of the template's path) and malformed Unicode (a lone surrogate). `{accession}` instead keeps its `[A-Za-z0-9_-]{1,32}` gate. Every occurrence of a token is replaced. Variables are read at fetch time (after parse → validate → normalize), so a config loaded via `config-src` sees the mount's `data-*`, and changing a `data-*` attribute on a live element re-runs the data load — a burst of changes coalesces into one load on the next animation frame, the superseded load is aborted, and a change that alters no URL the config uses (`data-testid`, a same-value write, a `data-accession` shadowed by the named attribute) does nothing. A token defined nowhere is a `missing-variable` validator warning, and at fetch time that URL is skipped (with a console warning) rather than requested half-built. Labels and tooltips are unaffected: they still interpolate `{accession}` only.

```typescript
/**
 * Root configuration object for a ProtVista viewer instance.
 * A valid JSON file conforming to ProtvistaViewerConfig is sufficient
 * to mount a fully functional viewer.
 */
interface ProtvistaViewerConfig {
  /** JSON Schema URI for editor tooling. */
  $schema?: string;

  /**
   * Schema version for forward-compatibility. Optional — defaults to
   * the current schema version ("1.0") if omitted, so beginner configs
   * can skip it entirely. Set explicitly when authoring against a
   * specific published schema version.
   */
  version?: '1.0';

  /**
   * Optional list of base configs to merge under this one.
   *
   * Each entry is a URL (`http(s)://…`) or a file path (`/…`, `./…`,
   * `../…`) — anything the loader can `fetch()`. Resolution is
   * left-to-right, with later entries overriding earlier ones and
   * the current config overriding all of them. Embedders can also
   * supply an `opts.resolver` at load time to map bare names to
   * parsed configs, as an escape hatch for hosts that prefer a
   * registered-name indirection; the default loader does not ship
   * any such registry.
   *
   * Merge semantics:
   *   - `sources`            merged by key (child wins)
   *   - `variables`          merged by key (child wins)
   *   - `defaults`           merged field-wise (child wins)
   *   - `rows`               merged by `id`; a child row with a
   *                          known id extends the base; a new id is
   *                          appended at the end
   *   - `tracks` within a    merged by `id`; same rules as rows
   *     merged group
   *   - `rendering` blocks   merged field-wise
   *
   * The canonical use case is "start from the EBI UniProt default,
   * add one track". The exact URL / preset-name the shipped default
   * will be addressable by is an open question — see the Open
   * Question on distribution below:
   *
   *   extends: "<published-uniprot-default-config-url>"
   *   sources:
   *     my_hotspots: "https://my-lab.example.org/hotspots/{accession}"
   *   rows:
   *     - id: MY_TRACKS
   *       tracks:
   *         - id: hotspots
   *           kind: features
   *           data: my_hotspots
   */
  extends?: string | string[];

  /**
   * The primary accession or identifier for this viewer instance.
   *
   * Used to interpolate `{accession}` placeholders in `sources`
   * URLs, group/track `label`, and any other template string in the config.
   * Only characters matching `[A-Za-z0-9_-]{1,32}` are substituted;
   * all other values substitute to an empty string. This prevents
   * path traversal and URL-smuggling payloads from user input.
   *
   * Can be supplied in three ways (highest priority wins):
   *
   *   1. HTML attribute:  <protvista-uniprot accession="P05067">
   *   2. setConfig() call with `accession` in the config object
   *   3. YAML/JSON config file
   *
   * The attribute takes precedence so that the same config file can
   * be reused across entries — the mounting code just changes the
   * attribute.  When the config declares an accession and no
   * attribute is present, the config value is used, making the
   * config fully self-contained (useful for sharing reproducible
   * examples).
   *
   * If no accession is supplied by any source and the config
   * contains `{accession}` placeholders, validation emits:
   *   "Config contains {accession} placeholders but no accession
   *    was provided via attribute or config."
   *
   * Required unless `sequence` is set; the two are mutually exclusive.
   * A mounted element with neither fails with `missing-protein`.
   */
  accession?: string;

  /**
   * Sequence-only mode: show a protein that isn't in UniProt. The
   * alternative to `accession` — setting both (in the config, or the
   * element's `accession` attribute beside a `sequence:` config) fails
   * with `accession-and-sequence`.
   *
   * One of: raw residues (`MKTAYIAKQR…`, whitespace ignored); inline
   * FASTA (a YAML `|` block starting `>header`); or a path / URL to a
   * one-record FASTA file (`http(s)://`, `/`, `./`, `../`, or a bare
   * name ending `.fasta` / `.fa` / `.faa` / `.fas`), fetched relative
   * to the page when the config loads. Residues are A–Z (uppercased;
   * one trailing `*` dropped); more than one FASTA record, no
   * residues, or any other character fails with `invalid-sequence`,
   * and a file that can't be fetched with `cannot-resolve-sequence`.
   *
   * With `sequence` set the viewer makes no request of its own — no
   * entry fetch, no structure panel — and renders only tracks that
   * read the author's own data (file, inline, custom). A track that
   * needs UniProt fails validation with `needs-accession`: a data URL
   * using `{accession}`, a UniProt-keyed provider adapter
   * (`alphafold-prediction-json`, `alphamissense-average-csv`,
   * `alphamissense-full-csv`, by kind or explicit `adapter:`), or a
   * label with `{accession}` in a link target or tag attribute. The
   * FASTA header (cut at 80 characters), or "your sequence", is
   * substituted for `{accession}` in labels — Markdoc-escaped — and
   * names the protein in the no-results message and the
   * `coordinate-out-of-range` warning. `$ctx.accession` in tooltips
   * is `''`.
   */
  sequence?: string;

  /**
   * Optional map of named URL templates.
   *
   * Tracks reference these by key name in `DataSourceDescriptor.source`
   * (preferred) or implicitly via a bare `url` value that is not an
   * http(s) URL or a file path. URLs support `{token}` template
   * variables — `{accession}` and anything in `variables` or the host's
   * `data-*` attributes (see "Template variables" above).
   *
   * Example:
   *   sources: {
   *     "features":  "https://www.ebi.ac.uk/proteins/api/features/{accession}",
   *     "variation": "https://www.ebi.ac.uk/proteins/api/variation/{accession}",
   *     "proteins":  "https://www.ebi.ac.uk/proteins/api/proteins/{accession}"
   *   }
   *
   *   // In a track's data block:
   *   source: "features"             // explicit, preferred
   *   data: features                 // shorthand form (string as `source`)
   *   url: "https://my.lab/data"     // literal URL
   */
  sources?: Record<string, string>;

  /**
   * Baseline values for `{token}` template variables in data URLs,
   * shared by every mount of this config. Merged under the host's
   * `data-*` attributes and its `accession` attribute (precedence,
   * lowest first: variables < data-* < accession). Merged by key
   * across `extends` (child wins).
   *
   * Every token a data URL uses must resolve against at least one of
   * the three sources. One defined nowhere produces a
   * `missing-variable` warning (the config still loads; the value may
   * arrive at runtime as a `data-*` attribute) and, at fetch time, the
   * URL is skipped rather than requested half-built.
   *
   * Values are strings. Keys are unconstrained, but only keys matching
   * the token grammar `[A-Za-z][A-Za-z0-9_]*` can ever be referenced.
   *
   * Example:
   *   variables: { species: "human", build: "v2024.12" }
   */
  variables?: Record<string, string>;

  /**
   * Global defaults applied to every group/track unless overridden.
   *
   * Precedence (highest first):
   *   track.rendering > group.rendering > defaults.rendering
   */
  defaults?: ConfigDefaults;

  /**
   * Ordered list of rows displayed in the viewer. Each entry is either
   * a `GroupConfig` (a collapsible cluster of tracks — has `tracks:`)
   * or a standalone `TrackConfig` (one row on its own — has `data:`).
   */
  rows: TopLevelEntry[];

  /** Optional viewer-wide chrome colours (no-code theming). */
  theme?: { labelColor?: string; accentColor?: string };
}

/**
 * Viewer-wide defaults. Every field is optional; anything unset falls
 * through to the component's own built-in defaults.
 */
interface ConfigDefaults {
  /** Default rendering options inherited by every track. */
  rendering?: RenderingOptions;
}

interface GroupConfig {
  /** Unique identifier for this group (e.g. "MOLECULE_PROCESSING"). */
  id: string;

  /**
   * Human-readable label shown in the UI. A Markdoc inline source
   * string — Markdown (emphasis, code, links) plus the
   * `{% help slug="…" %}…{% /help %}` tag; `{accession}` is
   * interpolated before rendering. Block-level markup is not
   * supported. Optional — if omitted, falls back to a title-cased form
   * of `id` (e.g. "MOLECULE_PROCESSING" → "Molecule processing").
   */
  label?: string;

  /**
   * Component used for the *collapsed / aggregate* group-level
   * track. Optional — if omitted, inferred from the `kind`s of the
   * child tracks that feed the collapsed view (every track not marked
   * `detailOnly`). When those tracks resolve to the same component,
   * that component is used; mixed components — or no feeding tracks
   * at all — fall back to `nightingale-track-canvas`.
   */
  component?: ComponentName;

  /** Ordered list of tracks within the group. Order determines display order. */
  tracks: TrackConfig[];

  /**
   * Short plain-text description shown when hovering the group
   * label. Rendered via the native HTML `title=` attribute — no
   * Markdown, no HTML, no placeholder interpolation. Mirror of the
   * track-level `description` field.
   */
  description?: string;

  /** Group-level rendering defaults; individual tracks inherit these. */
  rendering?: RenderingOptions;
}

interface TrackConfig {
  /** Unique identifier within its parent group (e.g. "signal"). */
  id: string;

  /**
   * Human-readable label. A Markdoc inline source string — Markdown
   * (emphasis, code, links) plus the `{% help slug="…" %}…{% /help %}`
   * tag; `{accession}` is interpolated before rendering. Block-level
   * markup is not supported. Falls back to a title-cased form of `id`
   * if omitted.
   */
  label?: string;

  /**
   * Semantic track kind — describes WHAT the track displays.
   *
   * This is the primary way to declare a track's behaviour. It is
   * a small, stable vocabulary of biological data kinds. The
   * runtime maps each semantic kind to a concrete Nightingale
   * component and data adapter, and may apply default rendering
   * presets (e.g. the AlphaFold colour ramp for `alphafold-confidence`).
   *
   * Authors should prefer this field over the low-level `component`
   * and `adapter` fields — the semantic vocabulary shields configs
   * from future renderer changes.
   */
  kind?: SemanticKind;

  /**
   * Advanced: explicit Nightingale component override.
   * When set, used verbatim and semantic-kind resolution is skipped.
   * Inherit from the parent group if neither `kind` nor
   * `component` is set on the track.
   */
  component?: ComponentName;

  /**
   * Data source(s) for this track.
   *
   * Accepts three shapes, in order of author effort:
   *
   *   data: features                 # string shorthand (sources key)
   *   data: { url: "..." }           # single descriptor — the 95% case
   *   data: [ { ... }, { ... } ]     # array — multi-input adapter (AlphaFold)
   *
   * String-shorthand resolution rules (checked in order):
   *
   *   - matches a key in root `sources`  → from: url, source: <value>
   *   - starts with http:// or https://  → from: url, url: <value>
   *
   * Source resolution, in order; the first match wins:
   *
   *   1. an explicit `adapter:` — a named transform, nothing else
   *      consulted;
   *   2. an explicit `format:` — decode that way, validate against the
   *      kind's shape;
   *   3. a recognised extension on the resolved URL — same, by its
   *      format;
   *   4. the kind's provider adapter, if it declares one;
   *   5. the kind's shape read as JSON, if it declares one;
   *   6. otherwise a validation error.
   *
   * So `kind: features` + `./hits.csv` reads feature records encoded as
   * CSV, and a hosted file resolves exactly as the local one does. 4
   * before 5 keeps a formatless UniProt URL on the provider adapter
   * while a bring-your-own-data-native kind (`linegraph`) still works
   * against an extensionless URL serving its records. A provider
   * endpoint whose URL happens to end in a known extension is the one
   * case this misreads; pin `adapter:` there.
   *
   * A track with no `kind` at all has no shape to validate against, so
   * a known extension means the feature record — the one thing
   * `./x.csv` has always meant there. A `kind` pointed at a format that
   * cannot carry its records is a validation error
   * (`kind-format-mismatch`), not a silently empty track. For a feed no
   * format describes, authors use the object form with an explicit
   * `from: 'file'` plus a `registerAdapter()`-supplied `adapter:`.
   *
   * The array form is normalized internally; runtime code always
   * sees `DataSourceDescriptor[]`.
   */
  data: DataSourceDescriptor | DataSourceDescriptor[] | string;

  /**
   * Short plain-text description shown when hovering the track LABEL
   * (the left-hand track header, not individual data points). Rendered
   * via the native HTML `title=` attribute — no Markdown, no HTML,
   * no placeholder interpolation. For per-datapoint tooltips, use
   * `dataTooltip`.
   */
  description?: string;

  /**
   * Per-datapoint tooltip spec. Three authoring forms are accepted;
   * the shorthand string form is syntactic sugar for the markdown
   * form:
   *
   *   // Shorthand — equivalent to { kind: "markdown", template: "..." }
   *   dataTooltip: "### {% $name %}\n**Score:** {% $score %}"
   *
   *   // Field list — emits <h5>label</h5><p>value</p> per populated
   *   // entry with dotted paths:
   *   dataTooltip:
   *     kind: fields
   *     fields:
   *       - path: name
   *         label: Name
   *       - path: description
   *         label: Description
   *
   *   // Markdoc template — plain Markdoc syntax with `{% $field %}`
   *   // variable interpolation, plus a `{% link href=$field %}…{% /link %}`
   *   // tag for field-valued links. No domain-specific tags; rich /
   *   // interactive / stateful tooltips are a consumer concern (listen
   *   // for the Nightingale `change` event, mount your own UI, set
   *   // `notooltip` on the element to suppress the built-in popover).
   *   dataTooltip:
   *     kind: markdown
   *     template: |
   *       ### {% $description %}
   *       {% if $score %}**Score:** {% $score %}{% /if %}
   *
   * When omitted, the track falls back to the built-in default for
   * the semantic `kind` (if any), then to a compact auto-fallback
   * synthesized from common adapted payload fields. Resolution
   * precedence is non-empty item `tooltipContent`, then
   * `track.dataTooltip`, then `tooltipDefaults[kind]`, then
   * auto-fallback.
   *
   * Interpolated field values are HTML-escaped before they enter the
   * Markdoc render, so a malicious adapter payload cannot smuggle
   * raw HTML into a tooltip. Missing fields render as empty strings;
   * a field no record on the track carries is reported once per track
   * per load as a `tooltip-field-miss` warning.
   */
  dataTooltip?: string | AuthoredTooltipSpec;

  /**
   * Shortcut: show only items whose `type` field equals this value.
   * Most tracks that share an API endpoint with sibling tracks
   * (`SIGNAL`, `CHAIN`, `DOMAIN`, …) only need this field to narrow
   * their data by feature type.
   */
  filter?: string;

  /**
   * Attach a filter-UI widget alongside this track (currently: the
   * variant filter). This is a UI concern, not a data concern.
   */
  filterUI?: 'nightingale-filter';

  /**
   * Keep this track out of its group's collapsed (aggregate) view: it
   * is ignored when the group's component is inferred and when the
   * collapsed view's data is chosen. See _Detail-only tracks_ below.
   * Defaults to `false`.
   */
  detailOnly?: boolean;

  /** Track-level rendering overrides; merged on top of group defaults. */
  rendering?: RenderingOptions;
}

/**
 * The YAML/JSON-authorable subset of `TooltipSpec` — identical in
 * shape to `TooltipSpec`. Both variants (`fields` and `markdown`)
 * round-trip through YAML; there is no programmatic-only variant.
 * Rich / interactive tooltips aren't a config concern — consumers
 * listen for the Nightingale `change` event, mount their own UI,
 * and set `notooltip` on the element to suppress the built-in popover.
 */
type AuthoredTooltipSpec =
  | {
      kind: 'fields';
      fields: {
        /** Dotted path into the adapter's output item. */
        path: string;
        /** Human-readable label rendered above the value. */
        label: string;
      }[];
    }
  | {
      kind: 'markdown';
      /** Markdoc source with `{% $field %}` variable interpolation. */
      template: string;
      /** Extra scope merged alongside the adapter item at render time. */
      variables?: Record<string, unknown>;
    };

/**
 * Describes how to obtain data for a track. Bridge between Intent
 * and Representation.
 */
interface DataSourceDescriptor {
  /**
   * Where data comes from. Defaults to "url" if omitted.
   *
   * `from` is deliberately spelled this way (rather than `type`)
   * because `type` is commonly used as a per-feature data field
   * (e.g. `type: DOMAIN`). Reserving `type` for the payload keeps
   * the descriptor unambiguous.
   *
   * - "url":    Fetch from one or more HTTP endpoints.
   * - "inline": Data is provided directly via `inlineData`.
   * - "file":   Path to a local file (for offline / local-dev use).
   * - "custom": Consumer provides data programmatically via the escape-hatch API.
   */
  from?: 'url' | 'inline' | 'file' | 'custom';

  /**
   * Explicit reference to a key in the root-level `sources` map.
   * Preferred over the `url` overload below — makes intent obvious
   * at a glance.
   *
   *   sources:
   *     features: https://www.ebi.ac.uk/proteins/api/features/{accession}
   *
   *   # in a track:
   *   data:
   *     source: features             # ← explicit and self-documenting
   */
  source?: string | string[];

  /**
   * Literal URL(s) for `from: url`, or the file path for `from: file`.
   *
   * Back-compat overload: a bare string that is not an http(s) URL
   * and not an absolute/relative path is still resolved via the
   * `sources` map. Prefer `source:` for new configs.
   *
   * Supports the `{accession}` placeholder.
   */
  url?: string | string[];

  /**
   * For `from: inline`: the data payload provided directly in the config.
   * Must conform to the adapter's expected input schema (or the
   * track's expected Representation schema if no adapter is set).
   */
  inlineData?: unknown;

  /**
   * How this source's bytes are encoded — `csv | tsv | json | bed`.
   * Write it only when nothing can infer it: inline text, or a URL
   * with no recognised extension. It states the encoding and nothing
   * else; the track's `kind` decides what the records mean.
   */
  format?: DataFormat;

  /**
   * Named transform for this source. Highest precedence: set it and
   * neither `format` nor the track's `kind` is consulted. The escape
   * hatch for a bespoke feed — the built-ins it can name are the
   * provider adapters plus anything `registerAdapter()` has added.
   */
  adapter?: AdapterName;
}

/**
 * Rendering options that control the visual presentation of a track.
 * These map directly to Nightingale component HTML attributes.
 * Track-level values override group-level values.
 */
interface RenderingOptions {
  /** CSS colour string for feature glyphs. */
  color?: string;

  /** Shape of feature glyphs (e.g. "rectangle", "circle", "diamond"). */
  shape?: string;

  /**
   * Height of the track in pixels; on a group, also of its collapsed row.
   * Unset, each component keeps its own default: 40 for feature tracks,
   * 50 for line graphs, 13 for coloured sequences, 300 for heatmaps and
   * 500 for variants.
   */
  height?: number;

  /**
   * How a feature track places overlapping features: "non-overlapping"
   * (the default) stacks them in rows, "default" draws them on one row.
   * Only nightingale-track-canvas reads it.
   */
  layout?: 'non-overlapping' | 'default';

  /**
   * Continuous colour scale for colored-sequence tracks (the only
   * component that reads it).
   *
   * Maps numeric values to colours via a gradient with named stops.
   * Each stop has a `value` (the numeric threshold), a `color`, and an
   * optional human-readable `label`.
   *
   * At render time the pipeline is:
   *   sequence character → adapter-assigned numeric value → interpolated colour
   *
   * The adapter is responsible for producing numeric values (or encoded
   * characters that the Nightingale component decodes internally).
   * The config author only needs to define "what colours correspond to
   * what values" — the character↔number encoding is an implementation
   * detail hidden inside the adapter.
   *
   * If omitted, the Nightingale component's built-in default is used.
   *
   * Example — AlphaFold confidence:
   *   stops: [
   *     { value: 0,   color: "#ff7d45", label: "Very low" },
   *     { value: 50,  color: "#ffdb13", label: "Low" },
   *     { value: 70,  color: "#65cbf3", label: "Confident" },
   *     { value: 90,  color: "#0053d6", label: "Very high" }
   *   ]
   */
  colorScale?: ColorScaleConfig;
}

/**
 * A continuous colour gradient.
 *
 * Specified EITHER by a named theme (preferred — accessible,
 * theme-aware) OR by explicit ordered stops (escape hatch for
 * one-off custom scales). When both are present, explicit stops
 * take precedence — useful for "start from a named theme and
 * override a single stop."
 *
 * Built-in themes:
 * - `"alphafold-ramp"` — pLDDT confidence ramp (very low → very high)
 * - `"alphamissense-ramp"` — pathogenicity ramp (benign → pathogenic)
 *
 * Custom themes can be registered at runtime via `registerTheme()`.
 *
 * Examples:
 *
 *   // Preferred — named theme, accessibility-reviewed
 *   { theme: "alphafold-ramp" }
 *
 *   // Escape hatch — explicit stops with hex codes
 *   { stops: [{ value: 0, color: "#000" }, { value: 100, color: "#fff" }] }
 */
interface ColorScaleConfig {
  /** Named theme (see list above). Preferred. */
  theme?: string;

  /** Explicit colour stops. Use only when no theme matches your data. */
  stops?: ColorStop[];
}

interface ColorStop {
  /** The numeric threshold for this stop. */
  value: number;

  /** CSS colour at this threshold (hex, rgb, or named colour). */
  color: string;

  /**
   * Optional human-readable label for this stop (e.g. "Very high",
   * "Pathogenic"). Used in legends and tooltips. Not required.
   */
  label?: string;
}

/**
 * Semantic track kind vocabulary.
 *
 * Describes biological data kinds rather than rendering components.
 * Each semantic kind resolves to a concrete (component, adapter)
 * pair and may carry a default rendering preset.
 *
 * This is the primary vocabulary for config authors.  The list is
 * stable and grows by addition — existing semantic kinds will not
 * be repointed to different renderers without a major version bump.
 */
type SemanticKind =
  /** Generic UniProt-style features. Combine with `filter` to subset by type. */
  | 'features'
  /** InterPro domain hits (representative). */
  | 'interpro-features'
  /** Natural or disease-associated variants with detail panel. */
  | 'variants'
  /** Per-position variant count (line graph). */
  | 'variant-counts'
  /** RNA editing events rendered as variants. */
  | 'rna-editing'
  /** Per-position RNA editing count (line graph). */
  | 'rna-editing-counts'
  /** Proteomics peptide evidence. */
  | 'peptides'
  /** PTM-containing peptides (large-scale MS). */
  | 'peptides-ptm'
  /** PDB structure coverage intervals. */
  | 'structure-coverage'
  /** AlphaFold per-residue confidence (pLDDT). Includes default colour ramp. */
  | 'alphafold-confidence'
  /** AlphaMissense per-residue pathogenicity. Includes default colour ramp. */
  | 'alphamissense-pathogenicity'
  /** AlphaMissense per-position × amino-acid heatmap. */
  | 'alphamissense-heatmap'
  /** Generic line graph of author-supplied `{ position, value }` records. Not tied to any UniProt API. */
  | 'linegraph';

/**
 * Low-level Nightingale component names.
 * Authors should prefer `SemanticKind` above; use `component` only
 * as an escape hatch when no semantic kind matches.
 *
 * Typed as an open string so that components registered at runtime
 * (via `registerSemanticKind()` or `registerAdapter()`) are also
 * valid here. The `(string & {})` suffix preserves IntelliSense
 * for built-ins in TypeScript without narrowing the type.
 */
type KnownComponentName =
  | 'nightingale-track-canvas'
  | 'nightingale-colored-sequence'
  | 'nightingale-variation-canvas'
  | 'nightingale-linegraph-track'
  | 'nightingale-sequence-heatmap';

type ComponentName = KnownComponentName | (string & {});

/**
 * Named data adapters.
 *
 * Naming convention: `<source>-<format>`.  This makes each
 * adapter's coupling explicit — reading the list, an author can
 * tell at a glance which API a built-in adapter is tied to (UniProt,
 * AlphaFold, InterPro).
 *
 * Most authors never name an adapter directly — the semantic
 * `kind` field resolves to one automatically. Adapters are
 * visible only when overriding the default or registering a
 * custom one at runtime.
 *
 * Generic-format adapters for bring-your-own-data files ship today for
 * CSV / TSV / JSON / BED — see `specs/generic-format-adapters.md` for the
 * design.
 */
type KnownAdapterName =
  // ── Source-specific (coupled to a particular API output) ──
  | 'uniprot-features-json'
  | 'uniprot-variation-json'
  | 'uniprot-variation-counts-json'
  | 'uniprot-proteomics-json'
  | 'uniprot-proteomics-ptm-json'
  | 'uniprot-rna-editing-json'
  | 'uniprot-rna-editing-counts-json'
  | 'uniprot-proteins-pdb-json'
  | 'interpro-entries-json'
  | 'alphafold-prediction-json'
  | 'alphamissense-average-csv'
  | 'alphamissense-full-csv'
  | 'uniprot-isoforms-json';

/** Open string — adapters registered via `registerAdapter()` are also valid. */
type AdapterName = KnownAdapterName | (string & {});
```

**Naming rule: a plain domain word means your data is welcome.** A kind's name is the author's only clue about whether their own file will work on it, so the vocabulary encodes the answer:

- A kind named with a **plain domain word** (`features`, `variants`, `peptides`, `linegraph`) accepts an author-supplied file. Each declares the *record shape* it draws, so every format that can carry those records feeds it — `kind: variants` draws variants whether they come from the UniProt API or from `./my-variants.csv`.
- A kind named for **the provider it reads** (`alphafold-confidence`, `alphamissense-pathogenicity`, `alphamissense-heatmap`, `interpro-features`) says whose feed it draws by default, rather than implying a generic capability. `alphafold-confidence` was `confidence-score` until the rule was applied — a name that read as "any confidence score" when it meant one product's pLDDT.

  The prefix is not the same claim as "no file works here". The three AlphaFold/AlphaMissense kinds take two API responses and then fetch a further URL, so nothing an author can supply stands in, and they declare no record shape. `interpro-features` is the other case: it draws ordinary feature records, so `kind: interpro-features` with a `./domains.csv` reads that file like any other feature source — the prefix is there because the default feed is InterPro's and the plain word `features` already means UniProt's.

The two halves are independent, and only one is a promise about your data: **a declared record shape is what means your file will work**, whatever the kind is called.

The rule is enforced by a drift test (`adapter-reference.spec.ts`): a built-in kind that declares no record shape must start with a provider prefix. A kind that later gains a shape — and with it a bring-your-own-data path — should shed the prefix; a name change is the honest signal that the capability changed.

**Record shapes.** Three shapes cover every kind, chosen so that what a track *draws* determines what its file must contain:

| Shape | Required fields | Formats | Kinds |
| --- | --- | --- | --- |
| Feature record | `type`, `start`, `end` (optional `description`, `score`) | `.csv` `.tsv` `.json` `.bed` | `features`, `interpro-features`, `peptides`, `peptides-ptm`, `structure-coverage` |
| Point record | `position`, `value` (both numbers) | `.csv` `.tsv` `.json` | `linegraph`, `variant-counts`, `rna-editing-counts` |
| Variation record | `position`, `variant` (optional `wildType`, `description`, `consequence`) | `.csv` `.tsv` `.json` | `variants`, `rna-editing` |

Field names follow the sequence vocabulary (`position`, `begin`, `end`, `score`) rather than a chart vocabulary (`{ x, y }`); future shapes converge on it. Each shape is validated at adapter time, with errors naming the offending row index and field, so a malformed file is a readable message rather than an empty track.

`linegraph` is the one kind that is bring-your-own-data by nature rather than by extension — it has no provider feed at all, which is why it keeps a bare adapter name (`adapter: linegraph`) alongside `kind: linegraph`; kinds and adapters are separate registries. The `variation` adapter family is likewise distinct from `uniprot-variation-json`, which feeds the same component but applies UniProt-specific transforms.

A variation payload is the one shape the viewer completes: `nightingale-variation-canvas` needs the protein `sequence` to lay out its residue rows, and an author's file has none, so the viewer injects the sequence it already fetched for `accession` (or, in sequence-only mode, took from `sequence:`). The reserved names `track`, `colored-sequence`, and `heatmap` remain unregistered; `variation` is now taken by the adapter family above, and needs no generic *kind* because `variants` itself accepts author data.

### Detail-only tracks

A group that pairs a summary track with a detail view — variant counts (a line graph) alongside the variants themselves, or average pathogenicity (a coloured sequence) alongside its full heatmap — marks the detail track `detailOnly: true`:

```yaml
- id: VARIATION
  tracks:
    - id: variation_graph
      kind: variant-counts # feeds the collapsed view
      data: variation
    - id: variation
      kind: variants
      data: variation
      detailOnly: true # expanded view only
```

A `detailOnly` track does not feed the group's collapsed view. It is left out in two places:

- **Component inference.** `GroupConfig.component` is inferred from the non-`detailOnly` tracks only, so the group above resolves to `nightingale-linegraph-track` without an explicit `component:`. An explicit `component:` still wins.
- **The collapsed view's data.** A linegraph or coloured-sequence group draws its first non-`detailOnly` track; any other group flattens the non-`detailOnly` tracks together. The choice follows the flag, not position, so reordering the tracks in a group (`setTrackOrder`, or a user moving them in customize mode) never makes the collapsed view draw the detail track's data.

The collapsed view also leaves out `hidden` tracks, whether authored or set in customize mode: a hidden track is absent from the canvas, collapsed or not. So the collapsed view draws `drawnAggregateTracks(tracks)` — not `detailOnly`, not hidden, in the current order — and a graph group draws (and its `change` events name as their source) the first of those. The viewer rebuilds it from the per-track data whenever a layout change alters that list, without refetching anything.

It does not change anything else about the track. A `detailOnly` track shows, hides, filters (`filterUI`), reorders and renders exactly as before when its group is expanded; when the group is collapsed no individual track renders anyway.

The flag is per-track only. The schema rejects it on `defaults` or on a group. On a standalone track, which has no collapsed view, it is accepted but has no effect, and the validator warns (`detail-only-standalone`). A group in which *every* track is `detailOnly` has nothing to draw when collapsed: it falls back to `nightingale-track-canvas` with an empty collapsed view, and the validator warns (`all-tracks-detail-only`).

`summaryOnly` is reserved for the converse — a track that exists only as the collapsed view — and is not implemented.

### Shape and format (normative)

> **Status.** Implemented. Replaced the per-kind adapter *family* table and the
> ten `<shape>-<format>` adapter names, which are deleted rather than
> deprecated. Rationale and the rejected alternative are in
> [`adapter-model-decision.md`](./adapter-model-decision.md).

A track's data is described by two independent facts, each with one owner:

- **Shape** — *which records* the track needs. The **kind** owns this. A file
  cannot change what a track draws.
- **Format** — *how those records are encoded*. The **source** owns this,
  normally via its file extension.

The adapter for a source is computed from the pair. There are no
`<shape>-<format>` adapter names: `features-csv`, `linegraph-tsv`,
`variation-json` and the rest are **removed**, not deprecated. The published
`5.0.0-beta.2` uses the old vocabulary; a beta is where contracts change, and
the validator names the replacement for every removed adapter and renamed
kind, which teaches the new name rather than letting an alias hide it.
`adapter:` names a provider or consumer-registered *transform* only.

#### `format`

```typescript
type DataFormat = 'csv' | 'tsv' | 'json' | 'bed';
```

`format` states **how the bytes are encoded** — nothing else. It is not
compression (`.csv.gz` is out of scope), not a schema version, and not a
dialect (delimiter, quoting and number grammar are fixed per format). A
delimited header that fails the required-columns check is diagnosed for a
likely different delimiter, and the error names it and the fix; the reading
is never switched.

Authors write it only when nothing can infer it: inline text, or a URL with no
recognised extension. `data: ./hits.csv` needs no `format:`.

#### Resolution order

Normative, in order; the first match wins:

1. an explicit `adapter:` on the descriptor;
2. an explicit `format:` on the descriptor → decode by that format, validate
   against the kind's shape;
3. a recognised file extension on the resolved URL → same, by the extension's
   format;
4. the kind's `adapter` (its provider transform), if it declares one;
5. the kind's shape with `format: json`, if it declares a shape;
6. otherwise a validation error.

Steps 4 and 5 are ordered so a kind with both — `features` reading the UniProt
API — treats a formatless source as the provider's response, while a
bring-your-own-data-native kind (`linegraph`) still works against an
extensionless URL serving its records.

**Disagreement.** An explicit `format:` overrides a recognised extension
(`./x.csv` with `format: tsv` decodes as TSV). This is legal — a misnamed file
is exactly why `format:` exists — but it is reported as a **validation issue of
severity `warning`**, code `format-overrides-extension`, naming both values.

> This requires a severity concept the validator does not yet have.
> `ValidationIssue` gains `severity: 'error' | 'warning'` (absent = `error`,
> preserving every existing issue's meaning), and `ValidationResult.valid`
> becomes "no issue of severity `error`". A `console.warn` is explicitly **not
> acceptable** here: console-only diagnostics are a known failure mode in this
> codebase, invisible to the `protvista-error` event, the ⚠ badge, and CI.

#### Kind registry entries

```typescript
interface SemanticKindDefinition {
  component: ComponentName;
  /** Which records a file on this track must contain. Omit for a kind that
   *  can only read its provider's feed. */
  shape?: ShapeName;
  /** Provider transform for this kind's canonical source. Omit for a kind
   *  that exists only to render author-supplied records. */
  adapter?: AdapterName;
  rendering?: RenderingOptions;
}
```

All four combinations are defined:

| `shape` | `adapter` | Meaning | Example |
| --- | --- | --- | --- |
| ✓ | ✓ | Reads its provider's feed *or* your file. | `features`, `variants` |
| ✓ | — | Bring-your-own-data only; no provider feed exists. | `linegraph` |
| — | ✓ | Provider feed only; a file source is a config error. | `alphafold-confidence` |
| — | — | **Illegal.** The kind can never produce data. | — |

The illegal combination is rejected at registration time — `registerSemanticKind()`
throws `InvalidSemanticKindError`, listing the kind name and the two fields.
This is a programming error in the registering code, not an author error, so it
fails loudly at registration rather than surfacing per-config.

`registerSemanticKind()` accepting `shape` is a deliberate public-API addition:
a consumer-defined kind gets the whole file / inline / `format:` path for free,
rather than bring-your-own-data being a privilege of built-ins.

#### Shapes

A shape is a record contract plus the metadata error messages are built from:

```typescript
interface ShapeDefinition {
  name: ShapeName;                    // 'feature' | 'point' | 'variation'
  /** Author-facing description, used verbatim in errors:
   *  "feature records (type, start, end)". */
  label: string;
  requiredFields: readonly string[];
  optionalFields: readonly string[];
  /** Whether the renderer's representation differs from the records —
   *  `point` wraps into series, `variation` into `{ variants }`, `feature`
   *  is the records themselves. Decides whether inline / `setTrackData()`
   *  payloads need adapting at all. */
  wraps: boolean;
}
```

`label` is load-bearing: without it the improved diagnostics below degrade to
naming adapters and body types, which is the failure this redesign exists to
end.

**`point`**, derived from the shipped parsers (`rowsToPointRecords`, and the
JSON path in `linegraph`) rather than restated:

- Required: `position`, `value`. Both numbers; no optional fields.
- JSON: own properties only (an inherited field does not satisfy a
  requirement); `typeof === 'number'`; finite — `NaN` and `Infinity` are
  rejected, and a numeric *string* (`"47"`) is rejected.
- Delimited: each cell parsed by `parseDecimal` —
  `/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/`, so hex/binary/octal literals
  and `Infinity` are rejected, as is an empty cell.
- Extra columns and extra object keys are ignored, in both transports.
- File order is rendered order: rows are neither sorted nor de-duplicated.
- Rejected with a row-and-column-named error: a ragged row, a duplicate header
  column, a missing required column.
- `label`: `point records (position, value)`.

`feature` and `variation` follow the tables earlier in this section, with the
same discipline.

**Unrecognised fields are permitted and preserved**, in every transport. A
`dataTooltip` may reference any field by path, so dropping unknown keys
silently breaks author-authored tooltips — an author who adds a `gene` column
to see it on hover is doing the expected thing, not an unexpected one. A
delimited cell is preserved as the **string** it was: unknown columns are
carried through uncoerced, which keeps them useful without guessing a type.
This was a behaviour change for the feature decoders (JSON and CSV/TSV),
which previously kept exactly their five documented fields and dropped the
rest; feature records now conform (#283). Two groups of names are the
exception for feature records:

- **Render fields** — `color`, `shape`, `fill` (strings) and `opacity` (a
  number from 0 to 1). Nightingale reads them per record ahead of the track's
  `rendering:`, so they are trimmed and type-checked rather than preserved as
  written: a blank cell or JSON `null` leaves the field off (the track's
  `rendering:` still applies), a delimited `opacity` is coerced, and a wrong
  type or out-of-range `opacity` is a row/field error. A `color` / `fill` a
  browser will not paint is kept but reported as a `track-data` warning
  (`unpaintable-color`). A `shape` that names an `Object.prototype` property
  (`valueOf`, `constructor`, …) is dropped and reported as
  `data-field-ignored`: the canvas looks shapes up on plain objects, so such
  a name finds an inherited method and throws mid-draw (or draws nothing),
  where an unknown name would draw `?`.
- **Blocked names** — `tooltipContent`, `locations`, `residuesToHighlight`
  and every name on `Object.prototype` (`__proto__`, `toString`, …) are
  dropped from decoded data (a file, or inline text read with `format:`) and
  reported as a `track-data` warning (`data-field-ignored`). Structured inline
  records and `setTrackData()` arrays bypass the decoder and may still set
  them. An empty header name is dropped silently.

Point and variation records still ignore extra fields (see the `point`
rules above): a known gap, left for a follow-up.

Preserved fields are therefore *not* warned about — that would fire on every
correct config. What is worth reporting is a **near miss**: an unrecognised
field within edit distance 1 of a known one is almost always a typo, and its
symptom (a blank tooltip) points nowhere.

> `./my-variants.csv` (parsed as CSV): column `descripton` is not a known field — did you mean
> `description`? It has been kept, and is available to `dataTooltip`.

This is a **data-time** diagnostic, not a config-time one: the validator is
synchronous and never sees a payload. It is reported through the track error
surface (the ⚠ badge and the `protvista-error` event), which is also where an
adapter's row-and-field errors belong — see the note in
`generic-format-adapters.md` that they currently reach the console only.

#### Formats and the shapes they can produce

A decoder normally produces rows that any shape can validate. `bed` is
different: it carries feature semantics (0-based half-open, converted on read),
so it declares the shape it emits.

```typescript
interface FormatDefinition {
  name: DataFormat;
  ext: string;
  body: 'text' | 'json';
  /** Set when the format itself determines the records. A kind whose shape
   *  differs is a config error. Generalises to GFF/GTF/VCF later. */
  emitsShape?: ShapeName;
}
```

`bed` declares `emitsShape: 'feature'`. `kind: variants` at a `.bed` file is
therefore rejected with the shapes named on both sides:

> BED files carry feature records (type, start, end); `kind: variants` draws
> variation records (position, variant). Use `kind: features` for this file, or
> convert it.

A kind with no shape, pointed at any file, is rejected the same way:

> `kind: alphafold-confidence` reads the AlphaFold prediction feed and cannot
> read a file. It needs two API responses plus a further fetch, which no single
> file provides.

For the ~10 days after the grid names are deleted, an `adapter:` naming one of
them reports the replacement rather than a bare unknown-adapter error:
`adapter: 'features-csv'` → *"removed; use `format: csv` (the kind decides the
records)"*.

#### Inline data

`inlineData` carries the author's records, against the kind's shape:

- a **sequence** is already records — validated against the shape, wrapped if
  the shape wraps, and otherwise passed through unchanged;
- a **string** is encoded text and requires `format:`. There is no
  content-sniffing: a pasted block with no `format:` is a validation error
  naming the legal values.

`setTrackData()` follows the same contract, and additionally accepts a payload
already in the renderer's representation — the two are structurally disjoint,
so neither has to be guessed at. (Implemented ahead of this section; see
`load-data-authored-records.spec.ts`.)

#### What `registerAdapter()` means afterwards

`registerAdapter()` registers a **transform**: a function from one or more
fetched bodies to a renderer payload. Every built-in adapter that survives is a
provider transform (`uniprot-*`, `interpro-*`, `alphafold-*`, `alphamissense-*`).
Authors reach one only by naming it explicitly, which remains the escape hatch
for a bespoke feed.

Decoding and shape validation are deliberately **not** extensible in this
change. `registerFormat()` and `registerShape()` are reserved names for that
extension; the `FormatDefinition` / `ShapeDefinition` records above are shaped
to be registry entries when it happens, so adding them later is additive.

#### Provider adapter output

A provider transform's output is what an embedder reads off `detail.feature`
to build its own tooltip, so it is a contract:

- **Pass the provider's fields through** under their own names and values. A
  transform adds what the renderer needs, such as `start`, but doesn't reshape
  or rename provider fields for one consumer.
- **A forced overwrite keeps the original under one clearly named field.**
  `uniprot-proteomics-json` must overwrite `type` with `unique` /
  `non_unique` for the `filter:` sugar, so it keeps the API's own type as
  `sourceType`. It also copies the response-level `taxid` onto each feature.
- **A derived field is added only when it's part of what the track shows.**
  `uniprot-proteomics-ptm-json` builds one marker per modification per residue.
  The marker passes the API's `ptms` entries through and adds the
  `confidenceScore` its `color` is computed from. That score is `null` when the
  entries report none, or a mixture (a mixture also logs a warning). Values an
  embedder can derive from passed-through data are left out, such as the
  modified residue, which is the entry sequence at `start`.
- **The adapter reference documents the contract** (`outputSummary` /
  `outputFields` in `src/schema/adapters/adapter-reference.ts`, rendered into
  `docs/src/content/docs/adapter-reference.md` by `pnpm adapters:sync`).
- **A transform never mutates its input.** One response body may feed several
  tracks (the default config shares the proteomics body between both adapters).

### Escape-Hatch API (Programmatic — 20% advanced use cases)

```typescript
/**
 * Runtime API for advanced customisation.
 * Accessed via the <protvista-uniprot> element's JS API.
 */
interface ProtvistaRuntimeAPI {
  /**
   * Register a custom adapter so it can be referenced by name in config.
   * @param name - The adapter name. A taken name throws
   *               `RegistryCollisionError`, except that a built-in adapter
   *               may be overridden once. Registering the same function
   *               (by reference) under the same name again is a no-op.
   * @param fn   - A function: (...rawResponses: any[]) => TrackData.
   */
  registerAdapter(name: string, fn: AdapterFunction): void;

  /**
   * Adapters to register, by name — the declarative form of
   * `registerAdapter`, with the same collision rules. May be set before the
   * element is defined: the value is applied on upgrade, before loading
   * starts. Property only (no attribute).
   */
  adapters?: Record<string, AdapterFunction>;

  /**
   * Hold off loading. Configure the element (register kinds, themes,
   * components, set `viewerConfig`), then clear it to load. Reflected as
   * the `suspend` attribute.
   */
  suspend?: boolean;

  /**
   * Register a custom semantic kind so community-defined data types
   * can be authored with the same ergonomic `kind:` surface as
   * built-ins, rather than falling back to explicit `component` +
   * `adapter` pairs.
   *
   * Example:
   *   api.registerSemanticKind("crispr-guides", {
   *     component: "nightingale-track-canvas",
   *     adapter:   "my-crispr-json",
   *     rendering: { shape: "diamond", color: "#8e44ad" },
   *   });
   *
   *   // then in config:
   *   - kind: crispr-guides
   *     data: guides
   *
   * @param name - Unique kind name (must not collide with built-ins).
   * @param def  - The component/adapter pair and optional default rendering.
   */
  registerSemanticKind(name: string, def: SemanticKindDefinition): void;

  /**
   * Register a custom colour-scale theme (see `ColorScaleConfig.theme`).
   */
  registerTheme(name: string, stops: ColorStop[]): void;

  /**
   * Provide data directly for a specific track, bypassing URL fetching.
   * Used with DataSourceDescriptor.from = "custom".
   * @param groupId - The group's `id`.
   * @param trackId    - The track's `id`.
   * @param data       - Data conforming to the track's expected Representation.
   *                     Must be an array or a plain object; primitives
   *                     (null, undefined, strings, numbers) are rejected
   *                     with a console.warn and the call is ignored.
   */
  setTrackData(groupId: string, trackId: string, data: unknown): void;

  /**
   * Clear the click highlight on every track and the 3D structure, as Escape
   * or a click on empty track space does. Sends a `change` event with
   * `eventType: 'reset'` and `highlight: null`, unless nothing is highlighted.
   */
  clearHighlight(): void;

  /**
   * Configuration input — three ways to mount a viewer config.
   * Precedence (highest first):
   *   1. `viewerConfig` property — pass a parsed ProtvistaViewerConfig object
   *   2. `config-src` attribute — URL or file path to a YAML/JSON config
   *   3. Built-in bundled default config
   *
   * When `viewerConfig` is set, `config-src` and the default are ignored.
   * When only `config-src` is set, it is fetched and parsed.
   * If neither is set, the bundled default applies.
   */
  viewerConfig?: ProtvistaViewerConfig | string; // property access
  // Also available as HTML attribute: <protvista-uniprot config-src="./config.yaml">

  /**
   * Opt-out for the library's built-in click popover. When present as
   * an HTML attribute (e.g. `<protvista-uniprot notooltip>`), the
   * popover display is disabled while the rest of the viewer functions
   * normally. Consumers that render their own tooltip UI (React
   * overlay, custom panel, etc.) listen for the Nightingale `change`
   * event and pair that with `notooltip` to take full control of the
   * per-datapoint surface. This event-listener pattern is the
   * canonical path for rich / interactive / stateful tooltips — the
   * library does not ship a programmatic per-kind override registry.
   */
  notooltip?: boolean; // also reflected as an attribute: <protvista-uniprot notooltip>

  /**
   * Replace the entire viewer configuration at runtime.
   * Triggers a full re-render.
   */
  setConfig(config: ProtvistaViewerConfig): void;

  /**
   * The viewer as a PNG, without its controls or the 3D structure.
   * `scale` is image pixels per CSS pixel (default 3). The `image-export`
   * attribute adds a "Download image" button that calls it.
   */
  exportImage(opts?: { scale?: number }): Promise<Blob>;

  /**
   * Subscribe to viewer events (selection, zoom, data-loaded).
   */
  on(event: string, callback: (detail: unknown) => void): void;
}

interface SemanticKindDefinition {
  component: ComponentName;
  adapter: AdapterName;
  rendering?: RenderingOptions;
}

type AdapterFunction = (...rawResponses: any[]) => unknown | Promise<unknown>;
```

### Error events (`protvista-error`)

Every error that the viewer surfaces to a user is *also* dispatched as a
bubbling `CustomEvent('protvista-error', …)` on the `<protvista-uniprot>`
element, so an embedder (the UniProt website, a host page) can route it
into its own toast / modal / analytics with a single listener alongside
`on()`. This is additive: the existing developer-facing `console.warn` /
`console.error` output is unchanged. The event fires for every *broken*
failure the viewer classifies (see below) — a track that is merely
*missing* (an HTTP 4xx) is treated as "no data" and fires nothing.

```typescript
type ProtvistaErrorPhase =
  | 'config'              // config validation / parse failure (mount panel)
  | 'sequence'            // no usable sequence for the accession (mount panel)
  | 'track-fetch'         // a track's URL failed (network / HTTP 5xx / unparseable)
  | 'set-track-data'      // misuse of the setTrackData() escape hatch
  | 'transform-calculate' // a `calculate` expression threw (see transform-engine.md)
  | 'tooltip-field-miss'  // an authored dataTooltip names a field no record on the track carries
  | 'image-export';       // the "Download image" button could not make the image

interface ProtvistaErrorDetail {
  phase: ProtvistaErrorPhase;
  /** Populated for `config`; the full ConfigValidationError.issues[]. */
  issues: ValidationIssue[];
  /** Whatever is relevant to the phase. `accession` is always present when set. */
  context: {
    groupId?: string;
    trackId?: string;
    accession?: string;
    url?: string;
    status?: number;                            // http failures only
    errorKind?: 'network' | 'http' | 'parse';   // track-fetch: how it failed
    fields?: string[];                          // tooltip-field-miss: the unknown fields, in template order
  };
}

// Embedder usage — one listener for every flavour:
element.addEventListener('protvista-error', (e: CustomEvent<ProtvistaErrorDetail>) => {
  switch (e.detail.phase) {
    case 'config':      showValidationModal(e.detail.issues); break;
    case 'track-fetch': analytics.trackFailure(e.detail.context); break;
    // …
  }
});
```

The `phase` vocabulary intentionally aligns with the
`ValidationIssueCode` taxonomy where the two overlap, so consumers switch
on one stable set of strings. `transform-calculate` is reserved for the
transform engine; when it lands it emits through the same event seam.
`tooltip-field-miss` is emitted: an authored `dataTooltip` references a
field no record on the track carries. It is a warning (event and console,
never a badge or the panel, even under `strict`), and its single issue
carries `code: 'tooltip-field-miss'`, `severity: 'warning'` and the track as
its `path`.

A track's data fetch can fail three ways. The viewer draws one line —
**broken** (surface it) vs **missing** (hide it) — because the goal is to
let people know when things are *broken*, not when data is simply absent:

- **`network`** — the request never got a response (blocked, offline,
  DNS, CORS, timeout). **Broken → surfaced** as a `⚠` badge (with a Retry
  button), because it signals the environment/integration is broken.
- **`http` 5xx** — server error. **Broken → surfaced** for the same
  reason (with a Retry button).
- **`parse`** — a 2xx response whose body failed to parse. **Broken →
  surfaced** (no Retry — re-fetching an unparseable body is deterministic).
- **`http` 4xx** — **missing → hidden.** For a per-entity endpoint a 4xx
  (a 404 is the common case) just means "no data for this accession", so
  it is treated exactly like an empty 2xx response: the track has no data
  and is hidden, with no badge, **no `protvista-error` event**, and no
  panel. This is deliberate and not configurable — surfacing "missing"
  would be noise.

Surfacing broken failures is unconditional — there is no opt-in flag. One
knob tunes the *mount panel* promotion (the developer `console.*` channel
and the `protvista-error` event are unaffected):

- **`strict?: boolean`** — when `true`, every broken warning (empty
  sequence, per-track fetch failure, `setTrackData` misuse) is promoted to
  a mount-level failure shown in the error panel, so silent hides fail
  loudly while a config is being authored. Default `false`. (A 4xx is
  "missing", not a warning, so `strict` does not promote it.)

Config-validation and sequence failures always render a visible
`role="alert"` panel (summary + collapsible issue list), replacing the
previous silent blank render, and move focus to the panel. Because these
failures leave nothing to fall back to, the panel offers no dismiss
control; a warning promoted to the panel under `strict` (where a working
viewer exists underneath) is dismissible and restores focus on close.

The **sequence** fetch (the top-level `loadEntry` call that establishes the
protein length) applies the same broken-vs-missing distinction as the
per-track fetches — because the mount can't hide itself, both still render
a panel, but the wording and affordance differ:

- **Broken sequence** (`network` / HTTP `5xx` / unparseable body) — the
  data service is unreachable or failing, so the accession may be perfectly
  valid. The panel reads _"Couldn't load 'X' — the UniProt data service is
  unreachable or failing. This is usually temporary."_ and offers a
  **Retry** button that re-runs the mount (re-fetching the sequence and all
  tracks in place, no page reload). The `protvista-error` `sequence` event
  carries `context.errorKind` (and `status` for HTTP).
- **Missing sequence** (HTTP `4xx`, or a `2xx` body with no `sequence`
  field) — this accession has no entry. The panel reads _"No UniProt entry
  found for 'X'. Check that the accession is correct."_ and offers no Retry
  (a 404 is deterministic). The event still fires so embedders can react.

## Relationship to 3D viewers (MolStar & SVS)

Deep integration with structural viewers like MolStar, and with the emerging [SeqViewSpec (SVS)](https://molstar.org/mol-view-spec) standard being drafted by the Mol\* team, is an explicit non-goal for this grant. Following discussion with the Mol\*/SVS developers, ProtVista will not reshape its configuration schema, event model, or runtime around SVS at this time. SVS is a moving upstream specification, and committing to a preemptive shape during the grant would risk churn with no proportionate user benefit. Broader cross-viewer alignment remains a worthwhile long-term goal and will be revisited post-grant, on whatever the then-current SVS draft recommends.

Within the grant, ProtVista is free to cherry-pick individual concepts from SVS where they serve the low-friction-authoring goal on their own merits — independent of any eventual full-protocol adoption. The semantic `kind` field in this spec is one such borrowed idea: it gives config authors a stable, domain-level vocabulary (`"variants"`, `"alphafold-confidence"`, and so on) that survives renderer changes, which is valuable whether or not SVS ever ships. Further individual SVS concepts will be evaluated case by case against the same criterion: does this make ProtVista easier for a bench scientist to use today?

The existing `nightingale-structure` component continues to provide 1D↔3D coordination via its internal SIFTS path, unchanged by this spec.

## Serialisation Formats

The schema is format-agnostic at the semantic level — a config is a plain JavaScript object regardless of how it's serialised. Two formats are supported:

- **YAML** is the recommended authoring format. It supports comments, unquoted keys, and block scalars (`|`) for multiline Markdown `dataTooltip` templates.
- **JSON** is the canonical wire format. The published JSON Schema validates both forms equally — YAML is parsed to a plain object, then validated against the same schema. JSON configs remain fully supported for tooling, programmatic generation, and environments without YAML.

All examples in this spec are shown in YAML form first with the JSON equivalent below. Pick whichever format suits your workflow; the resulting viewer behaviour is identical.

## Accessibility

Accessibility is a grant-level commitment (see the OMP) and is baked into the schema's built-in vocabulary rather than left to individual config authors:

- **Colour-blind-safe defaults.** The built-in colour themes referenced from `colorScale.theme` — `alphafold-ramp` (pLDDT confidence) and `alphamissense-ramp` (pathogenicity) — are published as accessibility-reviewed palettes. Authors who rely on semantic kinds (`alphafold-confidence`, `alphamissense-pathogenicity`) or name a built-in theme get WCAG-compliant colouring for free. Explicit `stops:` escape-hatch gradients remain authorable, but shift the accessibility responsibility to the author and should be used only when no built-in theme fits.
- **Keyboard-accessible legends.** Colour-scale legends rendered from `ColorScaleConfig` are keyboard-focusable and announce their `label` via `aria-label`. The `label` field on `ColorStop` is the accessible name — authors who register custom themes via `registerTheme()` should supply labels for every stop, not only for legend clarity but for screen-reader output.
- **Tooltip semantics.** Track- and group-level `description` fields render as plain-text native HTML `title` attributes — no Markdown, no HTML — so screen readers pick them up via the browser's default a11y path. Track- and group-level `label` fields render through `@markdoc/markdoc` restricted to an inline surface (emphasis, code, links, and the `{% help %}` help-popover tag); block-level markup is rejected so a label stays a single semantic line, and link `href`s pass the same URL allowlist as tooltip content. Per-datapoint `dataTooltip` content flows through `@markdoc/markdoc` to produce HTML preserving the Markdown's semantic structure (headings, emphasis, lists) rather than flattening to a styled `<div>`. Field interpolations are HTML-escaped at the boundary so those semantic tags stay intact for screen readers. Per-datapoint tooltips are displayed as click-triggered popovers (not hover-triggered) with `role="tooltip"` and `tabindex="-1"`. Focus moves into the popover on open and is restored to the previously-focused element on close (Escape key, outside click, or scroll). The popover is dismissed by Escape, outside-click, or any document scroll.
- **Library defaults are compact.** The built-in `tooltipDefaults` registry ships small declarative specs per `SemanticKind`, while the no-spec fallback now surfaces a little more of the adapted payload. Product-specific rich rendering (evidence icons, taxonomy lookups, React overlays, …) still lives in consumer code via the Nightingale `change`-event pattern paired with `notooltip` on the element.
- **Sensible out-of-the-box fallback.** Tooltip precedence is: non-empty `item.tooltipContent` supplied by an adapter, then `track.dataTooltip`, then `tooltipDefaults[kind]`, then auto-fallback. When the auto-fallback runs, it renders through Markdoc and emits at most ten rows in this order: `type`, `description`, position (`start | begin` plus `end`, collapsed to `Position` when equal), variant sequence (`wildType` plus `alternativeSequence | variant`), `consequenceType`, `clinicalSignificances`, `score`, `xrefs`, `evidences`, then remaining top-level scalar fields such as values added by `calculate` transforms. Missing fields drop out; an item carrying none of them stays empty. Xrefs become links only when the entry carries a URL that passes the tooltip URL allowlist (`http:`, `https:`, `mailto:`, or relative URL forms).
- **No colour-only encoding.** `RenderingOptions.shape` exists partly so tracks can encode distinctions redundantly (e.g. shape _and_ colour) rather than colour alone. Config authors building custom tracks are encouraged to use shape or label text as a secondary channel alongside colour.

## React host integration

Rich, stateful, product-specific tooltips (evidence icons, taxonomy lookups, cross-links into an app's own routing, React components) are not a config concern. The library offers exactly two paths for the per-datapoint tooltip surface, and there is no in-between — no programmatic per-`kind` override registry ships:

1. **Declarative tooltips (library-owned).** Authored in YAML as `dataTooltip` (`kind: fields` or `kind: markdown`, or the bare-string shorthand) and rendered by the library's built-in Floating-UI click popover. See [Author tooltips](https://ebi-webcomponents.github.io/protvista/data-tooltip).
2. **Consumer-owned tooltips (host-owned).** The React host sets `notooltip` on the element, listens for the Nightingale `change` event, and renders its own overlay at the reported coordinates. This is the canonical path for React adopters and the contract is normative below.

A tutorial-flavoured walkthrough with a copy-pasteable minimal example lives at [Rich tooltips in React](https://ebi-webcomponents.github.io/protvista/react-integration); this section is the normative contract.

### The `notooltip` attribute

`notooltip` (boolean attribute, JS property `notooltip`, default `false`) disables the built-in popover's DOM mount — the library's click-tooltip controller stays quiet and never appends its `<div role="tooltip">` to the light DOM. A React host that renders its own overlay always wants `notooltip` set, so the two tooltip surfaces don't both appear on a click.

`notooltip` does **not** suppress `feature.tooltipContent` resolution. The tooltip-content pipeline runs during data loading regardless of the attribute, so the pre-rendered declarative HTML string is still attached to each item and is still readable off the `change` event (`detail.feature.tooltipContent`). A consumer that wants the library's declarative string — but rendered inside its own overlay chrome — can set `notooltip` and read `tooltipContent` straight off the event.

### The `change` event contract

Attach a `change` listener to the `<protvista-uniprot>` element. Its `detail` carries:

- **`eventType`** — one of `'click'`, `'mouseover'`, `'mouseout'`, `'reset'`, re-exposed on the viewer's `change` event from the underlying Nightingale track (`@nightingale-elements`), except `'reset'`, which the viewer sends. This vocabulary is load-bearing:
  - `'click'` — the user clicked a feature. Open (or replace) your tooltip.
  - `'mouseover'` / `'mouseout'` — hover enter/leave over a feature. Drive host hover state if you want hover tooltips; ignore otherwise.
  - `'reset'` — the highlight was cleared, by a click on empty track space, Escape or `clearHighlight()`. Carries `highlight: null` and no `feature`, `coords` or `track`. Treat it as a dismissal.

  uniprot-website encodes the dismissal set as `hideTooltipEvents = new Set([undefined, 'reset', 'click'])` — a bare event with no `eventType` (`undefined`), a `reset`, and a fresh `click` all dismiss the current overlay (the `click` then re-opens for the newly clicked feature). Everything else is a hover signal.
- **`feature`** — the full adapter-output item for the interacted datapoint, including any `tooltipContent` the library pre-computed.
- **`coords`** — an `[x, y]` tuple in **page coordinates** (`pageX`/`pageY` — viewport-relative *plus* the current scroll offset). To position against the viewport (what Floating UI and `position: fixed` expect), subtract `window.scrollX` / `window.scrollY`, exactly as the built-in popover does. If you instead render into an absolutely-positioned container that already lives in page-coordinate space, use `[x, y]` unchanged.
- **`track`** — where the event came from, added by the viewer before any other listener runs (its host listener is registered in the capture phase, in the constructor):
  - `rowId` — the group id, or a standalone track's own id;
  - `trackId` — the track id, or `null` when the event came from a collapsed group's aggregate;
  - `kind` — the track's semantic kind after `extends` merging, or `null` (always `null` for an aggregate);
  - `sourceTrackId` / `sourceKind` — the track that produced `feature`, read from the feature's source tag. Present for every feature the viewer loaded, so a click in a collapsed group says which track the item came from. A collapsed graph group (`nightingale-linegraph-track`, `nightingale-colored-sequence`) draws only its first non-`detailOnly` track, and its points carry no tag, so its events name that track. `sourceKind ?? kind` is the kind to build a tooltip for.

  The source tag is a non-enumerable property under `PV_SOURCE` (`Symbol.for('protvista-uniprot.source')`), readable with the exported `getFeatureSource(feature)`. It never appears in `Object.keys`, `JSON.stringify` or object spread.

Zoom and pan events carry no `track`, only the new range as `display-start` / `display-end`, the keys Nightingale sends. The viewer records them, so a re-render keeps the user's zoom.

The viewer also normalises two Nightingale inconsistencies on the same event: `nightingale-linegraph-track` spells the field `eventtype`, which is copied to `eventType`; and its click carries neither `feature` nor `coords`, so the viewer fills `feature` with each series' point at the clicked position (keyed by series name, as its `mouseover` already sends), plus a `tooltipContent` listing them, and `coords` from the pointer event.

The `change` payload (`eventType`, `feature`, `coords`, `track`) is part of the viewer's stable compatibility surface — see [`docs/architecture-audit.md`](../docs/architecture-audit.md). Its type is exported as `ProtvistaChangeEventDetail`.

### Rendering the overlay

The host owns the overlay entirely — JSX, lifecycle, and styling. Render it into a portal or a Floating-UI-positioned `<div>` anchored at `coords`, show it on `click`, and hide it on the `{undefined, 'reset', 'click'}` dismissal set above. The library contributes only the event and the (optional) pre-rendered `tooltipContent`.

Two interaction edge cases worth knowing:

- **Collapsed group aggregates.** A click on a collapsed group's aggregate track opens a tooltip *without* a highlight state change — distinct from a click on an expanded detail track, which also toggles the highlight. Hosts that key any behaviour off the highlight should not assume every tooltip-opening click carries one.
- **Bring-your-own-data kinds.** Consumers pairing generic semantic kinds (e.g. `linegraph`) with a React host are a primary audience for this pattern — the event contract is identical regardless of `kind`.

### React 19 note

The mount/unmount of the `change` listener is naturally expressed as a single ref callback that returns its cleanup function (React 19). Prefer that shape over the older split-`useEffect` mount/unmount pair; new adopters should not copy the split form as canonical. The worked example in [Rich tooltips in React](https://ebi-webcomponents.github.io/protvista/react-integration) shows both.

React 19 is the supported React target:

- **JSX typings.** `import type {} from 'protvista-uniprot/react'` declares both elements in `React.JSX.IntrinsicElements`. Props use the **attribute** spelling (`notooltip`, `suspend`, `no-persist-layout`, `config-src`, `no-table`, `selected-id`, `color-theme`). React 19 sets attributes on an element that isn't defined yet, and HTML lowercases attribute names. The typings need `@types/react` 19 or later, which the package declares as an optional peer dependency. React 18 isn't supported: it writes `suspend={false}` as an attribute, which still suspends.
- **Object-valued props** (`viewerConfig`, `adapters`, the structure element's `data`) only work as properties. React 19 sets them as properties when the element is already defined at render time, so import the element before rendering it. On an undefined element React stringifies them into an attribute such as `adapters="[object Object]"`, and the value is lost. Each element `console.warn`s once when it finds such an attribute. A ref works on an undefined element because the element picks the property up on upgrade. On an already-defined element, a ref runs after `connectedCallback`, which is too late for a config that names a custom adapter.
- **StrictMode.** Registering the same value again is a no-op, compared by reference. Adapters, kinds and themes defined once at module scope therefore survive a double-invoked setup. An inline function or object literal is a new value on every run, and the second registration throws `RegistryCollisionError`.

## Package surface

`protvista-uniprot` serves any embedder. uniprot-website motivated much of the runtime API, but it isn't the requirement: each public entry point and type must make sense for a generic embedder rendering its own UI on top of the element.

| Entry point | What it is |
| --- | --- |
| `protvista-uniprot` | Self-registers both elements. Exports `filterConfig`, `colorConfig` and `ProtvistaUniprotStructure`. Also exports `PV_SOURCE`, `getFeatureSource`, and types for the library's own API: `ProtvistaViewerConfig`, `AdapterFunction`, `TooltipSpec`, `ProcessedStructureData`, `ProtvistaChangeEvent`, `ProtvistaChangeEventDetail`, `ProtvistaEventType`, `ProtvistaTrackOrigin` and `FeatureSource`. |
| `protvista-uniprot/config` | `filterConfig` / `colorConfig` with no element and no side effects (`config-subpath-purity.spec.ts`). |
| `protvista-uniprot/structure` | `<protvista-uniprot-structure>` alone, without the track viewer. |
| `protvista-uniprot/react` | Types only: the JSX declarations above. |

Two things are deliberately **not** public:

- **Per-kind feature shape types**, such as a `FeatureByKind` map from kind to adapter output. Exporting them would make every field a consumer reads part of the public type contract, which ties the library to one consumer's needs. Consumers type what they read themselves. `ProtvistaChangeEventDetail` is generic over its `Feature` for this reason. The adapter reference documents output fields in prose (see [Provider adapter output](#provider-adapter-output)).
- **HTML escaping helpers.** The built-in tooltips' `escapeHtml` / `sanitizeUrl` stay internal. An embedder that builds HTML strings uses its own helper or DOMPurify.

## Security and trust model

The viewer runs in the embedder's browsing context and inherits the embedder's CSP and same-origin policy. The schema does not introduce new privilege — it only declaratively names the network destinations the viewer will fetch.

- **`from: url` fetches** honour the browser's CORS rules: a `sources` entry pointing at a different origin works only if that origin sets appropriate CORS headers. The viewer never attempts to proxy, cache, or bypass this.
- **`from: file` fetches** resolve to `fetch()` against the same origin as the hosting page — they are not filesystem reads in the Node sense. In practice, this means the HTML page and its sibling data files must be served from the same origin (e.g. a local web server, or a file hosted on a static site); opening `index.html` directly via `file://` will fail same-origin checks on most browsers.
- **`from: inline` data** never triggers a fetch and is the most trustworthy form for offline / local-dev use.
- **`from: custom` data** is injected by the embedder via `setTrackData()`; the trust posture is whatever the embedder applies to its own data.
- **Template variables** (`data-*` attributes, `variables:`, `accession`) are URL-encoded before substitution, so a hostile value cannot add a path segment, query string or fragment to a data URL. A value of exactly `.` or `..` is refused rather than encoded, because the URL parser treats it (and `%2E%2E`) as a dot-segment that climbs out of the template's path; so is malformed Unicode. `{accession}` is restricted to `[A-Za-z0-9_-]{1,32}`. Encoding protects URL *structure* only — an embedder that copies untrusted input (a query parameter, say) into a `data-*` attribute still decides which value is requested within that structure.
- **`sequence:` references** are fetched at config-load time, after the config validates, with the same 2 MiB body ceiling and trust posture as `extends`: the default fetcher is `globalThis.fetch`, an embedder can supply its own (`sequenceFetcher`), and the body is parsed as FASTA, never evaluated. A FASTA header is author data, not markup: it is Markdoc-escaped wherever it is substituted into a label, so it cannot inject a link or a tag. Otherwise a `sequence:` viewer makes no request of its own — no entry fetch, no structure lookups — which makes it usable offline.
- **`extends` resolution** can transitively introduce fetches at config-load time. The default fetcher accepts URLs (`http(s)://…`) and file paths (`/…`, `./…`, `../…`) and enforces a 2 MiB body ceiling; bare names are rejected unless the embedder supplies an `opts.resolver` that maps them to a parsed config. Authors are trusting the contents of whatever URL or file they name in `extends:` — including the `sources` URLs that target will introduce. Adopters who expose `extends:` values to end-users (dashboarding tools, admin UIs) should wrap the loader with their own origin allow-list before handing URLs on.
- **Tooltip HTML** flows through Markdoc's own safe renderer — the document never reaches a raw `innerHTML` seam. User-interpolated data in `{% $field %}` placeholders is HTML-escaped before entering the Markdoc pipeline, so a malicious adapter payload cannot smuggle `<script>` into a tooltip. Authors registering custom adapters via `registerAdapter()` should nevertheless treat adapter output as the same trust level as the upstream data source. Consumers rendering their own tooltip UI via the Nightingale `change`-event pattern (with `notooltip` on the element to suppress the built-in popover) own their escaping in that path — the library's declarative tooltip pipeline is not in play there.

## Behavior

### Example 1: Minimal config — single group with one URL-sourced track

**Input (YAML — recommended for authors):**

```yaml
accession: P05067 # self-contained; HTML attribute overrides if present

sources:
  features: https://www.ebi.ac.uk/proteins/api/features/{accession}

rows:
  - id: DOMAINS # label defaults to "Domains"
    tracks:
      - id: domain
        kind: features
        filter: DOMAIN # shortcut: keep only items where type == DOMAIN
        data: features # string shorthand — resolves via `sources`
        description: Specific combination of secondary structures organized into a characteristic 3D fold
```

**Input (JSON — canonical wire format):**

```json
{
  "accession": "P05067",
  "sources": {
    "features": "https://www.ebi.ac.uk/proteins/api/features/{accession}"
  },
  "rows": [
    {
      "id": "DOMAINS",
      "tracks": [
        {
          "id": "domain",
          "kind": "features",
          "filter": "DOMAIN",
          "data": "features",
          "description": "Specific combination of secondary structures organized into a characteristic 3D fold"
        }
      ]
    }
  ]
}
```

**Expected output (viewer behaviour):**

The viewer renders a single collapsible group "Domains" (label title-cased from the id) containing one track "Domain". The semantic `kind: "features"` resolves to the `nightingale-track-canvas` component plus the UniProt feature adapter — the author never had to name either. At mount time, the loader resolves the accession (attribute wins, then config), looks up `"features"` in `sources`, substitutes the resolved accession, fetches the response, runs it through the resolved adapter, filters to items where `type === "DOMAIN"`, and feeds the result to the canvas component. No `version`, no `data: []` wrapper, no explicit `from:`, no `label:` — beginner configs collapse to the minimum.

### Example 2: Inline data (no server)

**Input:**

```yaml
rows:
  - id: MY_ANNOTATIONS
    label: My custom annotations
    tracks:
      - id: binding_sites
        label: Predicted binding sites
        kind: features
        data:
          from: inline
          inlineData:
            - { type: BINDING, start: 45, end: 52, description: ATP binding }
            - { type: BINDING, start: 120, end: 128, description: Mg2+ binding }
        description: Binding sites predicted by my pipeline
        rendering:
          color: '#e74c3c'
          shape: diamond
```

**Expected output (viewer behaviour):**

The viewer renders a "My custom annotations" group with a "Predicted binding sites" track. No HTTP requests are made; the two features from `inlineData` are rendered directly as red diamonds on the canvas track. `data` is accepted as a single object (no `[ ... ]` wrapper needed) and `from: inline` explicitly signals that no network fetch should happen.

### Example 3: Full UniProt-equivalent config (excerpt showing rich labels, multi-URL adapter, filter UI)

**Input:**

```yaml
sources:
  features: https://www.ebi.ac.uk/proteins/api/features/{accession}
  variation: https://www.ebi.ac.uk/proteins/api/variation/{accession}
  proteins: https://www.ebi.ac.uk/proteins/api/proteins/{accession}
  alphafoldPrediction: https://alphafold.ebi.ac.uk/api/prediction/{accession}

rows:
  - id: ALPHAFOLD_CONFIDENCE
    # `{% help %}` renders <span data-article-id="…"> for the in-page help popover
    label: '{% help slug="structure_section#alphafold-structural-models" %}AlphaFold{% /help %}'
    tracks:
      - id: alphafold_confidence
        # Markdown link in the label — external links open in a new tab
        label: '[AlphaFold Confidence](https://alphafold.ebi.ac.uk/entry/{accession})'
        kind: alphafold-confidence
        data:
          source: [alphafoldPrediction, proteins] # two-URL adapter
        description: AlphaFold prediction confidence
        dataTooltip: |
          ### AlphaFold Confidence

          **pLDDT:** `{% $score %}`

          Scores above `90` indicate high expected accuracy.

  - id: VARIATION
    label: '{% help slug="variant_viewer" %}Variants{% /help %}'
    tracks:
      - id: variation_graph
        label: Counts
        kind: variant-counts
        data: variation
        description: Variant counts per position

      - id: variation
        kind: variants
        filterUI: nightingale-filter # attaches the variant filter widget
        data: variation
        description: Natural variants including polymorphisms and disease-associated mutations
```

**Expected output (viewer behaviour):**

The AlphaFold group has no `rendering` block because `kind: "alphafold-confidence"` carries the AlphaFold colour ramp as a default preset — authors get the canonical appearance for free. The adapter (resolved from the semantic kind) receives two raw responses (from `alphafoldPrediction` and `proteins`) and produces a coloured-sequence string. The Variation group is similarly terse: `data: variation` is string shorthand that resolves via `sources`; `filterUI: nightingale-filter` attaches the variant filter widget. Labels carry their own rich rendering: the AlphaFold track label is a Markdown link (`{accession}` interpolated, opens alphafold.ebi.ac.uk in a new tab) and the group labels use the `{% help %}` tag to drive the in-page help popover. Authors only write domain language (`"variants"`, `"alphafold-confidence"`) — never Nightingale component names or adapter names.

### Example 4: Extending the EBI default — one line, one new track

**Input (YAML):**

```yaml
# An external lab's config: inherit the published EBI UniProt config,
# then add one custom track in a new group. Nothing else needs to
# be restated — `sources`, `defaults`, all 15 EBI groups, every
# built-in colour theme: all pulled in from the base. The `extends:`
# value is a placeholder — the distribution mechanism for the shipped
# default config is an Open Question below.
extends: '<published-uniprot-default-config-url>'

sources:
  my_hotspots: 'https://my-lab.example.org/protvista/hotspots/{accession}'

rows:
  - id: MY_LAB
    label: My lab
    tracks:
      - id: hotspots
        kind: features
        data: my_hotspots
```

**Expected output (viewer behaviour):**

At load time the loader `fetch()`-es the URL in `extends`, parses it as YAML, merges its `sources`, `defaults`, and 15 groups underneath this config, then appends the `MY_LAB` group at the end of the top-level `rows` list. The user sees the full canonical UniProt viewer with their one extra track tacked on — authored in a handful of lines of YAML. Overriding a specific EBI track is equally cheap: declare a group with the same `id` as one in the base and the merge rules fold it in field-wise. The `extends:` value can equally be a relative file path (`./uniprot-default.yaml`) if the adopter hosts their own copy of the base config.

**Bring-your-own file — point the track at a spreadsheet:**

Instead of a hosted `sources` URL, the same track can point straight at a local delimited file. The `.csv` / `.tsv` / `.bed` extension gives the encoding and `kind: features` gives the records, so no `adapter:` and no `registerAdapter()` glue is needed:

```yaml
rows:
  - id: MY_LAB
    label: My lab
    tracks:
      - id: hotspots
        kind: features
        data: ./hotspots.csv # header: type,start,end,description[,score]
```

At load time the loader recognises `./hotspots.csv` as a file source, fetches it as **text** (not JSON), decodes the rows into the feature records `kind: features` declares, and renders them on `nightingale-track-canvas` exactly as a URL-sourced `kind: features` track would. A `.tsv` file behaves identically. The header row must be `type,start,end,description[,score]`; `start`/`end`/`score` are coerced to numbers.

A `.json` file behaves the same via `features-json`, except the body is fetched as **JSON** (not text): the file must be an array of feature objects — `[{ "type": "DOMAIN", "start": 10, "end": 25, "description": "…", "score": 0.9 }, …]`. The start coordinate may be given as either `start` or `begin` (normalised to `start`); `description` and `score` are optional. A malformed record throws a descriptive, record-and-field-named error (e.g. `features-json: record 2, field "start": expected a number, got string`), which the loader turns into an empty track plus a console warning rather than crashing the viewer.

A `.bed` file behaves the same way via the `bed` adapter, with two format-specific differences: BED is **headerless** (columns are positional — BED3 `chrom,start,end` at minimum, up to BED6 `name,score,strand`), and its coordinates are **0-based half-open**. The adapter shifts them to the viewer's 1-based inclusive convention on the way in (`start = bedStart + 1`, `end = bedEnd`), so a BED interval `100  200` renders as `start: 101, end: 200`. `name` maps to `description`, `score` is passed through verbatim, `strand` and `chrom` are dropped, and every record gets a synthesised `type: BED` so the `filter:` shortcut stays predictable.

> **Note.** CSV, TSV, JSON, and BED all ship today — see [`specs/generic-format-adapters.md`](./generic-format-adapters.md).

### Example 5: Template variables — one config, many species and builds

**Input (YAML):**

```yaml
# Shared baseline values; every mount of this config starts from these.
variables:
  species: human
  build: v2024.12

sources:
  features: 'https://api.example.org/{species}/{build}/features/{accession}'

rows:
  - id: FEATURES
    tracks:
      - id: all
        kind: features
        data: features
```

**Mount (HTML):**

```html
<protvista-uniprot
  accession="P05067"
  data-species="mouse"
  config-src="./species-config.yaml"
></protvista-uniprot>
```

**Expected output (viewer behaviour):**

The `features` track fetches `https://api.example.org/mouse/v2024.12/features/P05067`: `{species}` comes from the `data-species` attribute (which overrides the `variables:` baseline `human`), `{build}` from `variables:`, and `{accession}` from the named attribute. Setting `el.dataset.species = 'rat'` (or `setAttribute('data-species', 'rat')`) later re-runs the data load once, against `…/rat/v2024.12/…`. A mount that omits `data-species` falls back to `human`. If `variables:` didn't define `species` either, validation would warn `Source 'features' references undefined variable '{species}'. …` and, absent a `data-species` at fetch time, the track would load empty without a request.

## Edge Cases & Error Handling

| Scenario                                                                                                                          | Expected Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A `url` data source is **broken** (network error, HTTP 5xx, or unparseable 2xx body)                                              | A `console.warn` is emitted and a bubbling `protvista-error` event (`phase: 'track-fetch'`, with `context.errorKind`) fires. The track shows a `⚠` badge. A collapsed group with any broken track shows a summary badge on its header (all-failed vs partial wording); expanding it reveals the per-track badges. A **Retry** button (re-fetching only the affected track) is offered **only for recoverable failures** — `network` and HTTP `5xx`; a `parse` failure is deterministic, so its badge carries no Retry. `strict: true` promotes the failure to the mount-level error panel. The rest of the viewer renders normally. Surfacing is unconditional — there is no opt-in flag. See _Error events_ under the escape-hatch API. |
| A `url` data source is **missing** (HTTP `4xx`, e.g. a 404 "no data for this accession")                                          | Treated exactly like an empty 2xx response: the track has no data and is hidden. The developer `console.warn` (`HTTP error status: 404 at …`) still fires (that channel is unchanged), but there is **no** user-facing surface — **no** badge, **no** `protvista-error` event, and **no** panel, even under `strict`. The distinction is broken (surface) vs missing (hide); we flag things that are broken, not absent.                                                                    |
| The top-level **sequence** fetch is **broken** (network error, HTTP 5xx, or unparseable body)                                     | The whole viewer can't mount (no protein length), so a `role="alert"` panel shows _"Couldn't load '<accession>' — the UniProt data service is unreachable or failing. This is usually temporary."_ with a **Retry** button that re-runs the mount in place (re-fetching the sequence and all tracks — no page reload). A `protvista-error` `phase: 'sequence'` event fires with `context.errorKind` (+ `status` for HTTP). Same broken-vs-missing distinction as the per-track fetches.        |
| The top-level **sequence** is **missing** (HTTP `4xx`, or a `2xx` body with no `sequence` field — the accession has no entry)      | A `role="alert"` panel shows _"No UniProt entry found for '<accession>'. Check that the accession is correct."_ — no Retry (a 404 is deterministic). The `protvista-error` `phase: 'sequence'` event still fires. Unlike a *missing track* (which hides silently), the mount can't hide itself, so a panel is always shown here.                                                                                                                                                            |
| A `source` (or bare `url`) value is not a URL, not a file path, and does not match any key in `sources`                           | Config validation fails at load time: `"Unknown source key: '<value>' in track <groupId>/<trackId>. Known sources: ..."`. Viewer does not mount.                                                                                                                                                                                                                                                                                                                                        |
| `adapter` name does not match any built-in or registered adapter                                                                  | Config validation fails: `"Unknown adapter: <name> in track <groupId>/<trackId>. Did you forget to call registerAdapter()?"`.                                                                                                                                                                                                                                                                                                                                                           |
| A bring-your-own **CSV/TSV** file has a malformed header or row (a missing/duplicate required column, a non-numeric coordinate, or a ragged row) | The decoder throws a descriptive error naming the author's own file, the reading applied to it, the offending row (by 1-based line number, header = line 1) and — where meaningful — the column: e.g. `./hits.csv (parsed as CSV): row 3, column "start": expected a number, got "abc"`, `./hits.csv (parsed as CSV): missing required header column "end"`, or `./hits.csv (parsed as CSV): row 4 is ragged — expected 4 columns, got 3`. When a missing column is really a delimiter mismatch — a semicolon export from Excel, a tab file read as CSV, a comma file read as TSV — the message gains a one-line hint naming the delimiter the header seems to use and the fix, e.g. `` ./hits.csv (parsed as CSV): missing required header column "type". Header must contain type, start, end, description[, score]. The header looks tab-separated — read it as TSV: set `format: tsv` (or rename the file to .tsv). ``; the reading itself is never switched. The loader's per-track `try/catch` records the throw in `LoadResult.trackFailures` and renders **that one track empty**; the rest of the viewer renders normally. The element routes the failure as a `track-fetch` error (`errorKind: 'adapter'`, no Retry) to the track's ⚠ badge, the `protvista-error` event and the console, using the decoder's message verbatim. |
| A bring-your-own **JSON** file has a malformed record (not an array, an element that isn't an object, a missing/non-string `type`, a non-numeric `start`/`begin`/`end`, or a present-but-wrong-typed `description`/`score`) | The decoder throws a descriptive error naming the file, the offending 0-based array index and — where meaningful — the field: e.g. `./hits.json (parsed as JSON): record 2, field "start": expected a number, got string`, `./hits.json (parsed as JSON): record 0, field "type": expected a string, got number`, or `./hits.json (parsed as JSON): record 1 is not an object (got string)`. A top-level body that isn't an array throws too: e.g. `./hits.json (parsed as JSON): expected an array of feature records; got object.` Every such throw is routed like the CSV/TSV case above: that one track renders empty and the failure reaches its ⚠ badge, the `protvista-error` event and the console as a `track-fetch` error (`errorKind: 'adapter'`, no Retry). |
| A bring-your-own **BED** file has a malformed line (fewer than 3 tab-separated columns, a non-numeric coordinate/score, or an inverted `chromEnd < chromStart` interval) | The `bed` adapter throws a descriptive error naming the offending line by 1-based physical line number and the BED column: e.g. `./regions.bed (parsed as BED): line 3: non-numeric start coordinate "abc" (BED column 2).`, `./regions.bed (parsed as BED): line 1: expected at least 3 tab-separated columns (chrom, start, end), got 2.`, or `./regions.bed (parsed as BED): line 1: end (4) is before start (5) (BED columns 2–3).`. Blank lines and `track` / `browser` / `#` comment lines are skipped, not errors; a legal **zero-length** feature (`chromStart == chromEnd`, an insertion point) is kept and rendered as a single-base point (`start == end`) rather than treated as inverted. Handled exactly like the CSV/TSV case above: that one track renders empty while the rest of the viewer renders normally, and the failure is routed as a `track-fetch` error (`errorKind: 'adapter'`) to the ⚠ badge, the `protvista-error` event and the console. |
| A bring-your-own **CSV/TSV/JSON** feature file carries extra columns — `color`, a `pmid`, or a `tooltipContent` column | Every extra column is kept on the record for `dataTooltip` (a delimited cell as the string it was; `''` when blank). `color` / `shape` / `fill` / `opacity` style that one feature ahead of the track's `rendering:` (left off when blank; a bad `opacity` fails the track). `tooltipContent`, `locations`, `residuesToHighlight` and `Object.prototype` names are dropped, as is a `shape` value that is an `Object.prototype` name (`valueOf`); that, and any `color` / `fill` a browser will not paint (kept), is reported once per track per load as a `protvista-error` with `phase: 'track-data'`, `severity: 'warning'` and issue code `data-field-ignored` / `unpaintable-color`, plus a `[protvista] …` console line. No ⚠ badge and no panel, even under `strict`: the track renders as written. |
| A `data:` string shorthand is a file path with an **unrecognised extension** (e.g. `./notes.gff`)                                   | Not a known generic format, so it falls through to the sources-key rule: config validation fails with `"Unknown source key: './notes.gff' in track <groupId>/<trackId>. Known sources: ..."`. Use a hosted URL, a supported extension (`.csv` / `.tsv` / `.json` / `.bed`), or the object form with an explicit `format:`.                                                                                                                                                                                    |
| `kind` (semantic) value is not in the semantic-kind vocabulary and is not registered                                              | Config validation fails: `"Unknown semantic kind: '<value>' in track <groupId>/<trackId>. Valid values: .... Register custom kinds with registerSemanticKind()."`.                                                                                                                                                                                                                                                                                                                      |
| A track has no `kind`, no `component`, and the parent group has no `component`                                                    | Config validation fails: `"Track <groupId>/<trackId> has no 'kind' or 'component'. Set a semantic 'kind' (e.g. 'features') or provide 'component' explicitly."`.                                                                                                                                                                                                                                                                                                                        |
| A `dataTooltip` template references a field that does not exist on the adapter's output                                           | That placeholder renders as an empty string (a `fields` row drops out). After the track's data loads, a single summary `console.warn` (`[protvista-uniprot] Track <groupId>/<trackId>: dataTooltip references unknown fields: …`, or `Track <trackId>: …` for a standalone row) lists every field absent from all of the track's records, and a `tooltip-field-miss` `protvista-error` (`severity: 'warning'`) fires. Never per data point; the viewer does not fail. |
| A `dataTooltip` template contains `<script>` or other dangerous HTML                                                              | For `kind: fields` and `kind: markdown`: all interpolated data from `{% $field %}` placeholders is HTML-escaped before rendering. Scripts and other raw markup are dropped. URL allowlist: absolute `http:`, `https:` and `mailto:` URLs and URLs starting with `/`, `#` or `?` are allowed (a protocol-relative `//host/…` one is an off-site link); `javascript:`, `data:` and bare relative paths are refused. A refused URL in a Markdown link collapses to `href=""`, and `{% link href=$field %}` renders its text with no `<a>`. Consumer-owned tooltips (`change`-event pattern + `notooltip` on the element) are outside this trust envelope — the consumer is responsible for its own escaping.                                                                                                                                                         |
| `colorScale.theme` references a name that is not built-in or registered                                                           | Config validation fails: `"Unknown colorScale theme: '<name>'. Registered themes: ..."`.                                                                                                                                                                                                                                                                                                                                                                                                |
| `colorScale` has neither `theme` nor `stops`                                                                                      | Config validation fails: `"colorScale must specify either 'theme' or 'stops' ..."`.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `version` is explicitly set to an unsupported value                                                                               | Validation fails: `"Unsupported config version: '<value>'. Supported: '1.0'."`. Omitting `version` is allowed (defaults to "1.0").                                                                                                                                                                                                                                                                                                                                                      |
| A group has zero tracks                                                                                                           | Validation warning emitted; group is skipped (not rendered).                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Every track in a group is `detailOnly`                                                                                            | Validation warning (`all-tracks-detail-only`): `"Group <groupId>: every track is marked detailOnly, so the collapsed aggregate has nothing to draw. Un-mark at least one track."`. The config still loads; the group's inferred component falls back to `nightingale-track-canvas` and its collapsed view is empty. Applies whatever the group's `component:` is, and to a single-track group too.                                                                                          |
| `detailOnly` on a standalone track                                                                                                | Validation warning (`detail-only-standalone`): `"Track <trackId>: detailOnly has no effect on a standalone track (there is no group aggregate)."`. The flag is ignored.                                                                                                                                                                                                                                                                                                                  |
| `rendering.color`, `shape`, `layout` or `colorScale` on a track (or group) whose built-in component can't use it | Validation warning (`rendering-field-ignored`): `"Track <path>: rendering.<field> has no effect on <component>; only <component> …"` (`Group <groupId>: … has no effect on any of its tracks …` when nothing the group's value reaches can use it). The config loads and the field is ignored. Only `nightingale-track-canvas` reads `color`, `shape` and `layout`; only `nightingale-colored-sequence` reads `colorScale`. Not raised for `defaults.rendering`, nor for a consumer component. |
| `from: inline` with `inlineData` missing or null                                                                                  | Validation fails: `"inlineData is required when 'from' is 'inline' in track <groupId>/<trackId>."`.                                                                                                                                                                                                                                                                                                                                                                                     |
| `from: custom` but `setTrackData()` never called at runtime                                                                       | Track renders as empty/hidden. A `console.info` is emitted after initial load: `"Track <groupId>/<trackId> is 'from: custom' but no data was provided via setTrackData()."`.                                                                                                                                                                                                                                                                                                            |
| `extends` target cannot be fetched (404, file missing, or value is neither a URL nor file path and no `opts.resolver` handled it) | Validation fails: `"Cannot resolve extends: '<value>'. ..."`. Viewer does not mount.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `extends` chain contains a cycle                                                                                                  | Validation fails: `"Circular extends: <a> → <b> → <a>"`. Viewer does not mount.                                                                                                                                                                                                                                                                                                                                                                                                         |
| `extends` target is fetched but fails to parse (malformed JSON/YAML)                                                              | Validation fails: `"Failed to parse extends target '<name>': <parse error detail>"`. The target name (URL or file path) is included so the author can identify which file in a multi-level chain is broken. Viewer does not mount.                                                                                                                                                                                                                                                      |
| `extends` target exceeds 2 MiB when fetched                                                                                       | Validation fails with a size-exceeded error. The default fetcher checks both the HTTP `Content-Length` header and the final decoded response length to prevent DoS from attacker-controlled servers. Adopters can supply a custom `opts.fetcher` with their own size policy.                                                                                                                                                                                                            |
| Duplicate `id` values within a group's tracks (after merge)                                                                       | Validation fails: `"Duplicate track id '<id>' in group '<groupId>'."`.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Duplicate group `id` values (after merge)                                                                                         | Validation fails: `"Duplicate group id '<id>'."`.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `filter` shortcut is specified but adapter returns no items matching that type                                                    | Track is hidden. Group is hidden if all sibling tracks are also empty.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Config JSON is syntactically invalid                                                                                              | Standard JSON parse error surfaced to the consumer.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Config contains `{accession}` placeholders but no accession was provided via attribute or config                                  | Validation fails: `"Config contains {accession} placeholders but no accession was provided via attribute or config."`                                                                                                                                                                                                                                                                                                                                                                   |
| Config sets both `accession:` and `sequence:`                                                                                     | Validation fails (`accession-and-sequence`): `"This config sets both 'accession:' and 'sequence:'. Use 'accession:' to show a UniProt entry, or 'sequence:' to show your own protein — not both."` The element's `accession` attribute beside a `sequence:` config fails the same way, with a message naming the host attribute; a later attribute change on a sequence-mode element re-resolves the config and reports it. |
| A mounted element has neither an accession (attribute or config) nor a `sequence:`                                                | The loader fails with `missing-protein` (`"Nothing to show: set 'accession:' (a UniProt entry) or 'sequence:' (your own protein), or the element's accession attribute."`), replacing any `missing-accession`. The config panel shows it. A bare `validateConfig` accepts the protein-less template. |
| `sequence:` holds more than one FASTA record, no residues, or a character outside A–Z                                             | Validation (inline) or loading (file) fails with `invalid-sequence`, naming the input — `./x.fasta (parsed as FASTA): contains 2 records; the viewer shows one protein. …` — and, for a bad character, its 1-based residue position. |
| `sequence:` names a FASTA file that 404s or can't be fetched                                                                      | `cannot-resolve-sequence`: `"Could not load the sequence file './x.fasta': HTTP 404 Not Found."` A config error, so the panel offers no Retry. |
| A track in a `sequence:` config needs UniProt (an `{accession}` data URL, an AlphaFold / AlphaMissense adapter, an `{accession}` label link) | Validation fails with one `needs-accession` per track: `"Track <path> needs UniProt data: <reason>. With 'sequence:' only file, inline and custom sources work."` When the tracks came through `extends:`, one more issue at `/extends` says to start from a blank config instead. |
| Both the HTML attribute and the config file specify `accession`                                                                   | The HTML attribute wins. No warning — this is the expected reuse pattern (one config, many entries).                                                                                                                                                                                                                                                                                                                                                                                    |
| A data URL (`sources` value or descriptor `url:`) uses a `{token}` that `variables:` doesn't define and that isn't `{accession}`    | Validation warning (`missing-variable`), at `/sources/<name>` or the track path: `"Source '<name>' references undefined variable '{<token>}'. Define it in top-level 'variables:' or pass it as a data-<token-in-kebab-case> attribute at runtime."` (`Track '<groupId>/<trackId>' …` for a URL on the track itself). The attribute is named in the kebab case `dataset` maps back to the token, so `{datasetId}` names `data-dataset-id`. The config still loads. The element passes its current `data-*` names to validation, so a token the host supplies is not reported.                                                                         |
| A data URL's `{token}` resolves against none of `variables:`, `data-*`, or `accession` at fetch time                               | That URL is **not fetched**; a developer `console.warn` names the template, the track, and the missing tokens (`Not fetching '<template>' for track <groupId>/<trackId>: undefined variable(s) {<token>}. …`), once per template. The track renders empty — no ⚠ badge, no `protvista-error` (nothing was fetched, so nothing broke) — and every other track loads normally. Setting the missing `data-*` attribute later re-runs the load.                                                       |
| A variable's value is exactly `.` or `..`, or contains malformed Unicode (a lone surrogate)                                         | That URL is **not fetched**; a developer `console.warn` names the template, the track, and the token (`Not fetching '<template>' for track <groupId>/<trackId>: invalid value for {<token>} ('.', '..' and malformed Unicode are refused).`), once per template. As with an undefined token, the track renders empty and every other track loads normally. `{accession}` is unaffected: its character gate already turns such a value into `''`. |
| Both the named `accession` attribute and `data-accession` are set                                                                 | The named attribute wins for `{accession}`. No warning. Changing `data-accession` does not reload. `data-accession` without an accession (named or config `accession:`) or a `sequence:` mounts nothing: `missing-protein`, not `missing-accession`. The element never lets `data-accession` reach a URL.                                                                                                                                                                                                                                                                                                                |

## Design Invariants

These hold across the configuration schema:

**Additive only.** Every change to the schema is a new optional property. Nothing is removed from an existing API. A ProtVista config that worked before any later enhancement (including any future SVS-flavoured work) must continue to work identically after.

**Low-friction authoring is the dominant constraint.** If a proposed change makes the typical user config shorter, clearer, or more copy-paste-able for a bench scientist with no JavaScript, it wins. If it only makes life easier for framework-level integrators at the cost of config authors, it needs a strong reason.

**Config format is independent of any external protocol.** The schema is ProtVista's own shape, not a compiled form of SVS, MolViewSpec, or any other upstream specification. Where individual ideas from such protocols are borrowed (e.g. the `kind` discriminator), they are borrowed because they stand on their own merit inside this schema — not because of a commitment to a wider protocol.

**Defaults are canonical.** Built-in semantic kinds carry the canonical rendering defaults for their domain (AlphaFold confidence ramp, AlphaMissense pathogenicity ramp, etc.) so that authors get the "standard" appearance without writing any rendering block at all.

**Any embedder, not one consumer.** Runtime API, exported types and adapter output must make sense for a generic embedder that renders its own tooltips or UI on top of `<protvista-uniprot>`. A need specific to one consumer (uniprot-website included) is solved by that consumer, not by API shaped around what it happens to read. See [Package surface](#package-surface).

## Versioning

The schema follows semantic versioning at the protocol level (distinct from the library's own npm version). `version: "1.0"` is the first published protocol version; later versions will increment additively.

- **Additive-only evolution.** Every post-v1.0 addition is a new optional property, semantic kind, or adapter name. Existing fields and their semantics are never repointed. A config authored against v1.0 validates and renders identically on every later compatible version.
- **Omitting `version` is valid** and is the recommended default for beginner configs — the loader assumes the latest supported protocol version. Authors who need to pin to a specific protocol version set `version` explicitly; this is only necessary when authoring against a historical schema revision.
- **Version discovery.** New features added post-v1.0 are documented in `specs/config-approach.md`'s changelog. Editor autocomplete against the published JSON Schema will surface any newly-added optional fields to authors without requiring them to opt into a specific version string.
- **Unknown-version rejection.** A `version` value that is not in the supported set fails validation with `"Unsupported config version: '<value>'. Supported: ..."`. The loader does **not** attempt to auto-migrate forward or backward — this keeps the validation surface deterministic and prevents silent behavioural drift. If a future breaking change is unavoidable, a new major-version loader will be shipped that can opt to accept legacy configs via an explicit migration step.

## Dependency Graph

The grant deliverable (P1 — the config schema) has no external cross-project dependency: no Nightingale SVS phase, no MolStar coordination work, no upstream protocol release. P1 can ship immediately.

## Open Questions

1. ~~**Preset namespace.**~~ **Resolved.** `extends:` accepts URLs (`http(s)://…`) and file paths (`/…`, `./…`, `../…`); the default loader does not ship a preset registry. Embedders who want a registered-name indirection can pass `opts.resolver` when calling `mergeExtends`. No `@<org>/<name>` namespace is baked into the viewer.

2. **Distribution mechanism for the EBI-published default config.** The default UniProt config is authored in `src/default-config.yaml`, and the library build copies it verbatim to `dist/default-config.yaml`, which the npm package publishes (`"files": ["dist"]`). It is therefore deliberately reachable at a version-pinned CDN path — `https://cdn.jsdelivr.net/npm/protvista-uniprot@<v>/dist/default-config.yaml` — which the Starter Kit's `extends:` recipe uses and tests pin (`schema-publishing.spec.ts` plus the tarball guard in `scripts/validate-package.sh`). Publishing the built `dist/` copy rather than raw `src/` keeps the source file layout a refactor-safe internal concern. Remaining open sub-questions:

   - **Should the CDN `dist/default-config.yaml` path stay the committed public artifact**, or should we additionally ship an EBI-hosted, explicitly-documented "base config" endpoint decoupled from the npm/CDN mirror? (Publishing the built `dist/` copy already keeps the `src/` layout a refactor-safe internal concern.)
   - **Which URL do we commit to in examples?** Options include the npm-to-CDN mirror (`jsdelivr`, `unpkg`, etc.), an EBI-hosted stable URL (`https://<ebi-host>/protvista/configs/uniprot-default.yaml`), or a versioned URL that ties adopters to a specific release.
   - **Do we ship a preset-name indirection as part of v1.0**, so adopters can write `extends: "@ebi/uniprot-default"` and let the resolver insulate them from URL changes? If yes, a matching default resolver ships alongside; if no, every adopter hard-codes whichever URL we pick.
   - **Versioning story.** A stable unversioned URL tracks the live default (updates propagate automatically, but adopters lose reproducibility). A versioned URL pins the base (adopters reproduce exactly, but must bump manually). Both can be offered; the examples should pick one as canonical.

   Until this is resolved, the spec's examples use `<published-uniprot-default-config-url>` as a literal placeholder and tests use relative file paths like `./base-config.yaml`. No schema-level commitment has been made — `extends:` is still an open-string field that accepts any of URL / file path / resolver-supplied preset name.

## Constraints

- **Stack/language:** TypeScript, targeting ES2020+. The schema is defined as a JSON Schema (draft 2020-12) published alongside TypeScript interfaces. Runtime validation uses a lightweight JSON Schema validator (e.g. Ajv).
- **Follow the pattern in:** `src/config.ts` (current hardcoded config — the new schema is a superset of its structure); `src/protvista-uniprot.ts` `_loadData()` (current loading logic — the new loader must support the same data flow).
- **Allowed dependencies:**
  - Ajv (JSON Schema validator, ~70 kB gzipped).
  - `js-yaml` (YAML parser, ~16 kB gzipped) — **lazy-loaded**, imported dynamically only when a YAML config is actually encountered, so JSON-only adopters pay nothing for it.
  - `@markdoc/markdoc` (declarative Markdown renderer with a tag/variable system, used by `dataTooltip`'s markdown form, ~30 kB gzipped). Markdoc's safe renderer is used end-to-end — field interpolations are HTML-escaped at the boundary rather than running a separate sanitiser pass. `description` (group- and track-level label hover text) does not go through Markdoc — it is rendered as a plain-text native HTML `title` attribute.
  - `@floating-ui/dom` (~4 kB gzipped) — positions the click-triggered tooltip popover. Middleware `flip` + `shift` keep the popover on-screen regardless of where on the track the user clicked, and `autoUpdate` keeps the position in sync while the popover is open. The popover itself (`src/tooltips/popover.ts`) is a single `<div role="tooltip">` appended to the host element's light DOM; its only external dependency is Floating UI. Click-only by design — hover events are deliberately ignored to avoid flicker on canvas tracks and the a11y complications of hover-triggered popovers.
  - The JSON Schema file itself has zero dependencies.
- **Forbidden dependencies:** Full-featured form libraries, heavyweight schema tools (e.g. Zod at runtime — fine for dev tooling), anything requiring a build step to consume the schema.
- **Bundle-size target:** The _eagerly loaded_ runtime additions introduced by P1 (validator + loader + normalize + merge; i.e. excluding the lazy-loaded YAML parser) must sit within ~130 kB gzipped. Adopters loading a JSON-only config never pay for `js-yaml` (lazy via dynamic `import()`). The planned transform engine targets ~5 kB gzipped via an in-tree SQL-WHERE-flavored parser with no runtime dependency; see [`specs/transform-engine.md`](../specs/transform-engine.md).
- **Performance requirements:** Config validation must complete in <50 ms for a config with 15 groups and 60 tracks. URL deduplication must match the current behaviour — identical URLs referenced by multiple tracks are fetched exactly once (sources keys are resolved before deduplication). All fetches execute in parallel (current `fetchAll` pattern).

## Acceptance Criteria

- [x] A JSON Schema file (`src/schema/schema.json`) is published that validates all examples in this spec.
- [x] The existing hardcoded `config.ts` default configuration can be losslessly represented as a YAML/JSON file conforming to the new schema (round-trip fidelity).
- [x] `version`, group `label`, and group `component` are all optional; a config that omits them validates and renders. Group `label` falls back to a title-cased `id`; group `component` is inferred from child tracks' `kind`s.
- [x] The four `data` forms all work: `data: "<sources-key>"`, `data: "./file.json"` (relative path), `data: { ... }` (single object), `data: [ ... ]` (array for multi-URL adapters).
- [x] A config with `from: inline` data renders tracks without any HTTP requests.
- [x] A config with `from: url` using `source:` (or bare `url:`) sources-key resolution fetches correctly.
- [x] `from: custom` data sources are renderable via the `setTrackData()` escape-hatch API.
- [x] `registerAdapter()`, `registerSemanticKind()`, and `registerTheme()` each allow a user-defined name to be referenced from config and function correctly.
- [x] Track-level `filter: "<value>"` shortcut narrows a track's items to those whose `type` field equals the given value.
- [x] `extends` resolves one or more base configs (URL or file path), merges per the documented rules (sources by key, rows by id, rendering field-wise, child wins). Cycles are detected and fail validation.
- [x] `defaults.rendering` inherits to every group/track and is overridden at the group and track level per the documented precedence chain.
- [x] Track rendering options (`color`, `shape`, `height`, `layout`, `colorScale`) correctly inherit from `defaults` → group → track, with track winning on conflict.
- [x] Config validation produces clear, actionable error messages for all edge cases listed above.
- [x] The schema file declares a stable `$id` URI (`https://ebi-webcomponents.github.io/protvista/schema/v1/config.schema.json`) and `default-config.yaml` references it via `$schema`, so editors (VS Code, etc.) can resolve the schema and provide autocomplete and inline validation once the Pages deploy on `main` has published it.
- [x] All 15 existing UniProt groups render correctly when driven by the new config format (parity test against the hardcoded `config.ts`).
- [x] Every track in the published default config uses the semantic `kind` field (no raw `component` + `adapter` pairs at the track level).
- [x] Semantic kinds `alphafold-confidence` and `alphamissense-pathogenicity` apply the canonical AlphaFold / AlphaMissense colour ramps automatically when `rendering.colorScale` is not specified.
- [x] Explicit `component` on a track or `adapter` on a data source override the semantic-kind resolution.
- [x] `filterUI: "nightingale-filter"` attaches the variant filter widget.
- [x] `dataTooltip` accepts the three authoring forms — shorthand string, `kind: fields`, and `kind: markdown` — and renders correctly for each data point on the track. Markdown is rendered via `@markdoc/markdoc`; `{% $field %}` placeholders reference fields on the adapter's output and are HTML-escaped before substitution.
- [x] Missing field references in `dataTooltip` render as empty strings and emit one summary warning per track, not per data point (`resolve.spec.ts`, `pipeline.spec.ts`, `error-surface.spec.ts`).
- [x] YAML configs load and validate equivalently to JSON configs. A round-trip (JSON → YAML → JSON) on the default config is lossless.
- [x] Adapter names follow the `<source>-<format>` convention. A config author can tell at a glance which adapter is tied to which API. Every remaining adapter is a provider transform; bring-your-own-data files need none.
- [x] Built-in themes `alphafold-ramp` and `alphamissense-ramp` are defined once, used by default in `alphafold-confidence` / `alphamissense-pathogenicity` semantic kinds, and available to any colored-sequence track via `colorScale.theme`.
- [x] An external-lab adopter can write a ten-line config using `extends:` pointing at a URL or local file path to a base config and add one extra track, with the base viewer inherited intact.
- [x] `accession` can be supplied via config, HTML attribute, or `setConfig()`. The HTML attribute takes precedence over the config value. A config with `{accession}` placeholders but no accession from any source fails validation with a clear message.
- [x] The CSV, TSV, JSON and BED formats are built in. A track that points at `./x.csv` / `./x.tsv` / `./x.json` / `./x.bed` loads end to end — reading the format off the extension, fetching the file as text (CSV/TSV/BED) or JSON, decoding it into the records the track's `kind` draws, and rendering on `nightingale-track-canvas` — without consumer-side adapter registration.
- [x] File-extension shorthand (`./hits.csv` → CSV, `./hits.tsv` → TSV, `./hits.json` → JSON, `./regions.bed` → BED) states the source's encoding; the track's `kind` states the records, and the pair selects the reading. A malformed file makes the decoder throw a descriptive error naming the file, the reading applied to it, and the offending row/record/line (and, where applicable, the column/field), which the loader logs while rendering that track empty.
- [x] BED coordinates are converted from 0-based half-open to the viewer's 1-based inclusive convention (`start = bedStart + 1`, `end = bedEnd`) — a BED interval `100 200` renders as `start: 101, end: 200`.
- [x] Every `change` event from a track carries `detail.track` (`rowId`, `trackId`, the kind after `extends` merging) from the first click on. A collapsed group's event also names the source track of the feature, or of the one track a graph aggregate draws. Zoom and pan update the viewer's display range from `display-start` / `display-end` (`change-event.spec.ts`, `feature-source.spec.ts`).
- [x] `adapters` set before the element is defined is applied before loading starts. Registering the same value again is a no-op, and a different one still throws. An object prop that React 19 stringified into an attribute produces a warning (`adapters-before-define.spec.ts`).
- [x] The proteomics provider adapters pass the API's fields through as documented under [Provider adapter output](#provider-adapter-output) (`proteomics-adapters.spec.ts`).
- [x] The package exposes exactly the entry points and types under [Package surface](#package-surface), and each resolves under publint and attw (`pnpm test:pack`, `public-types.spec.ts`).
- [x] Any `{token}` in a data URL resolves against config `variables:` < host `data-*` attributes < the named `accession` attribute, URL-encoded on substitution. Changing a `data-*` attribute the config's URLs use re-runs the load once per animation frame; other attribute changes do not. A token defined nowhere is a `missing-variable` warning and its URL is not fetched (`variables.spec.ts`, `load-data-variables.spec.ts`, `data-variables-reactivity.spec.ts`, `validate.spec.ts`).

## Tests

```typescript
import { describe, it, expect } from 'vitest';
import Ajv from 'ajv';
import schema from '../src/schema/schema.json';
import defaultConfig from '../src/default-config.yaml'; // migrated from config.ts
import { normalize, mergeExtends } from '../src/runtime';

const ajv = new Ajv({ allErrors: true });
const validate = ajv.compile(schema);

describe('ProtVista Viewer Config Schema — JSON Schema layer', () => {
  it('accepts the migrated default UniProt config', () => {
    expect(validate(defaultConfig)).toBe(true);
    expect(validate.errors).toBeNull();
  });

  it('accepts a minimal config with no version, no label, no component', () => {
    const config = {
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
      sources: { features: 'https://example.com/features/{accession}' },
    };
    expect(validate(config)).toBe(true);
  });

  it('accepts the supported shapes of the `data` field', () => {
    const shapes = [
      { data: 'features' }, // sources-key shorthand
      { data: { from: 'inline', inlineData: [] } }, // single descriptor
      { data: [{ source: 'a' }, { source: 'b' }] }, // array
    ];
    for (const s of shapes) {
      const config = {
        rows: [{ id: 'C', tracks: [{ id: 't', kind: 'features', ...s }] }],
        sources: {
          features: 'https://x/{accession}',
          a: 'https://a',
          b: 'https://b',
        },
      };
      expect(validate(config)).toBe(true);
    }
  });

  it('rejects inline data source with missing inlineData', () => {
    const config = {
      rows: [
        {
          id: 'C',
          tracks: [{ id: 't', kind: 'features', data: { from: 'inline' } }],
        },
      ],
    };
    expect(validate(config)).toBe(false);
  });

  it('accepts top-level extends and defaults', () => {
    const config = {
      // Placeholder path — distribution mechanism is an Open Question.
      extends: './base-config.yaml',
      defaults: {
        rendering: { layout: 'non-overlapping' },
      },
      sources: { my_features: 'https://example.org/my-features/{accession}' },
      rows: [
        { id: 'MY', tracks: [{ id: 't', kind: 'features', data: 'my_features' }] },
      ],
    };
    expect(validate(config)).toBe(true);
  });
});

describe('ProtVista Viewer Config Schema — runtime layer', () => {
  it('title-cases group id when label is omitted', () => {
    const cfg = normalize({
      rows: [{ id: 'MOLECULE_PROCESSING', tracks: [] }],
    });
    expect(cfg.rows[0].label).toBe('Molecule processing');
  });

  it('merges an extends chain per documented rules', async () => {
    const base = {
      sources: { features: 'https://base/{accession}' },
      rows: [
        { id: 'A', tracks: [{ id: 't1', kind: 'features', data: 'features' }] },
      ],
    };
    const child = {
      extends: 'base',
      rows: [
        { id: 'A', tracks: [{ id: 't2', kind: 'features', data: 'features' }] },
        { id: 'B', tracks: [{ id: 't3', kind: 'features', data: 'features' }] },
      ],
    };
    const merged = await mergeExtends(child, { base });
    // Group A has both tracks; Group B is appended at the end
    expect(merged.rows.map((c) => c.id)).toEqual(['A', 'B']);
    expect(merged.rows[0].tracks.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(merged.sources.features).toBe('https://base/{accession}');
  });

  it('rejects duplicate group ids within a single config', () => {
    expect(() =>
      normalize({
        rows: [
          { id: 'DUPED', tracks: [] },
          { id: 'DUPED', tracks: [] },
        ],
      })
    ).toThrow(/Duplicate group id 'DUPED'/);
  });

  it('detects circular extends chains', async () => {
    const a = { extends: 'b', rows: [] };
    const b = { extends: 'a', rows: [] };
    await expect(mergeExtends(a, { a, b })).rejects.toThrow(/Circular extends/);
  });

  it('deduplicates URLs across tracks sharing the same source key', () => {
    const config = normalize({
      sources: { features: 'https://example.com/features/{accession}' },
      rows: [
        {
          id: 'SITES',
          tracks: [
            {
              id: 'metal',
              kind: 'features',
              filter: 'METAL',
              data: 'features',
            },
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
    const urls = config.rows
      .flatMap((c) => c.tracks)
      .flatMap((t) => t.data)
      .flatMap((d: any) => (Array.isArray(d.url) ? d.url : [d.url]))
      .filter(Boolean);
    expect(new Set(urls).size).toBe(1);
  });
});
```

## Acknowledgement

This work was supported by the Research Software Maintenance Fund, managed by the Software Sustainability Institute and funded by UKRI grant reference AH/Z000114/1.
