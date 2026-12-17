import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import mermaid from 'astro-mermaid';
import starlightLlmsTxt from 'starlight-llms-txt';
import starlightLinksValidator from 'starlight-links-validator';

// The playground page imports the framework-free component, which does
// `import icon from './icons/x.svg'` and hands the result straight to lit's
// `unsafeHTML` — the library's own Vite build inlines those as raw SVG
// *strings* (vite-plugin-svgo). Astro instead resolves an `.svg` import to an
// image-metadata *object*, which `unsafeHTML` rejects (the component's
// `inlineSvg` guard then degrades it to '' — a blank icon).
//
// Redirect just the library's own `src/icons/*.svg` imports, at resolve time,
// to Vite's built-in `?raw` loader — a reliable default-export string that is
// exempt from Astro's asset pipeline — so the raw SVG reaches `unsafeHTML` and
// the icons render. Doing this in `resolveId` (not `load`) intercepts the
// specifier before Astro's asset resolver ever sees a bare `.svg` to claim,
// which the previous `load`-hook approach did not reliably win. Scoped to that
// one directory so it never touches Astro's own asset handling.
function inlineLibIcons() {
  return {
    name: 'protvista-inline-lib-icons',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.endsWith('.svg')) return null;
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      if (!resolved) return null;
      // Normalise separators so the match holds on Windows (backslash paths)
      // as well as POSIX; otherwise icons silently aren't inlined on Windows.
      const path = resolved.id.split('?')[0].replace(/\\/g, '/');
      if (path.includes('/src/icons/')) return `${resolved.id}?raw`;
      return null;
    },
  };
}

