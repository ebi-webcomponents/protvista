/**
 * ProtVista viewer configuration schema — TypeScript contract (v1).
 *
 * This file is the authoritative TypeScript type surface for the
 * `ProtvistaViewerConfig` schema. It is intentionally type-only and
 * runtime-free: no imports, no executable code, nothing that would
 * pull into a consumer's bundle.
 *
 * Organisation follows the spec's data-model layering:
 *
 *   1. Intent layer         — ProtvistaViewerConfig + nested config types
 *   2. Rendering options    — map to Nightingale component HTML attributes
 *   3. Component / adapter  — open string unions for built-ins + custom
 *   4. Semantic kinds       — author-facing stable vocabulary
 *   5. Escape-hatch API     — programmatic surface exposed at runtime
 *
 * The types are the source-of-truth for the JSON Schema authored in
 * `schema.json`. Any change here must be mirrored there.
 *
 * A declarative `transform` pipeline (filter / calculate / rename /
 * pick / limit) is left as future work and is not currently
 * expressible in config.
 *
 * The `(string & {})` idiom on ComponentName / AdapterName / SemanticKind
 * preserves IntelliSense for the built-in literals while still allowing
 * consumer-registered names (via `registerAdapter()`, `registerSemanticKind()`,
 * etc.) to type-check without widening to a bare `string`.
 */

// ─────────────────────────────────────────────────────────────
// Authored tooltip spec (subset of runtime TooltipSpec)
// ─────────────────────────────────────────────────────────────

/**
 * One row in a `fields`-form tooltip. `path` is a dotted property path
 * against the item (e.g. `association.0.name`). The value at `path` is
 * coerced to string, HTML-escaped, and wrapped in `<p>` at the leaf.
 * Rich / interactive / stateful tooltips aren't a config concern —
 * consumers listen for the Nightingale `change` event, mount their
 * own UI, and set the `notooltip` attribute on the element to
 * suppress the library's built-in popover.
 *
 * Shape mirrors `FieldSpec` in `src/tooltips/types.ts`, restated here to
 * keep this file type-only / runtime-free. The two definitions must stay
 * in lockstep — the runtime module holds the canonical contract.
 */
interface AuthoredTooltipFieldSpec {
  path: string;
  label: string;
}

/**
 * Declarative label/value tooltip. Each entry becomes `<h5>label</h5>`
 * followed by the HTML-escaped value at `path`.
 */
interface AuthoredTooltipFieldsSpec {
  kind: 'fields';
  fields: AuthoredTooltipFieldSpec[];
}

/**
 * Markdoc template rendered against the item's fields. `{% $field %}`
 * interpolates scalars; `{% if %}` / `{% else %}` / `{% /if %}` gates
 * optional fragments.
 *
 * `variables` is merged into the Markdoc scope alongside the item's
 * fields, useful for threading track-level context (accession, trackId)
 * into per-item templates.
 */
interface AuthoredTooltipMarkdownSpec {
  kind: 'markdown';
  template: string;
  variables?: Record<string, unknown>;
}

/**
 * The YAML/JSON-authorable subset of the runtime `TooltipSpec`.
 * Identical in shape to `TooltipSpec` itself: the two `kind` variants
 * (`fields` and `markdown`) are both expressible in YAML, and there
 * is no programmatic-only variant. Rich / interactive tooltips are
 * not a config concern — they live in consumer code via the
 * event-listener pattern.
 */
export type AuthoredTooltipSpec =
  | AuthoredTooltipFieldsSpec
  | AuthoredTooltipMarkdownSpec;

// ─────────────────────────────────────────────────────────────
// 1. Intent layer
// ─────────────────────────────────────────────────────────────

/**
 * Root configuration object for a ProtVista viewer instance.
 *
 * A valid JSON (or YAML-parsed-to-object) value conforming to this
 * interface is sufficient to mount a fully functional viewer. All
 * fields other than `rows` are optional; every field has a
 * documented default or fallback in the spec's Behavior / Edge Cases
 * sections.
 *
 * Mounted three ways (highest priority wins for `accession`):
 *
 *   1. HTML attribute:  <protvista-uniprot accession="P05067">
 *   2. setConfig() call with `accession` in the config object
 *   3. YAML/JSON config file field
 *
 * A protein that isn't in UniProt is shown with `sequence:` instead of an
 * accession, from the config only — never both (see `sequence`).
 */
export interface ProtvistaViewerConfig {
  /** JSON Schema URI for editor tooling (VS Code autocomplete etc.). */
  $schema?: string;

  /**
   * Schema version for forward-compatibility. Optional — defaults to
   * the current schema version (`"1.0"`) when omitted so beginner
   * configs can skip it entirely.
   */
  version?: '1.0';

