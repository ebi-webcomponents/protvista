/**
 * Changing `accession` on a mounted `<protvista-uniprot-structure>` (as
 * `<protvista-uniprot>` does when UniProt moves to another entry) must ask
 * for the new entry's structures, not keep the previous entry's. A response
 * for the old entry that lands after the change is dropped, and checksum mode
 * makes exactly one request, with no warning.
 *
 * `nightingale-mocks.ts` stubs this module for every other spec, so this one
 * unmocks it, as `structure-urls.spec.ts` does.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.unmock('../protvista-uniprot-structure');
vi.mock('@nightingale-elements/nightingale-structure', () => ({
  default: class extends HTMLElement {},
  amColorScale: () => '#000000',
}));
vi.mock('../icons/download.svg', () => ({ default: '' }));
vi.mock('../icons/external-link.svg', () => ({ default: '' }));
vi.mock('../icons/spinner.svg', () => ({ default: '' }));

const URL_P05067 = {
  uniprot: 'https://rest.uniprot.org/uniprotkb/P05067',
  alphafold:
    'https://alphafold.ebi.ac.uk/api/prediction/P05067?include_complexes=true',
  beacons:
    'https://www.ebi.ac.uk/pdbe/pdbe-kb/3dbeacons/api/uniprot/summary/P05067.json?exclude_provider=pdbe',
};
const URL_P12345 = {
  uniprot: 'https://rest.uniprot.org/uniprotkb/P12345',
  alphafold:
    'https://alphafold.ebi.ac.uk/api/prediction/P12345?include_complexes=true',
  beacons:
    'https://www.ebi.ac.uk/pdbe/pdbe-kb/3dbeacons/api/uniprot/summary/P12345.json?exclude_provider=pdbe',
};

const notFound = () => ({ ok: false, status: 404 }) as Response;

const jsonResponse = (payload: unknown) =>
  ({ ok: true, status: 200, json: async () => payload }) as Response;

/** A 3D-Beacons payload with one SWISS-MODEL structure named `id`. */
const beaconsPayload = (id: string) =>
  jsonResponse({
    structures: [
      {
        summary: {
          provider: 'SWISS-MODEL',
          model_identifier: id,
          model_url: `https://example.org/${id}.cif`,
          uniprot_start: 1,
          uniprot_end: 10,
        },
      },
    ],
  });

const appended: HTMLElement[] = [];
afterEach(() => {
  appended.splice(0).forEach((el) => el.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type StructureEl = HTMLElement & {
  data?: Array<Record<string, unknown>>;
  updateComplete: Promise<boolean>;
};

/** Create the element with `attributes` and stub `fetch` with `respond`. */
async function create(
  attributes: Record<string, string>,
  respond: (url: string) => Promise<Response> | Response = notFound
) {
  const fetchFn = vi.fn<(url: string) => Promise<Response>>(async (url) =>
    respond(String(url))
  );
  vi.stubGlobal('fetch', fetchFn);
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
  return { el, fetchFn };
}

/** Wait until the element has loaded data and return its row ids. */
async function loadedIds(el: StructureEl) {
  await vi.waitFor(() => {
    if (el.data === undefined) throw new Error('not loaded yet');
  });
  return (el.data ?? []).map(({ id }) => id);
}

describe('<protvista-uniprot-structure> entry change', () => {
  it('requests the new accession’s structures when accession changes', async () => {
    const respond = (url: string) =>
      url === URL_P05067.beacons ? beaconsPayload('P05067-model') : notFound();
    const { el, fetchFn } = await create({ accession: 'P05067' }, respond);
    await loadedIds(el);
    // Only the requests made after the change are of interest.
    fetchFn.mockClear();
    el.setAttribute('accession', 'P12345');
    await el.updateComplete;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      URL_P12345.uniprot,
      URL_P12345.alphafold,
      URL_P12345.beacons,
    ]);
  });

  it('shows the new accession’s rows, not the previous entry’s', async () => {
    const respond = (url: string) =>
      url === URL_P12345.beacons
        ? beaconsPayload('P12345-model')
        : url === URL_P05067.beacons
          ? beaconsPayload('P05067-model')
          : notFound();
    const { el } = await create({ accession: 'P05067' }, respond);
    expect(await loadedIds(el)).toEqual(['P05067-model']);
    el.setAttribute('accession', 'P12345');
    await vi.waitFor(() => {
      expect(el.data?.map(({ id }) => id)).toEqual(['P12345-model']);
    });
  });

  it('drops a response for the old accession that arrives after the change', async () => {
    let releaseOld: (response: Response) => void = () => {};
    const oldBeacons = new Promise<Response>((resolve) => {
      releaseOld = resolve;
    });
    const respond = (url: string) => {
      if (url === URL_P05067.beacons) return oldBeacons;
      if (url === URL_P12345.beacons) return beaconsPayload('P12345-model');
      return notFound();
    };
    const { el } = await create({ accession: 'P05067' }, respond);
    // The first load is still waiting on the old entry's 3D-Beacons response.
    el.setAttribute('accession', 'P12345');
    await vi.waitFor(() => {
      expect(el.data?.map(({ id }) => id)).toEqual(['P12345-model']);
    });
    releaseOld(beaconsPayload('P05067-model'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(el.data?.map(({ id }) => id)).toEqual(['P12345-model']);
  });

  it('makes exactly one 3D-Beacons request by checksum, with no fetch warning', async () => {
    const { el, fetchFn } = await create({ checksum: '0123abcd' }, () =>
      jsonResponse({ structures: [] })
    );
    await loadedIds(el);
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      'https://www.ebi.ac.uk/pdbe/pdbe-kb/3dbeacons/api/v2/sequence/summary?id=0123abcd&type=md5',
    ]);
    expect(console.warn).not.toHaveBeenCalled();
  });
});
