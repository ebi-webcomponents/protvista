/**
 * The chains `<protvista-uniprot-structure>` asks the viewer to emphasise for
 * a 3D-Beacons model, from the response to the rendered `entry-chains`.
 *
 * `nightingale-mocks.ts` stubs this module for every other spec, so this one
 * unmocks it, as `structure-urls.spec.ts` does.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.unmock('../protvista-uniprot-structure');

const appended: HTMLElement[] = [];
afterEach(() => {
  appended.splice(0).forEach((el) => el.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type StructureEl = HTMLElement & {
  data?: Array<{ id: string; chain?: string }>;
  selectedId?: string;
  updateComplete: Promise<boolean>;
};

const protein = (identifier: string, ...chain_ids: string[]) => ({
  identifier,
  identifier_category: 'UNIPROT',
  chain_ids,
});
const ligand = (...chain_ids: string[]) => ({
  identifier: 'ZN',
  identifier_category: 'CCD',
  chain_ids,
});
const model = (model_identifier: string, entities: object[] | null) => ({
  summary: {
    model_identifier,
    provider: 'ModelArchive',
    model_url: `https://models.example.org/${model_identifier}.cif`,
    entities,
  },
});

/** Mount with `attributes`, 3D-Beacons answering with `structures`. */
async function mount(
  attributes: Record<string, string>,
  ...structures: object[]
) {
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('3dbeacons')
      ? { ok: true, status: 200, json: async () => ({ structures }) }
      : { ok: false, status: 404 }
  );
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await import('../protvista-uniprot-structure');
  const el = document.createElement(
    'protvista-uniprot-structure'
  ) as unknown as StructureEl;
  for (const [name, value] of Object.entries(attributes)) {
    el.setAttribute(name, value);
  }
  document.body.append(el);
  appended.push(el);
  await vi.waitFor(() => {
    if (!viewer(el)) throw new Error('not rendered yet');
  });
  return el;
}

const viewer = (el: HTMLElement) => el.querySelector('nightingale-structure');
const entryChains = (el: HTMLElement) =>
  viewer(el)?.getAttribute('entry-chains');

describe('entry-chains of a 3D-Beacons model', () => {
  it("leaves out partner proteins' chains", async () => {
    const el = await mount(
      { accession: 'P62805' },
      model('ma-dm-hisrep-144', [
        protein('P68431', 'A', 'B'),
        protein('P62805', 'C', 'D'),
        protein('Q9Y5B9', 'E'),
        ligand('F'),
      ])
    );
    expect(entryChains(el)).toBe('C, D');
    // The table still lists every protein chain in the model.
    expect(el.data?.[0].chain).toBe('A, B, C, D, E');
  });

  it("lists all of a homomer's chains, without ligands", async () => {
    const el = await mount(
      { accession: 'P00546' },
      model('m1', [protein('P00546', 'A', 'B'), ligand('C')])
    );
    expect(entryChains(el)).toBe('A, B');
  });

  it('takes the only protein of a model found by checksum', async () => {
    // The same sequence can be filed under another accession.
    const el = await mount(
      { checksum: '0123abcd' },
      model('m1', [protein('P62806', 'A', 'B'), ligand('C')])
    );
    expect(entryChains(el)).toBe('A, B');
  });

  it('is omitted when no protein in a complex is known to be the entry', async () => {
    const el = await mount(
      { checksum: '0123abcd' },
      model('m1', [protein('P62806', 'A'), protein('P68431', 'B')])
    );
    expect(entryChains(el)).toBeNull();
  });

  it('follows the selected model, and is removed when it names no chains', async () => {
    const el = await mount(
      { accession: 'P00546' },
      model('m1', [protein('P00546', 'A')]),
      model('m2', null)
    );
    const before = viewer(el);
    expect(entryChains(el)).toBe('A');

    el.selectedId = 'm2';
    await el.updateComplete;
    // The same viewer is reused, so a stale value would carry over.
    expect(viewer(el)).toBe(before);
    expect(viewer(el)?.getAttribute('model-url')).toBe(
      'https://models.example.org/m2.cif'
    );
    expect(entryChains(el)).toBeNull();
  });
});
