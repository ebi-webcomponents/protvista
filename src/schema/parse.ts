/**
 * Shared JSON / YAML parser used by `loadConfig` and the
 * `extends` merger.
 *
 * Kept in its own module (rather than a private helper inside
 * `load.ts`) because the `extends` resolver also needs to parse
 * fetched base-config text, and factoring the parser avoids a
 * circular import between `load.ts` and `extends.ts`.
 *
 * `js-yaml` is lazy-loaded via dynamic `import()` so JSON-only
 * adopters never pay for the parser — the Vite chunker splits it
 * into its own asynchronous chunk.
 */

import type { ValidationIssue } from './errors.js';

/** Parser formats accepted by `parseConfigText`. */
export type ParseFormat = 'auto' | 'json' | 'yaml';

/**
 * Parse a raw string into a plain JS value, auto-detecting JSON vs
 * YAML by the leading non-whitespace character.
 *
 * @throws `SyntaxError` if the string is neither valid JSON nor valid
 *   YAML, or if it holds no document at all (blank, whitespace, or
 *   comments only). A parser error is re-thrown unchanged so callers
 *   see line/column information.
 *
 * @param onWarning Called for each `yaml-indentation` warning: text that
 *   parses today but that the next major version will reject. `line` is
 *   1-based.
 */
export async function parseConfigText(
  text: string,
  format: ParseFormat = 'auto',
  onWarning?: (issue: ValidationIssue, line: number) => void
): Promise<unknown> {
  const resolved = format === 'auto' ? detectFormat(text) : format;
  if (resolved === 'json') return JSON.parse(text);
  return parseYaml(text, onWarning);
}

/**
 * Content-based format detection. Any string whose first
 * non-whitespace character is `{` or `[` is JSON; everything else is
 * YAML. This tracks the de facto convention used by every polyglot
 * config loader (VS Code settings, GitHub Actions, etc.) and does
 * the right thing for common YAML documents (which almost never
 * start with a bracket).
 */
function detectFormat(text: string): 'json' | 'yaml' {
  const trimmed = text.trimStart();
  const first = trimmed.charAt(0);
  if (first === '{' || first === '[') return 'json';
  return 'yaml';
}

/**
 * Lazy-load `js-yaml` and parse. Uses `load` (not `loadAll`) because
 * the config schema is defined for a single root document.
 */
async function parseYaml(
  text: string,
  onWarning?: (issue: ValidationIssue, line: number) => void
): Promise<unknown> {
  // A document with no content — blank, whitespace, or comments only —
  // is version-dependent upstream: `js-yaml` 4.x returns `undefined` /
  // `null`, 5.x throws. Pin the contract here so it belongs to this
  // parser rather than to whichever major is installed. A bare `---`
  // counts as content and still parses to `null`, as it does in both.
  const hasContent = text.split('\n').some((line) => {
    const trimmed = line.trim();
    return trimmed !== '' && !trimmed.startsWith('#');
  });
  if (!hasContent) {
    throw new SyntaxError('expected a document, but the input is empty');
  }
  const lines = new Set<number>();
  return (await yamlReader())(text, (warning) => {
    // `js-yaml` 4.x warns about exactly the indentation 5.x rejects. Its other
    // warnings (an unknown `%` directive) are about text 5.x still reads.
    if (warning.reason !== 'deficient indentation') return;
    const line = (warning.mark?.line ?? 0) + 1;
    // Nested brackets closing on one line are one thing to fix.
    if (lines.has(line)) return;
    lines.add(line);
    onWarning?.(
      {
        path: '/',
        message:
          `Line ${line} of the YAML needs more indentation: the next major version of ` +
          'protvista-uniprot will not load this config. Indent every line of a multi-line ' +
          '[…], {…} or quoted value, including the closing bracket, further than the key it belongs to.',
        code: 'yaml-indentation',
        severity: 'warning',
      },
      line
    );
  });
}

/** The parts of a `js-yaml` warning (a `YAMLException`) read here. */
interface YamlWarning {
  reason?: string;
  /** `line` is 0-based. */
  mark?: { line?: number };
}

/**
 * The YAML reader behind {@link parseConfigText}: `js-yaml`'s `load` with
 * the schema the parser pins, for a caller that must agree with the parser
 * on how a scalar reads (the playground writing a value plain or quoted).
 * It throws what `load` throws, and is lazy-loaded like the parser.
 *
 * Pins `CORE_SCHEMA` explicitly — the narrowest schema `js-yaml`
 * offers (the failsafe types plus `null` / bool / int / float). It
 * carries no `!!js/function` or `!!js/regexp` tags that would
 * construct arbitrary JS objects, and no merge keys or timestamps.
 * Configs are authored input, not trusted code, so we name the schema
 * rather than relying on the library's version-dependent default.
 *
 * `SAFE_SCHEMA` is kept in the lookup below only as a zero-cost guard:
 * neither the pinned 4.x nor 5.x exports that name, so the `??` has
 * always fallen through to `CORE_SCHEMA`.
 */
export async function yamlReader(): Promise<
  (text: string, onWarning?: (warning: YamlWarning) => void) => unknown
> {
  const mod = await import('js-yaml');
  // Two concrete shapes reach here, so tolerate either: native Node
  // ESM hands back the namespace directly (`mod.load`), while esbuild
  // pre-bundling — `js-yaml` is in `optimizeDeps.include` for both the
  // browser test project and the docs playground — can apply CJS
  // interop and nest it (`mod.default.load`).
  type YamlModule = {
    load: (
      text: string,
      opts?: { schema?: unknown; onWarning?: (warning: YamlWarning) => void }
    ) => unknown;
    SAFE_SCHEMA?: unknown;
  };
  const yaml: YamlModule =
    typeof (mod as { load?: unknown }).load === 'function'
      ? (mod as unknown as YamlModule)
      : (mod as unknown as { default: YamlModule }).default;
  // Falling back to the library default (no opts) if neither name is
  // reachable keeps this forward-compatible across another rename.
  const schema =
    (yaml as { SAFE_SCHEMA?: unknown; CORE_SCHEMA?: unknown }).SAFE_SCHEMA ??
    (yaml as { CORE_SCHEMA?: unknown }).CORE_SCHEMA;
  return (text, onWarning) =>
    yaml.load(text, {
      ...(schema !== undefined && { schema }),
      ...(onWarning && { onWarning }),
    });
}