  /**
   * Optional list of base configs to merge under this one.
   *
   * Each entry is a URL, a file path, or a registered preset name
   * (e.g. `"@my-org/base-config"` resolved via `opts.resolver`).
   * Resolution is left-to-right,
   * with later entries overriding earlier ones and the current
   * config overriding all of them.
   *
   * Merge rules:
   *
   *   - `sources`              — merged by key (child wins)
   *   - `variables`            — merged by key (child wins)
   *   - `defaults`             — merged field-wise (child wins)
   *   - `rows`                 — merged by `id` (one shared namespace
   *                              across groups and standalone tracks);
   *                              a child entry with a known id extends
   *                              the base; a new id is appended at the
   *                              end. A child that flips an id's shape
   *                              (group↔standalone track) replaces the
   *                              base entry wholesale — child wins, no
   *                              field merge.
   *   - `tracks` within a      — merged by `id`; same rules as rows
   *     merged group
   *   - `rendering` blocks     — merged field-wise
   *
   * Cycles fail validation with `"Circular extends: a → b → a"`.
   */
  extends?: string | string[];

  /**
   * The primary accession or identifier for this viewer instance.
   * Used to interpolate `{accession}` placeholders in `sources`,
   * group/track `label`, and any other template string in the config.
   * In data URLs, `{accession}` is one of the template variables (see
   * `variables`); the element's `accession` attribute takes precedence.
   *
   * If no accession is supplied (attribute, setConfig, or config file)
   * and the config contains `{accession}` placeholders, validation
   * fails with a clear message.
   *
   * Required unless `sequence` is set; the two are mutually exclusive.
   */
  accession?: string;

  /**
   * Show your own protein instead of a UniProt entry: the alternative to
   * `accession`. One of
   *
   *   - raw residues: `sequence: MKTAYIAKQRQISFVKSHFSRQ`;
   *   - inline FASTA, written as a YAML literal block (`sequence: |`, not
   *     the folded `>`, which would join the header and residues into one
   *     line);
   *   - a path or URL to a one-record FASTA file: `sequence: ./protein.fasta`.
   *     Paths resolve against the page, as data files do, and the file is
   *     fetched when the config loads.
   *
   * With `sequence` set the viewer makes no request of its own — no UniProt
   * entry, no structure panel — and renders the tracks that read your own
   * data (file, inline or `from: custom`). A track that needs UniProt (an
   * `{accession}` URL, an AlphaFold / AlphaMissense kind, or an
   * `{accession}` label link) fails validation (`needs-accession`). The
   * FASTA header, or "your sequence", is shown wherever the accession was.
   *
   * Setting both `accession` and `sequence` — in the config, or via the
   * element's `accession` attribute — is an error (`accession-and-sequence`).
   */
  sequence?: string;

  /**
   * Optional map of named URL templates. Tracks reference these by
   * key via `DataSourceDescriptor.source` (preferred) or implicitly
   * via a bare string `data:` value. URLs support `{token}` template
   * variables — see `variables`.
   *
   * Four keys also override the viewer's own requests, each keeping its
   * EBI default when unset: `sequenceEntry` (the Proteins API entry the
   * sequence is read from) and, for the 3D structure panel,
   * `structureUniprot`, `structureAlphafold` and `structureBeacons`.
   */
  sources?: Record<string, string> & {
    sequenceEntry?: string;
    structureUniprot?: string;
    structureAlphafold?: string;
    structureBeacons?: string;
  };

  /**
   * Baseline values for `{token}` template variables in data URLs —
   * `sources` values and any descriptor `url:`. Shared by every mount
   * of this config.
   *
   * Every `{name}` in a data URL resolves against one merged dictionary
   * built from three sources (lowest precedence first):
   *
   *   1. this block;
   *   2. `data-*` attributes on the host element (`data-species="mouse"`
   *      supplies `{species}`) — read at fetch time, and a change
   *      re-runs the loader;
   *   3. the element's named `accession` attribute, an alias for
   *      `data-accession` that wins on conflict.
   *
   * Token names match `[A-Za-z][A-Za-z0-9_]*` and are case-sensitive.
   * `data-*` names reach URLs camelCased by the DOM: `data-dataset-id`
   * supplies `{datasetId}`. Values are URL-encoded when substituted.
   *
   * Every token a data URL uses must resolve against at least one of the
   * three sources. One defined nowhere is reported by the validator as a
   * `missing-variable` warning, and at fetch time the URL is skipped
   * rather than requested half-built.
   *
   * @example
   * variables: { species: 'human', build: 'v2024.12' }
   * sources:   { features: 'https://api.example.org/{species}/{build}/features/{accession}' }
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
   * Authoring-time strictness. When `true`, every error that would
   * normally be a non-fatal warning (an empty sequence, a per-track
   * fetch failure, `setTrackData()` misuse) is promoted to a
   * mount-level failure and shown in the viewer's error panel, so
   * silent hides fail loudly while a config is being written. Off by
   * default — production embeds keep the graceful-degradation posture.
   */
  strict?: boolean;

