import { AlphaFoldPayload } from '@nightingale-elements/nightingale-structure';

type AlphafoldConfidencePayload = {
  residueNumber: Array<number>;
  confidenceScore: Array<number>;
  confidenceCategory: Array<string>;
};

const getConfidenceURLFromPayload = (af: AlphaFoldPayload[number]) =>
  af.cifUrl?.replace('-model', '-confidence').replace('.cif', '.json');

const loadConfidence = async (
  url: string
): Promise<AlphafoldConfidencePayload | undefined> => {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP error status: ${response.status} at ${url}`);
    }
    // Await here, so that a body that is not JSON is caught below
    return await response.json();
  } catch (e) {
    console.error('Could not load AlphaFold confidence', e);
    return undefined;
  }
};

type PartialProtein = {
  sequence: {
    sequence: string;
  };
};

const transformData = async (
  data: AlphaFoldPayload,
  protein: PartialProtein
) => {
  const alphaFoldSequenceMatch = data?.filter(
    ({ sequence }) => protein.sequence.sequence === sequence
  );
  if (alphaFoldSequenceMatch.length === 1) {
    const confidenceUrl = getConfidenceURLFromPayload(
      alphaFoldSequenceMatch[0]
    );
    if (!confidenceUrl) {
      return;
    }
    const confidenceData = await loadConfidence(confidenceUrl);
    return confidenceData?.confidenceCategory.join('');
  } else if (alphaFoldSequenceMatch.length > 1) {
    console.warn(
      `Found more than one matches (${alphaFoldSequenceMatch.length}) for AlphaFold confidence adapter against protein sequence: ${protein.sequence}`
    );
  }
};

export default transformData;
