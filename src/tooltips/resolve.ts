/**
 * Tooltip resolver — converts a `TooltipSpec` plus an item into an HTML
 * string that Nightingale will read off `feature.tooltipContent` on hover.
 *
 * Two branches:
 *
 *   - `kind: 'fields'`   — deterministic HTML synthesis from a field list.
 *                         Each `FieldSpec` becomes `<h5>label</h5>` followed
 *                         by a plain `<p>`-wrapped escape of the value at
 *                         `path`.
 *   - `kind: 'markdown'` — Markdoc parse → transform → render. The item is
 *                         flattened into the Markdoc variable scope so
 *                         authors reference fields as `{% $fieldName %}`.
 *                         Plain Markdoc plus one generic `{% link %}` tag
 *                         for field-valued links; no domain-specific tags.
 *
 * There is no `kind: 'custom'` branch and no programmatic per-kind
 * override surface. Consumers who need rich / interactive / stateful
 * tooltips listen for the Nightingale `change` event, mount their
 * own UI, and suppress the library's built-in popover with the
 * `notooltip` attribute on the element.
 *
 * The `kind: markdown` branch runs Markdoc's `renderers.html`, which
 * HTML-escapes every string node by design. `renderNode` below is a
 * thin walker that delegates to that stock renderer for every node
 * kind we care about (text / paragraph / inline formatting /
 * conditional blocks).
 *
 * A missing field renders as nothing, per item, and that stays silent here.
 * The per-track view — "no record on this track has `score`" — comes from a
 * `TooltipFieldTracker` the loader passes to `resolveTooltip`; it returns
 * what it found rather than logging it, and the element routes the result
 * as a `tooltip-field-miss` warning.
 */
import Markdoc, {
  Tag,
  type RenderableTreeNode,
  type Schema,
  type Node,
} from '@markdoc/markdoc';
import type { TooltipContext, TooltipSpec, FieldSpec } from './types.js';
import { escapeHtml, sanitizeUrl } from '../utils/security.js';
import { withScoreClass } from '../schema/score-scales.js';

// -----------------------------------------------------------------------------
// Dot-path resolver
// -----------------------------------------------------------------------------

/**
 * Walk a dotted property path against an arbitrary value. Returns
 * `undefined` at the first missing segment, matching the "undefined
 * propagates" behaviour authors expect from JSX-style template
 * languages. Array indices (`items.0.id`) are supported.
 */
function resolvePath(item: unknown, path: string): unknown {
  if (!path) return item;
  let current: unknown = item;
  for (const segment of path.split('.')) {
    if (current == null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

// -----------------------------------------------------------------------------
// Renderer walker
// -----------------------------------------------------------------------------

/**
 * Walk a Markdoc `RenderableTreeNode` and emit an HTML string. Thin
 * wrapper around `Markdoc.renderers.html` for scalar and array nodes;
 * synthesises the tag markup for Tag nodes so nested children are
 * rendered through this same walker.
 */
const SAFE_MARKUP_NAME = /^[a-z][a-z0-9-]*$/i;

function renderNode(node: RenderableTreeNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return Markdoc.renderers.html(node);
  }
  if (Array.isArray(node)) {
    return node.map(renderNode).join('');
  }
  // `instanceof`, not `Tag.isTag`: the latter only checks `$$mdtype`, so a
  // Tag-shaped plain object arriving as a variable value (a JSON feature
  // file keeps object-valued columns) would otherwise be rendered as markup.
  // Every node `Markdoc.transform` and the custom tags below build is a real
  // `Tag` instance.
  if (!(node instanceof Tag)) return '';
  const { name, attributes, children = [] } = node;
  if (!name) return children.map(renderNode).join('');
  // Defence in depth: the name and attribute keys are written unescaped, so
  // refuse anything that is not a plain element / attribute name, and any
  // event-handler attribute.
  if (!SAFE_MARKUP_NAME.test(name)) return '';
  let output = `<${name}`;
  for (const [k, v] of Object.entries(attributes ?? {})) {
    if (!SAFE_MARKUP_NAME.test(k)) continue;
    const attr = k.toLowerCase();
    if (attr.startsWith('on')) continue;
    // Scheme-sanitize URL-bearing attributes (`href`/`src`) on any element,
    // not just anchors. Labels never emit `src` (the image node is
    // neutralized in labelMarkdocConfig), but this keeps the shared walker
    // safe for tooltip content and any future URL-carrying attribute.
    const value =
      attr === 'href' || attr === 'src'
        ? sanitizeUrl(v)
        : escapeHtml(String(v));
    output += ` ${attr}="${value}"`;
  }
  output += '>';
  // Mirrors Markdoc's own void-element handling: we don't emit a
  // closing tag for elements that don't take content. For tooltip
  // templates this is almost always irrelevant, but we preserve the
  // contract so authors moving between Markdoc and our renderer see
  // no shape differences.
  const VOID_ELEMENTS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
  ]);
  if (VOID_ELEMENTS.has(name)) return output;
  output += children.map(renderNode).join('');
  output += `</${name}>`;
  return output;
}

