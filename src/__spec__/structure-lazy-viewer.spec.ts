/**
 * `<nightingale-structure>` carries Mol*, so the structure panel must load it
 * only when a panel is put on a page: the package root imports the panel, and
 * a page that shows no structure would otherwise download Mol* too.
 */
import { it, expect, vi, afterEach } from 'vitest';

const viewerLoaded = vi.hoisted(() => vi.fn());

vi.unmock('../protvista-uniprot-structure');
vi.mock('@nightingale-elements/nightingale-structure', () => {
  viewerLoaded();
  return { default: class extends HTMLElement {} };
});

afterEach(() => {
  document.body.replaceChildren();
});

it('loads the 3D viewer when a panel is connected, not on import', async () => {
  await import('../protvista-uniprot-structure');
  const panel = document.createElement('protvista-uniprot-structure');
  expect(viewerLoaded).not.toHaveBeenCalled();
  expect(customElements.get('nightingale-structure')).toBeUndefined();

  document.body.append(panel);
  await customElements.whenDefined('nightingale-structure');
  expect(viewerLoaded).toHaveBeenCalledOnce();
});