  /**
   * Author mode. When `true`, the viewer lists every warning on the track
   * or the viewer it concerns — the same text the console and the
   * `protvista-error` event carry, with the file, row and field — and
   * expands error badges and the error panel into that author detail.
   * Equivalent to the element's `show-warnings` attribute; either one turns
   * it on. Off by default, so visitors never see authoring notes.
   */
  showWarnings?: boolean;

  /**
   * Ordered list of rows displayed in the viewer — the viewer's
   * vertical lanes, top to bottom.
   *
   * Each entry is either a `GroupConfig` (a cluster of tracks under a
   * collapsible header — an expandable lane) or a standalone
   * `TrackConfig` (a single row, no group wrapper). The two shapes are
   * discriminated by the presence of `tracks:` — present → group,
   * absent → standalone track — and may be mixed freely in the same
   * config; declaration order is preserved across both.
   *
   * Standalone tracks and groups share one top-level `id` namespace:
   * a standalone track's `id` may not collide with a group `id` (or
   * another standalone track's).
   */
  rows: TopLevelEntry[];

  /**
   * Optional viewer-wide chrome colours (a no-code theming shortcut).
   * @see {@link ThemeConfig}
   */
  theme?: ThemeConfig;
}

/**
 * One entry under the config's top-level `rows:` array — either a
 * group of tracks or a standalone track. Discriminated by the
 * presence of `tracks:` (see `isGroupConfig` in `discriminate.ts`).
 */
export type TopLevelEntry = GroupConfig | TrackConfig;

/**
 * Viewer-wide defaults. Every field is optional; anything unset falls
 * through to the component's own built-in defaults.
 */
export interface ConfigDefaults {
  /** Default rendering options inherited by every track. */
  rendering?: RenderingOptions;
}

/**
 * Viewer-wide chrome colours — a no-code way to recolour the viewer from
 * the config, for authors who don't want to write CSS. Each field maps to
 * a `--protvista-*` design token that the component sets inline on the
 * host at mount — so a config `theme` takes precedence over the token
 * defaults and ordinary page CSS (a host overrides it only with
 * `!important`). See `docs/theming.md` for the full token surface.
 * Distinct from `ColorScaleConfig.theme`, which is a per-track
 * data-encoding ramp, not viewer chrome.
 */
export interface ThemeConfig {
  /**
   * One-colour tint for the row-label side panel. Group labels get the
   * colour itself; track labels get a light tint of it (25% over
   * white), preserving the default grey/white group-vs-track
   * hierarchy in the author's hue. Label text, the group caret and the
   * group hover state are derived to stay legible on whatever is
   * chosen, so a dark colour is as safe as a pale one.
   * → `--protvista-group-label-bg` / `--protvista-track-label-bg`.
   */
  labelColor?: string;
  /**
   * Exact background of collapsible group labels; overrides what
   * `labelColor` would set. → `--protvista-group-label-bg`.
   */
  groupLabelColor?: string;
  /**
   * Exact background of individual track labels; overrides the tint
   * derived from `labelColor`. → `--protvista-track-label-bg`.
   */
  trackLabelColor?: string;
  /**
   * Primary accent — focus rings and the datatable active-row marker.
   * → `--protvista-color-accent`.
   */
  accentColor?: string;
}

export interface GroupConfig {
  /** Unique identifier for this group (e.g. `"MOLECULE_PROCESSING"`). */
  id: string;

  /**
   * Human-readable label shown in the UI. A Markdoc inline source
   * string — Markdown (emphasis, code, links) plus the
   * `{% help slug="…" %}…{% /help %}` tag; `{accession}` is
   * interpolated before rendering. Block-level markup is not
   * supported. Optional — if omitted, falls back to a title-cased form
   * of `id` (e.g. `"MOLECULE_PROCESSING"` → `"Molecule processing"`).
   */
  label?: string;

  /**
   * Short plain-text description shown as a native tooltip (the HTML
   * `title` attribute) when hovering the group label. Plain text
   * only — no Markdown, no HTML interpretation, no placeholders.
   */
  description?: string;

  /**
   * Component used for the collapsed / aggregate group-level
   * track. Optional — if omitted, inferred from the child tracks'
   * `kind`s. When all child tracks resolve to the same component,
   * that component is used; mixed components fall back to
   * `"nightingale-track-canvas"`.
   */
  component?: ComponentName;

  /** Ordered list of tracks within the group. Display order preserved. */
  tracks: TrackConfig[];

  /**
   * Ship this row hidden. It is absent from the render, but customize
   * mode still lists it as a stub so a user can reveal it.
   *
   * This is not an initial-mount-only default: `setRowVisibility` and the
   * show/hide control write this very field, so a user's choice and an
   * author's are the same state, and `getConfig()` exports whichever is
   * current. Defaults to `false`.
   */
  hidden?: boolean;