// -----------------------------------------------------------------------------
// Markdoc tag schema
// -----------------------------------------------------------------------------

/**
 * `{% link href=$url %}PubMed{% /link %}` → `<a href="…">PubMed</a>`, and
 * the self-closing `{% link href=$url /%}`, which uses the URL as its text.
 *
 * Markdoc has no way to put a variable into a link destination —
 * `[t]({% $url %})` renders literally and an `href=` annotation fails
 * validation — so a per-feature URL column needs a tag. The href goes
 * through `renderNode` → `sanitizeUrl` like every other; a missing, empty
 * or disallowed one (`javascript:`, a bare relative path) degrades to the
 * text without a link rather than an `<a>` with an empty href, matching the
 * auto-fallback's xref rendering. Same tab, no `target`, as those xrefs.
 *
 * Nothing here warns: a feature whose URL cell is blank or refused is data,
 * not an authoring mistake in the template.
 */
const linkTag: Schema = {
  render: 'a',
  // Inline, like `helpTag`, so the link stays inside its sentence's `<p>`.
  inline: true,
  selfClosing: true,
  attributes: {
    href: { type: String, required: true },
  },
  transform(node, config) {
    const { href } = node.transformAttributes(config);
    const url = href == null ? '' : String(href);
    const children = node.transformChildren(config);
    const text: RenderableTreeNode[] = children.length > 0 ? children : [url];
    // Markdoc flattens an array result into the parent's children, so this
    // is the text in place of the link, inline in the same paragraph.
    if (sanitizeUrl(url) === '') return text;
    return new Tag('a', { href: url }, text);
  },
};

/**
 * Markdoc config for the `kind: markdown` branch. Intentionally minimal:
 * authors get plain Markdoc (fields via `{% $field %}`, conditionals via
 * `{% if %}`/`{% /if %}`) plus the generic `{% link %}` tag above, and
 * nothing more. No domain-specific tags.
 *
 * `if` and `else` are Markdoc's built-in tags, which `Markdoc.transform`
 * adds to these. Markdoc's `if` treats only `undefined`, `null` and `false`
 * as false, so `{% if $gene %}` holds for a blank cell (`''`); the guard
 * `{% if and($gene, not(equals($gene, ""))) %}` excludes it too.
 */
const markdocConfig = {
  /**
   * Markdoc's default `document` schema wraps every rendered template
   * in `<article>…</article>`. Tooltips are already wrapped by the
   * Nightingale popup container, so the extra element is visual noise
   * and breaks byte-parity with the pre-refactor HTML. Overriding the
   * document render to an empty tag name makes `renderNode` (and the
   * stock Markdoc renderer) emit only the children.
   */
  nodes: {
    document: { ...Markdoc.nodes.document, render: null as unknown as string },
  },
  tags: { link: linkTag },
};

// -----------------------------------------------------------------------------
// Labels (group / track)
// -----------------------------------------------------------------------------

/**
 * `{% help slug="signal" %}Signal peptide{% /help %}` → `<span
 * data-article-id="signal">Signal peptide</span>` — the exact DOM
 * uniprot.org's in-page help-article controller listens for. External
 * adopters get an inert span they can ignore.
 *
 * `slug` is constrained to a restricted charset (letters, digits, `_`,
 * `-`, `#`) so existing help slugs like
 * `proteomics#1-data-from-public-mass-spectrometry-based-proteomics-resources`
 * still validate. Markdoc's `matches` only produces a validation warning
 * (it does not strip the value at transform time), so the transform
 * re-checks and degrades a malformed slug to a plain `<span>` rather than
 * emitting a bogus `data-article-id`. `renderNode` separately
 * HTML-escapes the attribute value, so this regex is defence-in-depth
 * plus an author-error signal, not the XSS boundary.
 */
