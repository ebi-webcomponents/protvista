/**
 * The AlphaMissense and AlphaFold scales agree wherever they are shown: the
 * theme `getTheme()` returns, the colours the tracks are handed, the colours
 * nightingale-structure paints the 3D model in, and the class names the
 * tooltips give (#421, #422). The one exception, the model's pLDDT colours at
 * the band limits, is recorded below. `structure-legend.browser.spec.ts`
 * checks the legend against the same limits.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { colorScaleToAttrs } from '../../renderer/render-helpers.js';
import { createRegistry } from '../registry.js';
import {
  ALPHAFOLD_RAMP,
  ALPHAMISSENSE_RAMP,
  alphaFoldBand,
  alphaMissenseClass,
  withScoreClass,
} from '../score-scales.js';

/** As text: every spec stubs the package, and it exports no pLDDT colours. */
const nightingaleStructureBundle = () =>
  readFileSync(
    resolve(
      process.cwd(),
      'node_modules/@nightingale-elements/nightingale-structure/dist/index.js'
    ),
    'utf8'
  );

describe('the alphamissense-ramp', () => {
  it('is the same in getTheme() as in what the tracks draw', () => {
    const drawn = colorScaleToAttrs({ theme: 'alphamissense-ramp' })
      .colorRange!.split(',')
      .map((stop) => {
        const [color, value] = stop.split(':');
        return { color, value: Number(value) };
      });
    // The transparent stop is for a residue with no score, not for a score.
    expect(drawn.shift()).toEqual({ color: 'transparent', value: -1 });

    const theme = createRegistry().getTheme('alphamissense-ramp')!;
    expect(theme.map(({ color, value }) => ({ color, value }))).toEqual(drawn);
  });

  it('is what nightingale-structure colours the 3D model with', () => {
    const [, values, colors] = nightingaleStructureBundle().match(
      /\((\[0,[\d.,]+,1\]),(\["#2166ac"[^\]]*\])\)/
    )!;
    const numbers = values
      .slice(1, -1)
      .split(',')
      .map((value) => Number(value));
    expect(ALPHAMISSENSE_RAMP.map((stop) => stop.value)).toEqual(numbers);
    expect(ALPHAMISSENSE_RAMP.map((stop) => stop.color)).toEqual(
      JSON.parse(colors)
    );
  });

  it('labels each stop with the class its value falls in', () => {
    for (const { value, label } of ALPHAMISSENSE_RAMP) {
      expect(label, `stop ${value}`).toBe(alphaMissenseClass(value));
    }
  });

  it('has a letter in the scale for every stop', () => {
    const scale = colorScaleToAttrs({ theme: 'alphamissense-ramp' }).scale!;
    const values = scale.split(',').map((pair) => Number(pair.split(':')[1]));
    expect(values).toEqual([-1, ...ALPHAMISSENSE_RAMP.map((s) => s.value)]);
  });
});

describe('alphaMissenseClass', () => {
  it.each([
    [0, 'Likely benign'],
    [0.3399, 'Likely benign'],
    [0.34, 'Uncertain'],
    [0.5, 'Uncertain'],
    [0.564, 'Uncertain'],
    [0.5641, 'Likely pathogenic'],
    [1, 'Likely pathogenic'],
    [-0.1, undefined],
    [1.1, undefined],
    [NaN, undefined],
  ])('puts %s in %s', (score, name) => {
    expect(alphaMissenseClass(score)).toBe(name);
  });
});