  /** Group-level rendering defaults; individual tracks inherit these. */
  rendering?: RenderingOptions;
}

export interface TrackConfig {
  /** Unique identifier within its parent group (e.g. `"signal"`). */
  id: string;

  /**
   * Human-readable label. A Markdoc inline source string — Markdown
   * (emphasis, code, links) plus the `{% help slug="…" %}…{% /help %}`
   * tag; `{accession}` is interpolated before rendering. Block-level
   * markup is not supported. Falls back to a title-cased form of `id`.
   */
  label?: string;

  /**
   * Semantic track kind — describes WHAT the track displays.
   *
   * This is the primary way to declare a track's behaviour. The
   * runtime maps each semantic kind to a concrete Nightingale
   * component and data adapter, and may apply default rendering
   * presets (e.g. the AlphaFold colour ramp for `alphafold-confidence`).
   *
   * Authors should prefer `kind` over the low-level `component` and
   * `adapter` fields — the semantic vocabulary shields configs from
   * future renderer changes.
   */
  kind?: SemanticKind;

  /**
   * Advanced: explicit Nightingale component override.
   * When set, used verbatim and semantic-kind resolution is skipped.
   * Inherits from the parent group if neither `kind` nor
   * `component` is set on the track.
   */
  component?: ComponentName;

  /**
   * Data source(s) for this track. Accepts three shapes:
   *
   *   data: features                 # string shorthand (sources key)
   *   data: { url: "..." }           # single descriptor — the 95% case
   *   data: [ { ... }, { ... } ]     # array — multi-input adapter
   *
   * Shorthand resolution order:
   *
   *   - matches a key in root `sources`  → { from: url,  source: <value> }
   *   - starts with http:// or https://  → { from: url,  url: <value> }
   *   - path to a known data file        → { from: file, url: <value> }
   *     (`./x.csv`, `./x.tsv`, `./x.json`, `./x.bed`)
   *
   * How a source is read:
   *
   * The track's `kind` says what the records *mean* (`kind: variants`
   * draws variation records); the source says how its bytes are
   * *encoded*. Nothing has to reconcile the two, because neither names
   * a parser — the pair selects one:
   *
   *   kind: variants
   *   data: ./my-variants.csv     # records from the kind, CSV from the path
   *
   * The encoding is resolved in this order:
   *
   *   1. an explicit `adapter:` — a named transform; nothing else is
   *      consulted;
   *   2. an explicit `format:` — `csv` | `tsv` | `json` | `bed`;
   *   3. the resolved URL's extension (`./x.csv`, and equally
   *      `https://host/x.csv`, so a track keeps working when you move
   *      the file to a server);
   *   4. the kind's provider adapter, if it has one — this is what
   *      reads a formatless UniProt URL;
   *   5. the kind's own records as JSON, for a kind with no provider
   *      feed (`linegraph`);
   *   6. nothing resolves — a config validation error saying so.
   *
   * Write `format:` where nothing can infer the encoding: inline text,
   * a URL with no extension, or a misnamed file (the override is
   * reported as a warning, not silently obeyed).
   *
   * A format that cannot produce the records a kind draws is a config
   * validation error naming both sides (`kind-format-mismatch`) — BED
   * carries feature records, so `kind: variants` at a `./x.bed` is
   * rejected at config time rather than rendering empty. A kind that
   * reads only its provider's feed (`kind: alphafold-confidence`)
   * accepts no file at all, and says which kinds do.
   *
   * On a track with no `kind`, a stated encoding means feature records
   * — the one thing `./x.csv` has always meant there.
   *
   * The array form is normalized internally; runtime code always sees
   * `DataSourceDescriptor[]`. Several sources feed a multi-input
   * provider adapter; a descriptor that reads its records through a
   * format names one source, since a format reads one file at a time.
   */
  data: string | DataSourceDescriptor | DataSourceDescriptor[];

  /**
   * Short plain-text description shown as a native tooltip (the HTML
   * `title` attribute) when hovering the track label. Plain text
   * only — no Markdown, no HTML interpretation, no placeholders. For
   * per-datapoint tooltips use `dataTooltip`.
   */
  description?: string;