const HELP_SLUG_PATTERN = /^[a-zA-Z0-9_#-]+$/;

const helpTag: Schema = {
  render: 'span',
  // Inline so the tag nests inside its paragraph's inline stream rather
  // than forcing a block break — essential given the paragraph wrapper
  // is suppressed below.
  inline: true,
  selfClosing: false,
  attributes: {
    slug: { type: String, required: true, matches: HELP_SLUG_PATTERN },
  },
  transform(node, config) {
    const { slug } = node.transformAttributes(config);
    const children = node.transformChildren(config);
    if (typeof slug !== 'string' || !HELP_SLUG_PATTERN.test(slug)) {
      // Degrade to a plain span, but warn: a slug outside the allowlist
      // silently loses `data-article-id`, so uniprot.org's help popover
      // would never fire for it with no other signal.
      if (typeof slug === 'string') {
        console.warn(
          `[protvista-uniprot] Help slug ${JSON.stringify(slug)} contains ` +
            `characters outside ${HELP_SLUG_PATTERN}; rendering without ` +
            `data-article-id (the help popover will not fire).`
        );
      }
      return new Tag('span', {}, children);
    }
    return new Tag('span', { 'data-article-id': slug }, children);
  },
};

/**
 * Link override for labels: external links open in a new tab
 * (`target="_blank" rel="noopener noreferrer"`), preserving the behaviour
 * the removed `labelUrl` field had. "External" covers both `http(s)://` and
 * protocol-relative (`//host`) destinations — the latter are off-site
 * navigation too, so they must get the tabnabbing guard. Relative / in-page
 * links (`#anchor`) stay same-tab. `href` is still sanitised at render time
 * by `renderNode`; a destination `sanitizeUrl` would drop to an empty href
 * (a bare relative path, an unsupported scheme) is warned about here rather
 * than rendered as a silent dead link.
 */
const labelLinkNode: Schema = {
  ...Markdoc.nodes.link,
  transform(node, config) {
    const attributes = node.transformAttributes(config);
    const children = node.transformChildren(config);
    const href = attributes.href;
    const external =
      typeof href === 'string' &&
      (/^https?:\/\//i.test(href) || href.startsWith('//'));
    if (typeof href === 'string' && href !== '' && sanitizeUrl(href) === '') {
      console.warn(
        `[protvista-uniprot] Label link ${JSON.stringify(href)} was dropped ` +
          `to an empty href (unsupported scheme or non-absolute path). Use ` +
          `an absolute https://… or a root-relative (/…, #…) URL.`
      );
    }
    return new Tag(
      'a',
      external
        ? { ...attributes, target: '_blank', rel: 'noopener noreferrer' }
        : attributes,
      children
    );
  },
};

/**
 * Markdoc config for the inline-only label surface. Labels are a
 * single-line UI element, so every block wrapper is collapsed to its
 * inline children:
 *
 *   - `document` / `paragraph` — no `<article>` / `<p>` wrapper, so a
 *     plain `"Signal peptide"` label renders as bare text.
 *   - `heading` / `fence` / `blockquote` / `list` / `item` / `hr` /
 *     `table` (+ the `thead` / `tbody` / `tr` / `td` / `th` cells) —
 *     block constructs an author might type by mistake degrade to their
 *     inline text instead of injecting block HTML (`<h1>`, `<ul>`, …)
 *     into a label row. `warnOnBlockNodes` logs when this happens.
 *
 * Overriding `transform` (rather than `render: null`) is required: the
 * heading / list / table node schemas build their tag with a custom
 * `transform` that ignores the `render` field, so only returning the
 * children reliably strips the wrapper.
 *
 * The allowed inline surface is text, `em`, `strong`, `code`, links, and
 * the `{% help %}` tag. Kept separate from the tooltip `markdocConfig`,
 * which deliberately keeps `<p>` and registers no `help` tag.
 */
const inlineOnly = (node?: Schema): Schema => ({
  ...node,
  transform: (n, config) => n.transformChildren(config),
});

/**
 * The block-level node types a single-line label must never render. Single
 * source of truth: drives both the `inlineOnly` neutralisation in
 * `labelMarkdocConfig` and the `warnOnBlockNodes` set below, so the two can
 * never drift out of sync.
 */
const LABEL_BLOCK_NODES = [
  'heading', 'fence', 'blockquote', 'list', 'item', 'hr',
  'table', 'thead', 'tbody', 'tr', 'td', 'th',
] as const;

const labelMarkdocConfig = {
  nodes: {
    document: inlineOnly(Markdoc.nodes.document),
    paragraph: inlineOnly(Markdoc.nodes.paragraph),
    // Images are outside the inline surface (text / em / strong / code /
    // links / help), so degrade `![alt](src)` to its alt text — Markdoc's
    // default image node would otherwise emit an unsanitised `<img src>`
    // that fires an uncontrolled external request on every render.
    image: inlineOnly(Markdoc.nodes.image),
    link: labelLinkNode,
    ...Object.fromEntries(
      LABEL_BLOCK_NODES.map((type) => [type, inlineOnly(Markdoc.nodes[type])])
    ),
  },
  tags: { help: helpTag },
};

/**
 * Block-level constructs are not supported inside a single-line label —
 * `description` (plain-text `title=`) and `dataTooltip` (per-datapoint
 * Markdoc popover) already serve "a paragraph of content". Warn (never
 * throw) when a label's source carries block markup; `labelMarkdocConfig`
 * has already neutralised it to inline text by the time this fires, and
 * `renderLabel`'s memo cache keeps the warning to once per unique label.
 */
const LABEL_BLOCK_NODE_TYPES = new Set<string>(LABEL_BLOCK_NODES);

function warnOnBlockNodes(ast: Node, source: string): void {
  for (const node of ast.walk()) {
    if (LABEL_BLOCK_NODE_TYPES.has(node.type)) {
      console.warn(
        `[protvista-uniprot] Label contains block-level markup, which is ` +
          `not supported — only inline formatting (emphasis, code, links, ` +
          `{% help %}) renders. Source: ${JSON.stringify(source)}`
      );
      return;
    }
  }
}

/**
 * Memo cache for `renderLabel`. Labels are static per config but re-render
 * on every reactive update (group expand/collapse, zoom, pan), so parsing
 * each one through Markdoc every time is wasted work. Keying on
 * `accession` + `source` also collapses the block-markup / bad-slug /
 * dead-link warnings to once per unique label instead of once per frame.
 * The key space is bounded by the config's distinct labels, so the map
 * needs no eviction. The NUL separator can't occur in an accession or
 * a label, so keys never collide across the two fields.
 */
const labelRenderCache = new Map<string, string>();

/**
 * @internal Test hook — clears the `renderLabel` memo cache so warn-count
 * and parse-once assertions stay order-independent. Not part of the public
 * API.
 */
export function __resetLabelCache(): void {
  labelRenderCache.clear();
}

/**
 * Render a group / track `label` (a Markdoc inline source string) to an
 * HTML string for injection via lit's `unsafeHTML`. Reuses the tooltip
 * `renderNode` walker so label links get the same `sanitizeUrl` / escape
 * treatment as tooltip content.
 *
 * `{accession}` is substituted before parsing — the same pre-parse
 * substitution the removed `labelUrl` field used — so authors can write
 * `[AlphaFold](https://alphafold.ebi.ac.uk/entry/{accession})` without
 * learning Markdoc variables. When `accession` is undefined the
 * placeholder is left literal (callers gate accession-bearing labels the
 * same way the old `labelUrl` branch did).
 */
export function renderLabel(source: string, accession?: string): string {
  if (!source) return '';
  const cacheKey = `${accession ?? ''}\u0000${source}`;
  const cached = labelRenderCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const substituted =
    accession != null ? source.split('{accession}').join(accession) : source;
  const ast = Markdoc.parse(substituted);
  warnOnBlockNodes(ast, substituted);
  const html = renderNode(Markdoc.transform(ast, labelMarkdocConfig));
  labelRenderCache.set(cacheKey, html);
  return html;
}

// -----------------------------------------------------------------------------
// Branch: fields
// -----------------------------------------------------------------------------

/**
 * Render a `FieldSpec` value as a plain `<p>`-wrapped HTML-escape.
 * Rich, consumer-specific rendering goes through the event-listener
 * pattern (listen for the Nightingale `change` event, mount your own
 * UI, set `notooltip` on the element) rather than per-field hooks
 * inside a `kind: 'fields'` spec.
 */
function renderFieldValue(value: unknown): string {
  if (value == null || value === '') return '';
  return `<p>${escapeHtml(String(value))}</p>`;
}

function renderFieldsSpec(item: unknown, fields: FieldSpec[]): string {
  return fields
    .map((field) => {
      const value = resolvePath(item, field.path);
      if (value == null || value === '') return '';
      return `<h5>${escapeHtml(field.label)}</h5>${renderFieldValue(value)}`;
    })
    .filter(Boolean)
    .join('');
}

// -----------------------------------------------------------------------------
// Branch: markdown
// -----------------------------------------------------------------------------

function renderMarkdownSpec(
  item: unknown,
  template: string,
  extraVariables: Record<string, unknown> | undefined,
  ctx: TooltipContext
): string {
  const ast = Markdoc.parse(template);
  // Markdoc looks up `{% $foo %}` template references against this
  // map by the unprefixed key (`foo`), so `ctx` is stored under its
  // bare name. Authored templates reach per-track context via
  // `{% $ctx.accession %}`, `{% $ctx.trackId %}`, `{% $ctx.kind %}`.
  const variables = {
    ...(item as Record<string, unknown>),
    ...(extraVariables ?? {}),
    ctx,
  };
  const content = Markdoc.transform(ast, {
    ...markdocConfig,
    variables,
  });
  return renderNode(content);
}

// -----------------------------------------------------------------------------
// Auto-fallback for "no spec configured"
// -----------------------------------------------------------------------------

const AUTO_FALLBACK_MAX_ROWS = 10;

const AUTO_FALLBACK_RESERVED_KEYS = new Set([
  'alternativeSequence',
  'begin',
  'clinicalSignificances',
  'color',
  'consequenceType',
  'description',
  'end',
  'evidences',
  'fill',
  'hasPredictions',
  'locations',
  'opacity',
  'protvistaFeatureId',
  'residuesToHighlight',
  'score',
  'shape',
  'start',
  'tooltipContent',
  'type',
  'variant',
  'variants',
  'wildType',
  'xrefNames',
  'xrefs',
]);

type AutoFallbackRow = {
  label: string;
  value?: unknown;
  markdown?: string;
  variables?: Record<string, unknown>;
};

const isPresent = (value: unknown): boolean => {
  if (value == null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
};

const isScalar = (value: unknown): value is string | number | boolean =>
  ['string', 'number', 'boolean'].includes(typeof value);

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  return Number(value.toPrecision(3)).toString();
}

function formatScore(value: unknown, kind: string): string {
  if (typeof value !== 'number') return String(value);
  if (!Number.isFinite(value)) return String(value);
  const text =
    kind === 'alphafold-confidence'
      ? Number(value.toFixed(1)).toString()
      : formatNumber(value);
  return withScoreClass(kind, value, text);
}

function scoreLabel(kind: string): string {
  if (kind === 'alphafold-confidence') return 'pLDDT';
  // Both AlphaMissense kinds (`-pathogenicity`, `-heatmap`) score the same
  // quantity, so they share one label. Prefix-matched on the provider rather
  // than listed, so a future AlphaMissense kind inherits it.
  if (kind.startsWith('alphamissense-')) return 'Pathogenicity score';
  return 'Score';
}

function labelFromKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/);
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function scalarValue(value: unknown): string {
  if (typeof value === 'number') return formatNumber(value);
  return String(value);
}

function clinicalSignificanceLabel(value: unknown): string {
  if (isScalar(value)) return String(value);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const label = obj.type ?? obj.label ?? obj.name;
    if (isScalar(label)) return String(label);
  }
  return '';
}