// ProtVista documentation site (Astro + Starlight).
//
// Astro is rooted at `docs/` (via `astro <cmd> --root docs` in package.json) so
// its `src/` does not collide with the library `src/` at the repo root. The
// whole site — docs and the native /playground page — builds into the repo-root
// `site/` directory. The only separate step is the tiny Lighthouse harness
// (bench.html), which `vite.bench.config.mjs` merges into the same `site/`
// afterwards (`emptyOutDir: false`); everything user-facing is one `astro build`.
//
// Deployed at https://ebi-webcomponents.github.io/protvista/ (matches the
// `$schema` URL in src/default-config.yaml). Confirm before merging.
export default defineConfig({
  site: 'https://ebi-webcomponents.github.io',
  base: '/protvista',
  outDir: '../site',
  // The playground is a full-screen app view; the dev-only Astro toolbar (the
  // bottom Inspect/Audit/Settings bar) just clutters it. Off everywhere — it
  // never ships in the production build regardless.
  devToolbar: { enabled: false },
  // The native /playground page (docs/src/pages/playground.astro) imports the
  // library source (the component + playground modules) from the repo root at
  // `../../../src`, which is outside Astro's project root (docs/). Allow it.
  vite: {
    plugins: [inlineLibIcons()],
    server: { fs: { allow: ['..'] } },
    // Bundle `js-yaml` into the prerender build instead of leaving it as an
    // external import. Two majors are installed: the library depends on 5.x
    // (named exports only) and Starlight on 4.x (`import yaml from
    // 'js-yaml'`). Externalised, Starlight's bare `js-yaml` import is resolved
    // by Node from `site/.prerender/`, which walks up to the root copy — 5.x —
    // and `astro build` dies with "does not provide an export named
    // 'default'". Bundling resolves it at build time relative to the importer,
    // so Starlight gets its own 4.x. Same failure class as Astro's built-in
    // `neotraverse` entry (withastro/astro#17508).
    resolve: { noExternal: ['js-yaml'] },
    // Pre-bundle the playground page's heavy client-side deps at server start.
    // Otherwise Vite discovers them mid-load on the first open of /playground
    // (its script pulls the whole component graph), re-optimizes, and 504s the
    // in-flight requests ("Outdated Optimize Dep"). Listing the top-level deps
    // trades a slightly slower cold start for no re-optimize churn.
    optimizeDeps: {
      include: [
        'lit',
        'lit/decorators.js',
        'lit/directives/unsafe-html.js',
        'timing-functions',
        'color-hash',
        'ajv',
        'js-yaml',
        // Imported on the first image export; found then, it would reload
        // the page mid-export.
        '@zumer/snapdom',
        '@floating-ui/dom',
        'codemirror',
        '@codemirror/state',
        '@codemirror/lang-yaml',
        '@codemirror/lang-json',
        '@codemirror/lint',
        '@nightingale-elements/nightingale-colored-sequence',
        '@nightingale-elements/nightingale-filter',
        '@nightingale-elements/nightingale-linegraph-track',
        '@nightingale-elements/nightingale-manager',
        '@nightingale-elements/nightingale-navigation',
        '@nightingale-elements/nightingale-sequence',
        '@nightingale-elements/nightingale-sequence-heatmap',
        '@nightingale-elements/nightingale-structure',
        '@nightingale-elements/nightingale-track-canvas',
        '@nightingale-elements/nightingale-variation-canvas',
      ],
    },
  },
  integrations: [
    // Renders ```mermaid fenced blocks as diagrams (e.g. the one in
    // configuration-vs-data). Must precede starlight. Requires the
    // `astro-mermaid` + `mermaid` packages.
    mermaid({ theme: 'default' }),
    starlight({
      title: 'ProtVista',
      description:
        'Embed an interactive protein feature viewer and load your own data — no framework required.',
      // "Edit page" link on every page: this base + the page's path relative
      // to docs/ (e.g. src/content/docs/tutorial.md), on `main`, the branch the
      // site documents. Generated pages opt out with `editUrl: false`.
      editLink: {
        baseUrl:
          'https://github.com/ebi-webcomponents/protvista/edit/main/docs/',
      },
      // Keeps the splash home's three hero buttons on one row (see the file).
      customCss: ['./src/styles/hero.css'],
      // Every page states which version it documents, as a chip beside the
      // social icons in the header. Starlight has no slot there, so the chip
      // rides on a `SocialIcons` override that reproduces the default markup.
      // See the component for why it exists and why it is not a banner.
      // The `Footer` override adds the funding acknowledgement the grant
      // requires on every page (see the component).
      components: {
        SocialIcons: './src/components/SocialIcons.astro',
        Footer: './src/components/Footer.astro',
      },
      // Serve the site favicon (docs/public/favicon.svg → /protvista/favicon.svg).
      // Written base-absolute because Astro does not prefix `base` onto head hrefs.
      head: [
        {
          tag: 'link',
          attrs: {
            rel: 'icon',
            href: '/protvista/favicon.svg',
            type: 'image/svg+xml',
          },
        },
      ],
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/ebi-webcomponents/protvista',
        },
      ],
      // The playground is a full-screen, framework-free Astro page (not a
      // Starlight doc), linked from the top nav.
      // Sidebar links are page slugs; pages land under src/content/docs/.
      sidebar: [
        // The playground is a separate full-screen Astro page (not a doc);
        // link to it from the top of the sidebar. Starlight prepends the base.
        { label: 'Playground ↗', link: '/playground/' },
        // A single link to the blog index, which lists every post. Keeping the
        // sidebar to one entry means a new post needs no config change — only
        // a line in blog/index.md.
        { label: 'Blog', link: '/blog/' },
        { label: 'Webinar', link: '/webinar' },
        {
          label: 'Getting started',
          items: [
            { label: 'Overview', link: '/overview' },
            { label: 'Tutorial', link: '/tutorial' },
            { label: 'Embed the viewer', link: '/embed' },
            { label: 'Author a config', link: '/configure' },
          ],
        },
        {
          label: 'How-to guides',
          items: [
            { label: 'Load your own data', link: '/your-data' },
            { label: 'Proteins outside UniProt', link: '/sequence-only' },
            { label: 'Theme the viewer', link: '/theming' },
            { label: 'Customize the layout', link: '/customize-layout' },
            { label: 'Author tooltips', link: '/data-tooltip' },
            { label: 'Rich tooltips in React', link: '/react-integration' },
            { label: 'Troubleshoot errors', link: '/troubleshooting' },
            { label: 'Escape hatches', link: '/escape-hatches' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { label: 'Built-in track kinds', link: '/track-kinds' },
            { label: 'Adapter reference', link: '/adapter-reference' },
            { label: 'Events', link: '/events' },
            {
              label: 'Type and shape vocabulary',
              link: '/type-and-shape-vocabulary',
            },
            {
              label: 'Accessibility and known limitations',
              link: '/accessibility',
            },
          ],
        },
        {
          label: 'Explanation',
          items: [
            { label: 'Configuration vs data', link: '/configuration-vs-data' },
          ],
        },
      ],
      plugins: [
        // Generates llms-full.txt, llms-small.txt and
        // _llms-txt/config-authoring.txt from the pages at build time, so
        // what an AI assistant reads can't drift from the docs.
        starlightLlmsTxt({
          promote: [
            'index',
            'tutorial',
            'configure',
            'your-data',
            'track-kinds',
          ],
          exclude: ['blog/**', 'webinar'], // applies to llms-small.txt only
          customSets: [
            {
              label: 'Config authoring',
              description: 'everything needed to write a viewer config',
              paths: [
                'tutorial',
                'configure',
                'your-data',
                'sequence-only',
                'track-kinds',
                'adapter-reference',
                'type-and-shape-vocabulary',
                'data-tooltip',
                'troubleshooting',
              ],
            },
          ],
          // Drops the "Section titled …" text of heading anchor links.
          customSelectors: { all: ['.sl-anchor-link'] },
          // The shortened files (llms-small.txt and the custom sets) leave
          // out tips and <details>, but keep notes: one says the config
          // syntax is v5 only, a mistake AI assistants make.
          minify: { note: false },
        }),
        // Fails the build on a broken internal link or #anchor. The excluded
        // paths are not Starlight pages (the playground, schemas, sample data).
        starlightLinksValidator({
          exclude: [
            '/protvista/playground',
            '/protvista/playground/**',
            '/protvista/schema/**',
            '/protvista/sample-data/**',
            '/protvista/default-config.yaml',
          ],
        }),
      ],
    }),
  ],
});