  /**
   * Per-item tooltip for this track. Three authoring forms:
   *
   *   1. **String shorthand** — a Markdoc template. `{% $field %}`
   *      interpolates scalar fields; `{% if %}` / `{% /if %}` gates
   *      optional fragments.
   *
   *        dataTooltip: "### {% $name %}\n\n**Score:** `{% $score %}`"
   *
   *   2. **Fields form** — declarative label/value rows. No template
   *      syntax to learn; each row becomes `<h5>label</h5>` followed
   *      by the HTML-escaped value at `path`.
   *
   *        dataTooltip:
   *          kind: fields
   *          fields:
   *            - { path: name,        label: Name }
   *            - { path: description, label: Description }
   *
   *   3. **Template form** — explicit Markdoc spec, with optional
   *      extra variables merged into the Markdoc scope:
   *
   *        dataTooltip:
   *          kind: markdown
   *          template: "### {% $name %}\n{% if $score %}Score: {% $score %}{% /if %}"
   *          variables: { siteName: "my-viewer" }
   *
   * When set, overrides the per-kind default in `tooltipDefaults[kind]`.
   * When omitted, the built-in default is used if available; otherwise
   * the resolver emits a compact Markdoc fallback from adapted payload
   * fields. Rich / interactive tooltips aren't a config concern —
   * listen for the Nightingale `change` event and mount your own UI
   * (with `notooltip` on the element to suppress the built-in popover).
   */
  dataTooltip?: string | AuthoredTooltipSpec;

  /**
   * Shortcut: show only items whose `type` field equals this value.
   * Most tracks that share an API endpoint with siblings (`SIGNAL`,
   * `CHAIN`, `DOMAIN`) only need this field to narrow by feature type.
   */
  filter?: string;

  /**
   * Attach a filter-UI widget alongside this track (currently: the
   * variant filter). This is a UI concern, not a data concern.
   */
  filterUI?: 'nightingale-filter';

  /**
   * Ship this track hidden. It is absent from the render, but customize
   * mode still lists it as a stub so a user can reveal it.
   *
   * As with `GroupConfig.hidden`, this is the same field
   * `setTrackVisibility` and the show/hide control write — a user's choice
   * and an author's are the same state, and `getConfig()` exports whichever
   * is current. Defaults to `false`.
   */
  hidden?: boolean;

  /**
   * Keep this track out of its group's collapsed (aggregate) view: it is
   * ignored when the group's component is inferred and when the collapsed
   * view's data is chosen. Use it on the detail half of a summary + detail
   * pair (e.g. a variants track alongside its counts graph).
   *
   * It does not change the track's own visibility, filter UI or rendering
   * when the group is expanded. It has no effect on a standalone track,
   * which has no aggregate. Defaults to `false`.
   */
  detailOnly?: boolean;

  /** Track-level rendering overrides; merged on top of group defaults. */
  rendering?: RenderingOptions;
}

/**
 * Describes how to obtain data for a track. The bridge between the
 * Intent layer (what to show) and the Representation layer (payloads
 * fed to Nightingale components).
 *
 * `from` is deliberately spelled this way (rather than `type`) so
 * that `type` stays available as a per-feature payload field (e.g.
 * `type: DOMAIN`) without YAML ambiguity.
 */
export interface DataSourceDescriptor {
  /**
   * Where data comes from. Defaults to `"url"` when omitted.
   *
   *   - `"url"`:    Fetch from one or more HTTP endpoints.
   *   - `"inline"`: Data is provided directly via `inlineData`.
   *   - `"file"`:   Path to a local file (Starter Kit / offline use).
   *   - `"custom"`: Consumer provides data programmatically via
   *                 `setTrackData()` (see ProtvistaRuntimeAPI).
   */
  from?: 'url' | 'inline' | 'file' | 'custom';

  /**
   * Explicit reference to a key in the root-level `sources` map.
   * Preferred over the `url` overload — makes intent obvious.
   */
  source?: string | string[];

  /**
   * Literal URL(s) for `from: url`, or the file path for `from: file`.
   *
   * Back-compat overload: a bare string that is not an http(s) URL
   * is still resolved via the `sources` map. Prefer `source:` for
   * new configs.
   *
   * Supports the `{accession}` placeholder.
   */
  url?: string | string[];

  /**
   * For `from: inline`: the data payload provided directly in the
   * config. Must conform to the adapter's expected input schema
   * (or the track's expected Representation schema if no adapter
   * is set).
   */
  inlineData?: unknown;

  /**
   * How this source's bytes are encoded. Write it only when nothing can
   * infer it — inline text, or a URL with no recognised extension. A file
   * path (`./hits.csv`) implies its format already.
   *
   * It states the encoding and nothing else: the track's `kind` decides what
   * the records mean and which component draws them, so `format: json` on a
   * `kind: variants` track means "a JSON array of variation records".
   *
   * An explicit `format` overrides a recognised extension — that is what
   * makes a misnamed file loadable — and the mismatch is reported as a
   * warning-severity validation issue naming both values.
   */
  format?: DataFormat;

  /**
   * Named adapter that transforms the raw response into the shape
   * the Nightingale track component expects. Highest precedence: set it and
   * neither `format` nor the track's `kind` is consulted. This is the escape
   * hatch for a bespoke provider feed — the built-in transforms it can name
   * are the provider ones (`uniprot-*`, `interpro-*`, `alphafold-*`,
   * `alphamissense-*`) plus anything `registerAdapter()` has added.
   */
  adapter?: AdapterName;
}

// ─────────────────────────────────────────────────────────────
// 2. Rendering options
// ─────────────────────────────────────────────────────────────