function formatClinicalSignificances(value: unknown): string {
  const values = Array.isArray(value) ? value : [value];
  return values.map(clinicalSignificanceLabel).filter(Boolean).join(', ');
}

function firstScalar(...values: unknown[]): string {
  for (const value of values) {
    if (isScalar(value) && String(value) !== '') return String(value);
  }
  return '';
}

function xrefLabel(value: unknown): string {
  if (isScalar(value)) return String(value);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return firstScalar(
      obj.name,
      obj.id,
      obj.accession,
      obj.database,
      obj.source
    );
  }
  return '';
}

function xrefUrl(value: unknown): unknown {
  if (!value || typeof value !== 'object') return undefined;
  const obj = value as Record<string, unknown>;
  return obj.url ?? obj.href;
}

function markdownLinkDestination(value: unknown): string {
  return String(value)
    .trim()
    .replace(/[\s(){}<>]/g, (char) => encodeURIComponent(char));
}

function formatXrefs(value: unknown): Pick<
  AutoFallbackRow,
  'markdown' | 'variables'
> | null {
  const xrefs = Array.isArray(value) ? value : [value];
  const variables: Record<string, unknown> = {};
  const parts = xrefs
    .map((xref, index) => {
      const label = xrefLabel(xref);
      if (!label) return '';
      const textKey = `autoFallbackXref${index}Text`;
      variables[textKey] = label;
      const url = xrefUrl(xref);
      if (sanitizeUrl(url)) {
        return `[{% $${textKey} %}](${markdownLinkDestination(url)})`;
      }
      return `{% $${textKey} %}`;
    })
    .filter(Boolean);
  if (parts.length === 0) return null;
  return { markdown: parts.join(', '), variables };
}

