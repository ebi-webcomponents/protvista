/**
 * The numeric scores behind a coloured sequence's letters.
 *
 * `nightingale-colored-sequence` draws a string with one letter per residue,
 * so the AlphaFold and AlphaMissense adapters return one, and the score each
 * letter stands for is lost. A letter cannot name the score's class either:
 * the AlphaMissense letter `l` covers both sides of 0.564. A tooltip needs
 * the number, but the adapters' result has to stay a string, because a host
 * can wrap or replace them. So they note the scores here, under the payload
 * they were given and the string they returned, and the loader looks them up.
 * A host's own adapter notes nothing, and its track gets no score tooltip.
 *
 * The payload is a weak key: the notes go when it does.
 */

export interface ResidueScores {
  /** The built-in kind the scores belong to, whatever the track's own is. */
  kind: 'alphafold-confidence' | 'alphamissense-pathogenicity';
  /** Residue 1's score first; `undefined` for a residue with none. */
  values: ReadonlyArray<number | undefined>;
}

const notes = new WeakMap<object, Map<string, ResidueScores>>();

export function noteResidueScores(
  payload: object,
  letters: string,
  scores: ResidueScores
): void {
  const byLetters = notes.get(payload) ?? new Map<string, ResidueScores>();
  byLetters.set(letters, scores);
  notes.set(payload, byLetters);
}

/** The scores noted for an adapter's `payload` and `result`, if any. */
export function residueScoresOf(
  payload: unknown,
  result: unknown
): ResidueScores | undefined {
  return typeof payload === 'object' && payload && typeof result === 'string'
    ? notes.get(payload)?.get(result)
    : undefined;
}