/**
 * Rendering options that control the visual presentation of a track.
 * Map directly to Nightingale component HTML attributes.
 * Track-level values override group-level values, which override
 * `defaults.rendering`.
 */
export interface RenderingOptions {
  /** CSS colour string for feature glyphs. */
  color?: string;

  /** Shape of feature glyphs (e.g. `"rectangle"`, `"circle"`, `"diamond"`). */
  shape?: string;

  /**
   * Height of the track in pixels. Unset, each component keeps its own
   * default: 40 for feature tracks, 50 for line graphs, 13 for coloured
   * sequences, 300 for heatmaps and 500 for variants.
   */
  height?: number;

  /**
   * How a feature track places overlapping features: `"non-overlapping"`
   * (the default) stacks them in rows; `"default"` draws them all on one
   * row. Only `nightingale-track-canvas` lays features out — on any other
   * component the validator warns that it has no effect.
   */
  layout?: 'non-overlapping' | 'default';

  /**
   * Continuous colour scale for colored-sequence tracks, the only
   * component that reads it; anywhere else the validator warns that it
   * has no effect.
   *
   * Maps numeric values to colours via a gradient with named stops.
   * If omitted, the Nightingale component's built-in default is used.
   * Semantic kinds `alphafold-confidence` and `alphamissense-pathogenicity`
   * carry canonical defaults (`"alphafold-ramp"` /
   * `"alphamissense-ramp"`) for free.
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
 *   - `"alphafold-ramp"`      — pLDDT confidence ramp (very low → very high)
 *   - `"alphamissense-ramp"`  — pathogenicity ramp (benign → pathogenic)
 *
 * Custom themes can be registered at runtime via `registerTheme()`.
 *
 * Validation: if neither `theme` nor `stops` is present, config
 * validation fails.
 */
export interface ColorScaleConfig {
  /** Named theme (see list above). Preferred. */
  theme?: string;

  /** Explicit colour stops. Use only when no theme matches your data. */
  stops?: ColorStop[];
}

export interface ColorStop {
  /** The numeric threshold for this stop. */
  value: number;

  /** CSS colour at this threshold (hex, rgb, or named colour). */
  color: string;