function evidenceSource(value: unknown): string {
  if (isScalar(value)) return String(value);
  if (!value || typeof value !== 'object') return '';
  const obj = value as Record<string, unknown>;
  const source = obj.source;
  if (isScalar(source)) return String(source);
  if (source && typeof source === 'object') {
    const sourceObj = source as Record<string, unknown>;
    return firstScalar(sourceObj.id, sourceObj.name, sourceObj.url);
  }
  return firstScalar(obj.sourceId, obj.sourceName, obj.url, obj.code);
}

function formatEvidences(value: unknown): string {
  const evidences = Array.isArray(value) ? value : [value];
  const count = evidences.length;
  const firstSource = evidenceSource(evidences[0]);
  const summary = `${count} ${count === 1 ? 'evidence' : 'evidences'}`;
  return firstSource ? `${summary}; first source: ${firstSource}` : summary;
}

function variantValue(obj: Record<string, unknown>): string {
  const alternate = isPresent(obj.alternativeSequence)
    ? obj.alternativeSequence
    : obj.variant;
  if (isPresent(obj.wildType) && isPresent(alternate)) {
    return `${String(obj.wildType)} -> ${String(alternate)}`;
  }
  if (isPresent(alternate)) return String(alternate);
  return '';
}

function buildAutoFallbackRows(
  obj: Record<string, unknown>,
  ctx: TooltipContext
): AutoFallbackRow[] {
  const rows: AutoFallbackRow[] = [];
  const add = (label: string, value: unknown) => {
    if (isPresent(value)) rows.push({ label, value });
  };

  add('Type', obj.type);
  add('Description', obj.description);

  const start = isPresent(obj.start) ? obj.start : obj.begin;
  if (isPresent(start) && isPresent(obj.end)) {
    if (String(start) === String(obj.end)) add('Position', start);
    else {
      add('Start', start);
      add('End', obj.end);
    }
  } else {
    add('Start', start);
    add('End', obj.end);
  }

  add('Variant', variantValue(obj));
  add('Consequence', obj.consequenceType);

  const clinicalSignificances = formatClinicalSignificances(
    obj.clinicalSignificances
  );
  add('Clinical significance', clinicalSignificances);

  if (isPresent(obj.score)) {
    rows.push({
      label: scoreLabel(ctx.kind),
      value: formatScore(obj.score, ctx.kind),
    });
  }

  const xrefs = formatXrefs(obj.xrefs);
  if (xrefs) {
    rows.push({
      label: 'Cross-references',
      ...xrefs,
    });
  }

  if (isPresent(obj.evidences)) {
    add('Evidence', formatEvidences(obj.evidences));
  }

  for (const [key, value] of Object.entries(obj)) {
    if (rows.length >= AUTO_FALLBACK_MAX_ROWS) break;
    if (key.startsWith('_')) continue;
    if (AUTO_FALLBACK_RESERVED_KEYS.has(key)) continue;
    if (!isPresent(value) || !isScalar(value)) continue;
    rows.push({ label: labelFromKey(key), value: scalarValue(value) });
  }

  return rows.slice(0, AUTO_FALLBACK_MAX_ROWS);
}