describe('alphaFoldBand', () => {
  it.each([
    [0, 'Very low'],
    [49.99, 'Very low'],
    [50, 'Low'],
    [69.99, 'Low'],
    [70, 'Confident'],
    [89.99, 'Confident'],
    [90, 'Very high'],
    [100, 'Very high'],
    [-1, undefined],
    [101, undefined],
    [NaN, undefined],
  ])('puts %s in %s', (score, name) => {
    expect(alphaFoldBand(score)).toBe(name);
  });

  it('agrees with the alphafold-ramp theme and the colour each band is drawn in', () => {
    const theme = createRegistry().getTheme('alphafold-ramp')!;
    expect(theme).toEqual(ALPHAFOLD_RAMP);
    for (const { value, label } of theme) {
      expect(alphaFoldBand(value)).toBe(label);
    }
    const { scale } = colorScaleToAttrs({ theme: 'alphafold-ramp' });
    expect(scale!.split(',').map((pair) => pair.split(':')[1])).toEqual(
      theme.map((stop) => String(stop.value)).reverse()
    );
  });

  it("agrees with AlphaFold's own category for every residue of P05067", () => {
    const { confidenceScore, confidenceCategory } = JSON.parse(
      readFileSync(
        resolve(
          process.cwd(),
          'scripts/screenshots/fixtures/net/alphafold.ebi.ac.uk/files/AF-P05067-F1-confidence_v6.json'
        ),
        'utf8'
      )
    ) as { confidenceScore: number[]; confidenceCategory: string[] };
    const names: Record<string, string> = {
      D: 'Very low',
      L: 'Low',
      M: 'Confident',
      H: 'Very high',
    };
    expect(confidenceScore).toHaveLength(770);
    // Some score exactly 90, the limit this has to get right.
    expect(confidenceScore).toContain(90);
    expect(confidenceScore.map(alphaFoldBand)).toEqual(
      confidenceCategory.map((letter) => names[letter])
    );
  });
});

describe("the 3D model's pLDDT colours", () => {
  // nightingale-structure's own rule, read from the bundle as above. If this
  // fails because the limits moved, the notes in `score-scales.ts` and
  // `data-tooltip.md` may be out of date.
  const rule = nightingaleStructureBundle().match(
    /(\w+)<=(\d+)\?(\d+):\1<=(\d+)\?(\d+):\1<=(\d+)\?(\d+):(\d+)\)/
  )!;
  const [low, veryLowColor, confident, lowColor, veryHigh, ...rest] = rule
    .slice(2)
    .map(Number);
  const [confidentColor, veryHighColor] = rest;
  const modelColor = (plddt: number) => {
    let color = veryHighColor;
    if (plddt <= low) color = veryLowColor;
    else if (plddt <= confident) color = lowColor;
    else if (plddt <= veryHigh) color = confidentColor;
    return `#${color.toString(16).padStart(6, '0')}`;
  };
  const bandColor = (plddt: number) =>
    ALPHAFOLD_RAMP.find(({ label }) => label === alphaFoldBand(plddt))!.color;

  it('are those of the bands on either side of each limit', () => {
    for (const plddt of [0, 49.99, 50.01, 69.99, 70.01, 89.99, 90.01, 100]) {
      expect(modelColor(plddt), `pLDDT ${plddt}`).toBe(bandColor(plddt));
    }
  });

  it('are those of the band below at exactly 50, 70 and 90', () => {
    expect([50, 70, 90].map(modelColor)).toEqual(
      ALPHAFOLD_RAMP.slice(0, 3).map((stop) => stop.color)
    );
    expect([50, 70, 90].map(bandColor)).toEqual(
      ALPHAFOLD_RAMP.slice(1).map((stop) => stop.color)
    );
  });
});

describe('withScoreClass', () => {
  it('names the class beside the number', () => {
    expect(withScoreClass('alphamissense-heatmap', 0.64, '0.640')).toBe(
      '0.640 (Likely pathogenic)'
    );
  });

  it.each([
    ['alphamissense-pathogenicity', 0.3399, '0.34', '0.3399 (Likely benign)'],
    ['alphamissense-pathogenicity', 0.339996, '0.34', '0.339996 (Likely benign)'],
    ['alphamissense-pathogenicity', 0.5643, '0.564', '0.5643 (Likely pathogenic)'],
    ['alphafold-confidence', 89.96, '90', '89.96 (Confident)'],
    ['alphafold-confidence', 89.99999999999999, '90', '89.99999999999999 (Confident)'],
  ])(
    'does not round a %s score of %s into another class',
    (kind, score, rounded, expected) => {
      expect(withScoreClass(kind, score, rounded)).toBe(expected);
    }
  );

  it('leaves the text alone for another kind or a score off the scale', () => {
    expect(withScoreClass('features', 0.9, '0.9')).toBe('0.9');
    expect(withScoreClass('alphamissense-pathogenicity', 7, '7')).toBe('7');
    expect(withScoreClass('alphafold-confidence', NaN, 'NaN')).toBe('NaN');
  });
});
