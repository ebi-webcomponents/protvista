import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import alphaFoldConfidenceAdapter from '../alphafold-confidence-adapter';

type Predictions = Parameters<typeof alphaFoldConfidenceAdapter>[0];

const protein = { sequence: { sequence: 'MLP' } };
const predictions = [
  {
    sequence: 'MLP',
    cifUrl: 'https://alphafold.ebi.ac.uk/files/AF-P05067-F1-model_v6.cif',
  },
] as Predictions;

const errorPage = '<html><body>Error</body></html>';

describe('AlphaFold confidence adapter', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });

  it('should join the confidence categories', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ confidenceCategory: ['D', 'L', 'H'] })
    );
    expect(await alphaFoldConfidenceAdapter(predictions, protein)).toBe('DLH');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://alphafold.ebi.ac.uk/files/AF-P05067-F1-confidence_v6.json'
    );
  });

  it.each([
    ['an error page', () => new Response(errorPage, { status: 403 })],
    ['a JSON error', () => Response.json({ error: 'x' }, { status: 500 })],
    ['a page that is not JSON', () => new Response(errorPage)],
  ])('should give no data, not reject, on %s', async (_, getResponse) => {
    fetchMock.mockResolvedValue(getResponse());
    await expect(
      alphaFoldConfidenceAdapter(predictions, protein)
    ).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledOnce();
  });
});