function renderAutoFallbackRows(
  rows: AutoFallbackRow[],
  ctx: TooltipContext
): string {
  const variables: Record<string, unknown> = {};
  const template = rows
    .map((row, index) => {
      const labelKey = `autoFallbackLabel${index}`;
      variables[labelKey] = row.label;
      const heading = `##### {% $${labelKey} %}`;
      if (row.markdown) {
        Object.assign(variables, row.variables);
        return `${heading}\n\n${row.markdown}`;
      }
      const key = `autoFallbackValue${index}`;
      variables[key] = row.value;
      return `${heading}\n\n{% $${key} %}`;
    })
    .join('\n\n');
  return renderMarkdownSpec({}, template, variables, ctx);
}

/**
 * When a track has no configured `dataTooltip` and no default for its
 * `kind` (or no `kind` at all), try to salvage a sensible tooltip from
 * the item's shape. The fallback stays compact, but it now includes
 * common rich fields emitted by adapters and post-adapter transforms:
 * variant details, significance, scores, xrefs, evidences, and any
 * remaining top-level scalar slots.
 *
 * `start` takes precedence over `begin` (the raw UniProt API form) so
 * the "Start" label doesn't appear twice on items that have both. The
 * synthesized content is rendered through Markdoc so fallback links and
 * escaping follow the same path as authored markdown tooltips.
 */
function renderAutoFallback(item: unknown, ctx: TooltipContext): string {
  if (item == null || typeof item !== 'object') return '';
  const obj = item as Record<string, unknown>;
  const rows = buildAutoFallbackRows(obj, ctx);
  if (rows.length === 0) return '';
  return renderAutoFallbackRows(rows, ctx);
}

// -----------------------------------------------------------------------------
// Unknown-field tracking
// -----------------------------------------------------------------------------

/** One field path a spec references: as written, and pre-split for the walk. */
interface FieldRef {
  path: string;
  segments: readonly string[];
}

/**
 * Memo of the field references in each markdown template. Every track that
 * authors a template gets a tracker per load, and the parse it needs is the
 * same each time; the key space is bounded by the config's distinct
 * templates, so — like `labelRenderCache` — the map needs no eviction.
 */
const markdownRefCache = new Map<string, readonly FieldRef[]>();

/**
 * Collect every variable path in a Markdoc attribute value, in source order:
 * the `{% $x %}` interpolation itself, `{% if $x %}`, a function's
 * parameters (`equals($x, "y")`, `not($x)`), a tag attribute
 * (`{% link href=$x %}`), and anything nested in an array or hash literal.
 */
function collectVariablePaths(value: unknown, out: FieldRef[]): void {
  if (Markdoc.Ast.isVariable(value)) {
    const segments = value.path.map(String);
    out.push({ path: segments.join('.'), segments });
  } else if (Markdoc.Ast.isFunction(value)) {
    for (const param of Object.values(value.parameters)) {
      collectVariablePaths(param, out);
    }
  } else if (Array.isArray(value)) {
    for (const entry of value) collectVariablePaths(entry, out);
  } else if (value && typeof value === 'object' && !Markdoc.Ast.isAst(value)) {
    for (const entry of Object.values(value)) collectVariablePaths(entry, out);
  }
}

/** Keep the first occurrence of each path, in order. */
function dedupeRefs(refs: FieldRef[]): FieldRef[] {
  const seen = new Set<string>();
  return refs.filter(({ path }) => !seen.has(path) && !!seen.add(path));
}