  /** Optional human-readable label (e.g. `"Very high"`, `"Pathogenic"`). */
  label?: string;
}

// ─────────────────────────────────────────────────────────────
// 3. Semantic kind vocabulary (author-facing)
// ─────────────────────────────────────────────────────────────

/**
 * Built-in semantic track kinds.
 *
 * Describes biological data kinds rather than rendering components.
 * Each kind resolves to a concrete (component, adapter) pair and may
 * carry a default rendering preset.
 *
 * This is the stable vocabulary for config authors. The list grows
 * by addition — existing kinds will not be repointed to different
 * renderers without a major version bump.
 */
export type KnownSemanticKind =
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
 * Open-ended `SemanticKind`. Kinds registered at runtime via
 * `registerSemanticKind()` are also valid. The `(string & {})`
 * suffix preserves IntelliSense for the built-ins without narrowing
 * the type to just that closed set.
 */
export type SemanticKind = KnownSemanticKind | (string & {});

// ─────────────────────────────────────────────────────────────
// 4. Low-level component / adapter vocabulary
// ─────────────────────────────────────────────────────────────

/**
 * Low-level Nightingale component names. Authors should prefer
 * `SemanticKind`; use `component` only as an escape hatch when no
 * semantic kind matches.
 */
export type KnownComponentName =
  | 'nightingale-track-canvas'
  | 'nightingale-colored-sequence'
  | 'nightingale-variation-canvas'
  | 'nightingale-linegraph-track'
  | 'nightingale-sequence-heatmap';

/**
 * Open-ended `ComponentName`. Consumers may pass any custom
 * Nightingale-compatible element tag name here.
 */
export type ComponentName = KnownComponentName | (string & {});

/**
 * Named data adapters.
 *
 * Naming convention: `<source>-<format>`. This makes each adapter's
 * coupling explicit — an author can tell at a glance which API a
 * built-in adapter is tied to (UniProt, AlphaFold, InterPro).
 *
 * Most authors never name an adapter directly — the semantic `kind`
 * field resolves to one automatically.
 *
 * Every name below is a *provider* transform: it takes one API's
 * response shape and nothing else. Bring-your-own-data files need no
 * adapter at all — a `kind` and an encoding select the reading between
 * them (see `TrackConfig.data`). Authors with a bespoke format register
 * a custom adapter via `registerAdapter()` and pin it with
 * `adapter: <name>` on the descriptor.
 */
export type KnownAdapterName =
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

/**
 * How a source's bytes are encoded — *not* what its records mean, which the
 * track's `kind` decides. Authors write it only when nothing can infer it:
 * inline text, or a URL with no recognised extension.
 *
 * Not compression (`.csv.gz` is out of scope), not a schema version, and not
 * a dialect — delimiter, quoting and number grammar are fixed per format.
 */
export type DataFormat = 'csv' | 'tsv' | 'json' | 'bed';

/**
 * Which records a track needs — the other half of the pair that decides how a
 * source is read. A track's `kind` declares its shape; the shape's fields,
 * author-facing label, and whether its records need wrapping for the renderer
 * live in `./shapes.ts`.
 */
export type ShapeName = 'feature' | 'point' | 'variation';

/** Open-ended `AdapterName`. Adapters registered via `registerAdapter()` also type-check. */
export type AdapterName = KnownAdapterName | (string & {});

// ─────────────────────────────────────────────────────────────
// 5. Escape-hatch API (programmatic — 20% advanced use cases)
// ─────────────────────────────────────────────────────────────

/**
 * The diff from the authored config to the user's customized one: which rows
 * moved, which tracks moved within their row, and what was shown or hidden.
 *
 * A user's edits go into the config itself — the config is what renders, and
 * `getConfig()` exports it. This patch exists because persisting a whole
 * config to `localStorage` and a `?layout=` URL would be far too heavy: the
 * viewer keeps the authored config as a baseline and stores only this diff,
 * replaying it on mount. It is also the `detail` of every
 * `protvista-layout-change` event, so an embedder can save and restore a
 * customized view without handling a full config.
 *
 * Unknown ids are ignored on replay and unmentioned rows/tracks keep their
 * authored order and visibility, so a patch saved before a config edit still
 * restores what it can.
 */
export interface LayoutPatch {
  /**
   * Row ids in the user's order. `null` means "authored order" (no row
   * reordering applied).
   */
  order: string[] | null;
  /**
   * Per-row track order, keyed by row id, listing that row's track ids. A row
   * absent from the map keeps its authored track order. Tracks reorder only
   * within their own row — the config has no way to express a track that has
   * left its group.
   */
  tracks: Record<string, string[]>;
  /**
   * Show/hide choices that differ from the config's authored `hidden`. `true`
   * = hidden, `false` = shown. Split into two maps so row ids and track ids
   * never share a key space — a flat `${groupId}-${trackId}` composite would
   * collide with a row id when ids contain hyphens (`region-of-interest`),
   * silently corrupting a persisted layout.
   *
   * - `rows`   — keyed by row id (a whole lane). A standalone row is recorded
   *   here only, never under `tracks`.
   * - `tracks` — keyed by row id, then track id (a track within a group).
   */
  hidden: {
    rows: Record<string, boolean>;
    tracks: Record<string, Record<string, boolean>>;
  };
}

/**
 * Runtime API for advanced customisation.
 * Accessed via the `<protvista-uniprot>` element's JS API.
 *
 * The declarative config schema covers the 80% common case; this
 * API exists for the remaining 20% — registering custom adapters,
 * semantic kinds, or colour themes; injecting data programmatically;
 * driving the layout; subscribing to viewer events.
 */
export interface ProtvistaRuntimeAPI {
  /**
   * Register a custom adapter so it can be referenced by name in
   * config. The name must not collide with built-ins.
   */
  registerAdapter(name: string, fn: AdapterFunction): void;

  /**
   * Register a custom semantic kind so community-defined data types
   * can be authored with the same ergonomic `kind:` surface as
   * built-ins, rather than falling back to explicit `component` +
   * `adapter` pairs.
   *
   * Example:
   *
   *     api.registerSemanticKind("crispr-guides", {
   *       component: "nightingale-track-canvas",
   *       adapter:   "my-crispr-json",
   *       rendering: { shape: "diamond", color: "#8e44ad" },
   *     });
   *
   *     // then in config:
   *     // - kind: crispr-guides
   *     //   data: guides
   */
  registerSemanticKind(name: string, def: SemanticKindDefinition): void;

  /**
   * Register a custom colour-scale theme (see `ColorScaleConfig.theme`).
   */
  registerTheme(name: string, stops: ColorStop[]): void;

  /**
   * Register a custom component (a custom-element constructor) so a
   * semantic kind — or an explicit `component:` — resolving to `name`
   * gets its tag defined automatically when the config references it,
   * with no consumer `customElements.define()` call. The name must not
   * collide with a built-in renderable component.
   *
   * Limitation: the component is defined and validated but not yet
   * drawn. Its track renders empty and an `unrendered-component`
   * warning is reported. A new renderer has to be added inside
   * ProtVista (`RENDERABLE_COMPONENTS` plus a `getTrack()` case).
   */
  registerComponent(name: string, ctor: CustomElementConstructor): void;

  /**
   * Provide data directly for a specific track, bypassing URL fetching.
   * Used with `DataSourceDescriptor.from = "custom"`.
   *
   * @param groupId — the group's `id`.
   * @param trackId — the track's `id`.
   * @param data    — data conforming to the track's expected Representation.
   */
  setTrackData(groupId: string, trackId: string, data: unknown): void;

