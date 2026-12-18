/**
 * The AlphaFold and AlphaMissense score scales: the colours they are drawn in
 * and the classes they are read by. The registry's themes, the tracks' colour
 * strings (`src/renderer/render-helpers.ts`) and the structure panel's legend
 * are all built from these tables, so they cannot disagree.
 *
 * `scripts/accessibility/palette_audit.py` reads the tables as text: keep one
 * literal entry per line.
 *
 * Pure module — no imports but types.
 */
import type { ColorStop } from './types.js';

export const ALPHAFOLD_RAMP: readonly ColorStop[] = [
  { value: 0, color: '#ff7d45', label: 'Very low' },
  { value: 50, color: '#ffdb13', label: 'Low' },
  { value: 70, color: '#65cbf3', label: 'Confident' },
  { value: 90, color: '#0053d6', label: 'Very high' },
];

/**
 * The colours the tracks, the heatmap and the 3D model draw (the model through
 * nightingale-structure's own `amColorScale`, which a test compares with this).
 *
 * The stops are points on a continuous ramp, not the limits of the classes:
 * each `label` is the class its value falls in, so several stops share one.
 * For the limits see `ALPHAMISSENSE_CLASSES`.
 */
export const ALPHAMISSENSE_RAMP: readonly ColorStop[] = [
  { value: 0, color: '#2166ac', label: 'Likely benign' },
  { value: 0.1132, color: '#4290bf', label: 'Likely benign' },
  { value: 0.2264, color: '#8cbcd4', label: 'Likely benign' },
  { value: 0.3395, color: '#c3d6e0', label: 'Likely benign' },
  { value: 0.4527, color: '#e2e2e2', label: 'Uncertain' },
  { value: 0.5895, color: '#edcdba', label: 'Likely pathogenic' },
  { value: 0.7264, color: '#e99e7c', label: 'Likely pathogenic' },
  { value: 0.8632, color: '#d15e4b', label: 'Likely pathogenic' },
  { value: 1, color: '#b2182b', label: 'Likely pathogenic' },
];

/**
 * The AlphaMissense classes, lowest first. Both limits of "Uncertain" belong
 * to it: exactly 0.34 and exactly 0.564 are uncertain, as the structure
 * panel's legend states. (AlphaMissense itself calls this class "ambiguous".)
 */
export const ALPHAMISSENSE_CLASSES = [
  { name: 'Likely benign', min: 0, max: 0.34 },
  { name: 'Uncertain', min: 0.34, max: 0.564 },
  { name: 'Likely pathogenic', min: 0.564, max: 1 },
] as const;

export type AlphaMissenseClass = (typeof ALPHAMISSENSE_CLASSES)[number]['name'];

/** The class of a pathogenicity score, or `undefined` outside 0–1. */
export function alphaMissenseClass(
  score: number
): AlphaMissenseClass | undefined {
  const [benign, uncertain, pathogenic] = ALPHAMISSENSE_CLASSES;
  if (!(score >= benign.min && score <= pathogenic.max)) return undefined;
  if (score < uncertain.min) return benign.name;
  return score <= uncertain.max ? uncertain.name : pathogenic.name;
}

/**
 * The AlphaFold confidence band of a pLDDT, or `undefined` outside 0–100. A
 * band starts at its stop, so exactly 90 is "Very high", as in AlphaFold's
 * own categories, which the track draws.
 *
 * The 3D model does not follow this at the limits: nightingale-structure
 * compares with `<=`, so it paints exactly 50, 70 and 90 in the colour of the
 * band below. A test records its rule.
 */
export function alphaFoldBand(plddt: number): string | undefined {
  if (!(plddt >= 0 && plddt <= 100)) return undefined;
  let band: string | undefined;
  for (const { value, label } of ALPHAFOLD_RAMP) {
    if (plddt >= value) band = label;
  }
  return band;
}

/** The class name of a track kind's score, if its scores have classes. */
export function scoreClass(kind: string, score: number): string | undefined {
  if (kind === 'alphafold-confidence') return alphaFoldBand(score);
  // Prefix-matched on the provider, as its label is (`tooltips/resolve.ts`).
  if (kind.startsWith('alphamissense-')) return alphaMissenseClass(score);
  return undefined;
}

/**
 * `text` (a rounded `score`) with the score's class: `0.988 (Likely
 * pathogenic)`. Where rounding would move the number into another class
 * (0.3399 shown as 0.34), it is written with as many digits as it takes to
 * agree with the name beside it.
 */
export function withScoreClass(
  kind: string,
  score: number,
  text: string
): string {
  const name = scoreClass(kind, score);
  if (!name) return text;
  let shown = text;
  for (let digits = 4; scoreClass(kind, Number(shown)) !== name; digits += 1) {
    shown = digits > 16 ? String(score) : score.toPrecision(digits);
  }
  return `${shown} (${name})`;
}