/**
 * The field paths a tooltip spec references, deduplicated in the order they
 * first appear: each `fields` entry's `path`, or every Markdoc variable in a
 * `markdown` template, dotted (`variantType.wildType`, `items.0.id`).
 */
function fieldRefs(spec: TooltipSpec): readonly FieldRef[] {
  if (spec.kind === 'fields') {
    // `path: ''` resolves to the item itself, so it names no field.
    return dedupeRefs(
      spec.fields
        .filter(({ path }) => path !== '')
        .map(({ path }) => ({ path, segments: path.split('.') }))
    );
  }
  const cached = markdownRefCache.get(spec.template);
  if (cached) return cached;
  // Parse, not transform: a reference counts whether or not the branch it
  // sits in renders. The parse decides what is a reference exactly as the
  // render does: `{% $x %}` inside inline code is literal text and never
  // appears as a variable, while one inside a fence is interpolated, and
  // does.
  const ast = Markdoc.parse(spec.template);
  const refs: FieldRef[] = [];
  for (const node of [ast, ...ast.walk()]) {
    collectVariablePaths(node.attributes, refs);
  }
  const deduped = dedupeRefs(refs);
  markdownRefCache.set(spec.template, deduped);
  return deduped;
}

/** `Object.hasOwn`, which the ES2021 target does not have. */
const hasOwn = (value: unknown, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

/**
 * Whether a field path *exists* on a value, as distinct from whether it has a
 * value there. Each segment must be an own key of the value before it.
 * `hasOwnProperty` boxes a primitive, so `description.length` on a string and
 * `items.0` on an array hold without a special case (`in` would throw on the
 * string).
 *
 * A key that holds `null` or `undefined` before the last segment ends the
 * walk as present: the record has that field and says it has no value there,
 * which is data, not a mistake in the template. So does `''`, `null` or
 * `undefined` at the leaf.
 */
function pathExists(scope: unknown, segments: readonly string[]): boolean {
  let current = scope;
  for (const segment of segments) {
    if (current == null) return true;
    if (!hasOwn(current, segment)) return false;
    current = (current as Record<string, unknown>)[segment];
  }
  return true;
}

/**
 * What a markdown template's paths rooted outside the item resolve against:
 * the template's `variables`, then `ctx` (later keys shadowing earlier, as in
 * the render scope). `undefined` for a `fields` spec, whose paths always read
 * the item.
 */
function fixedScopeOf(
  spec: TooltipSpec,
  ctx: TooltipContext
): Record<string, unknown> | undefined {
  return spec.kind === 'markdown' ? { ...spec.variables, ctx } : undefined;
}

/**
 * Accumulates, over one track's items, which of its spec's field paths no
 * item carries. See `createTooltipFieldTracker`.
 */
export interface TooltipFieldTracker {
  /** Note one item the spec rendered against. */
  observe(item: unknown): void;
  /**
   * The referenced paths no observed item carried, in template order. `[]`
   * when nothing was observed, and on every call after the first. Returns
   * rather than logs: the loader that drives this has no console, and the
   * element routes the result (`src/errors/router.ts`).
   */
  flush(): string[];
}

/**
 * Track one track's authored `dataTooltip` against the items it renders, so
 * a template naming a field the data never carries can be reported once per
 * track rather than rendering blank in silence.
 *
 * The references are extracted statically, once per spec, into a pending
 * set; each observed item deletes the ones it has. Once every reference has
 * been seen, observing an item costs nothing. In a markdown template a path
 * rooted at `ctx`, or at a key of `spec.variables`, resolves against those
 * (later keys shadowing earlier, as in the render scope) — never against the
 * item — so it is checked here, once. A `fields` path always reads the item.
 */
export function createTooltipFieldTracker(
  spec: TooltipSpec,
  ctx: TooltipContext
): TooltipFieldTracker {
  const refs = fieldRefs(spec);
  const fixedScope = fixedScopeOf(spec, ctx);
  const fixedMisses = new Set<string>();
  const pending = new Map<string, readonly string[]>();
  for (const { path, segments } of refs) {
    if (fixedScope && hasOwn(fixedScope, segments[0])) {
      if (!pathExists(fixedScope, segments)) fixedMisses.add(path);
    } else {
      pending.set(path, segments);
    }
  }
  let observed = false;
  let flushed = false;
  return {
    observe(item) {
      if (item == null || typeof item !== 'object') return;
      observed = true;
      for (const [path, segments] of pending) {
        if (pathExists(item, segments)) pending.delete(path);
      }
    },
    flush() {
      if (flushed || !observed) {
        flushed = true;
        return [];
      }
      flushed = true;
      return refs
        .map(({ path }) => path)
        .filter((path) => fixedMisses.has(path) || pending.has(path));
    },
  };
}

/**
 * The text of a tooltip field-miss warning, without the console's
 * `[protvista-uniprot]` tag — the element adds that for the console line, and
 * the event and the issue carry this text as is.
 *
 * `trackPath` names the row as the issue path does: `group/track`, or the
 * bare track id on a standalone row, whose group is synthetic.
 */
export function formatTooltipFieldMiss(
  trackPath: string,
  fields: readonly string[]
): string {
  return `Track ${trackPath}: dataTooltip references unknown fields: ${fields.join(', ')}`;
}

// -----------------------------------------------------------------------------
// Fallback for a record the authored template has nothing to say about
// -----------------------------------------------------------------------------

/**
 * When a record gets the track's default tooltip instead of its authored
 * one. See `createTooltipFallback`.
 */
export interface TooltipFallback {
  /** The spec to render instead; `undefined` means the automatic tooltip. */
  readonly spec: TooltipSpec | undefined;
  /** Whether `html`, the authored spec rendered for `item`, gives way. */
  applies(item: unknown, html: string): boolean;
}

/** A field with no value: absent, `null`, or a blank cell. */
const hasNoValue = (value: unknown): boolean =>
  value === undefined || value === null || value === '';

/**
 * Whether rendered tooltip HTML shows any letter or digit, once its tags and
 * character references are gone. Punctuation and whitespace alone (the
 * ` · ` left between two empty fields, or the `<p></p>` of a template whose
 * `{% if %}` guards all failed) are not text.
 */
function hasVisibleText(html: string): boolean {
  const text = html
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, '');
  return /[\p{L}\p{N}]/u.test(text);
}