  /**
   * Clear the click highlight on every track and the 3D structure, as Escape
   * or a click on empty track space does. Sends a `change` event with
   * `eventType: 'reset'` and `highlight: null`, unless nothing is highlighted.
   */
  clearHighlight(): void;

  // ── Layout (row order + visibility) ─────────────────────────
  // Layout edits rewrite the viewer's config: a reorder moves entries in
  // `rows` / `tracks`, a show/hide writes the same `hidden` field an author
  // can set. The config is the source of truth for what renders, so
  // `getConfig()` exports exactly what the user arranged. Every mutation
  // dispatches a bubbling `protvista-layout-change` CustomEvent whose
  // `detail` is a `LayoutPatch` — the compact diff from the authored config,
  // which is also what the viewer persists.
  //
  // Movement is two-level: rows reorder among rows, tracks reorder within
  // their own row. A track cannot leave its group, because a nested config
  // has no way to say where it went.

  /**
   * Reorder the rows by id. Ids not in the config are ignored; rows the list
   * omits keep their authored position, appended after — so a saved order
   * survives config edits.
   */
  setRowOrder(order: string[]): void;

  /**
   * Reorder the tracks within one row by id, with the same tolerance for
   * unknown and omitted ids as `setRowOrder`.
   *
   * @param rowId — the row's (group's) `id`.
   */
  setTrackOrder(rowId: string, order: string[]): void;

  /**
   * Show or hide a whole lane (a group or a standalone track) by row id.
   * Showing also clears any per-track hides inside it.
   */
  setRowVisibility(rowId: string, visible: boolean): void;

  /**
   * Show or hide an individual track within a group. Hiding the last visible
   * track of a group empties the row; showing a track inside a hidden row
   * also reveals the row.
   *
   * @param groupId — the group's `id`.
   * @param trackId — the track's `id`.
   */
  setTrackVisibility(groupId: string, trackId: string, visible: boolean): void;

  /**
   * Restore the authored config: drop every reorder and show/hide so the view
   * returns to its initial mount.
   */
  resetLayout(): void;

  /**
   * A copy of the current layout patch — the diff from the authored config,
   * safe to keep or serialize. The `protvista-layout-change` event carries
   * the same shape. For the full arranged config, use `getConfig()`.
   */
  getLayout(): LayoutPatch;

  /**
   * The viewer's current configuration in authored form, including whatever
   * the user rearranged — suitable for saving, sharing, or handing straight
   * back to `setConfig()`. Returns `undefined` before the config has loaded.
   */
  getConfig(): ProtvistaViewerConfig | undefined;

  /**
   * The viewer as a PNG, without its controls or the 3D structure. Leaves
   * Customize mode, and waits for the tracks to finish drawing. Rejects when
   * no tracks are shown yet, when they don't finish, when `scale` is not above
   * 0, when the image is too large for the browser, or when the viewer is
   * removed from the page.
   *
   * @param opts.scale — image pixels per CSS pixel; 3 when omitted.
   */
  exportImage(opts?: { scale?: number }): Promise<Blob>;

  /**
   * Replace the entire viewer configuration at runtime. Triggers a
   * full re-render (components re-registered, theme re-applied, data
   * re-loaded). Resolves once the new config has loaded and applied, so
   * a caller can `await` it before reading back state or catching a load
   * error — the implementation is `async`.
   */
  setConfig(config: ProtvistaViewerConfig | string): Promise<void>;

  /** Subscribe to viewer events (selection, zoom, data-loaded). */
  on(event: string, callback: (detail: unknown) => void): void;
}

/**
 * The payload registered via `registerSemanticKind()` — a
 * (component, adapter) pair plus an optional rendering preset.
 */
export interface SemanticKindDefinition {
  component: ComponentName;
  /**
   * Which records a file on this track must contain. Declare it and the kind
   * gets the whole bring-your-own-data path — `./x.csv`, `./x.json`,
   * `format:`, inline records, `setTrackData()` — for free.
   *
   * Omit it for a kind that can only read its provider's feed, and name the
   * kind for that provider (`alphafold-confidence`, not `confidence-score`) so
   * authors are not invited to try: a plain domain word (`features`,
   * `variants`) promises that an author's own file works on the kind.
   */
  shape?: ShapeName;
  /**
   * Transform for this kind's canonical provider source. Omit for a kind that
   * exists only to render author-supplied records (`linegraph`).
   */
  adapter?: AdapterName;
  rendering?: RenderingOptions;
}

/**
 * Signature of a custom adapter registered via `registerAdapter()`.
 * Receives one or more raw responses (one per entry in a track's
 * `data` array) and returns the shape the Nightingale component
 * expects.
 */
export type AdapterFunction = (
  ...rawResponses: unknown[]
) => unknown | Promise<unknown>;