/**
 * Decide, per record, when an authored `dataTooltip` gives way to the
 * track's default (`defaultSpec`: its kind's built-in tooltip, or
 * `undefined` for the automatic one — what the track would show with no
 * `dataTooltip`). Both must hold:
 *
 *   - the template references at least one field of the record, and none of
 *     them has a value on this record. Paths rooted at `ctx` or a key of the
 *     template's `variables` read those, not the record, so they are left
 *     out, as the field tracker leaves them out;
 *   - what the template rendered for the record has no letter or digit.
 *
 * The first is the rule: a template with nothing to work with. The second
 * keeps a template that has its own wording for the case — an
 * `{% else /%}No gene recorded` branch, or fixed text such as `Lab hit` —
 * because that is a working tooltip the author wrote, not leftover
 * punctuation.
 */
export function createTooltipFallback(
  authored: TooltipSpec,
  ctx: TooltipContext,
  defaultSpec: TooltipSpec | undefined
): TooltipFallback {
  const fixedScope = fixedScopeOf(authored, ctx);
  const itemPaths = fieldRefs(authored)
    .filter(({ segments }) => !(fixedScope && hasOwn(fixedScope, segments[0])))
    .map(({ path }) => path);
  return {
    spec: defaultSpec,
    applies: (item, html) =>
      itemPaths.length > 0 &&
      itemPaths.every((path) => hasNoValue(resolvePath(item, path))) &&
      !hasVisibleText(html),
  };
}

// -----------------------------------------------------------------------------
// Entry point
// -----------------------------------------------------------------------------

/**
 * Render a tooltip HTML string for a single item.
 *
 * When `spec` is `undefined` (e.g. a track with no configured
 * `dataTooltip` and no per-kind default) the resolver falls back to
 * compact Markdoc content drawn from common adapted payload fields —
 * see `renderAutoFallback`. If the item has none of those fields the
 * result is still `''`. Callers attach the returned string to
 * `feature.tooltipContent`; Nightingale reads it on hover.
 *
 * `fieldTracker`, when given, observes every item `spec` renders against
 * (never one the auto-fallback renders), so the caller can report the
 * spec's references no item carried. It does not change the output.
 *
 * `fallback`, when given, can replace what `spec` rendered for the item with
 * the track's default (see `createTooltipFallback`). The tracker has already
 * seen the item by then, so a field-miss report is the same either way.
 */
export function resolveTooltip(
  item: unknown,
  spec: TooltipSpec | undefined,
  ctx: TooltipContext,
  fieldTracker?: TooltipFieldTracker,
  fallback?: TooltipFallback
): string {
  if (!spec) return renderAutoFallback(item, ctx);
  fieldTracker?.observe(item);
  const html = renderSpec(item, spec, ctx);
  return fallback?.applies(item, html)
    ? resolveTooltip(item, fallback.spec, ctx)
    : html;
}

function renderSpec(
  item: unknown,
  spec: TooltipSpec,
  ctx: TooltipContext
): string {
  switch (spec.kind) {
    case 'fields':
      return renderFieldsSpec(item, spec.fields);
    case 'markdown':
      return renderMarkdownSpec(item, spec.template, spec.variables, ctx);
    default: {
      const _exhaustive: never = spec;
      return String(_exhaustive);
    }
  }
}
