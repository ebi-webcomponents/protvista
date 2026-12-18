/**
 * The AlphaMissense and AlphaFold scales agree wherever they are shown: the
 * theme `getTheme()` returns, the colours the tracks are handed, the colours
 * nightingale-structure paints the 3D model in, and the class names.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { colorScaleToAttrs } from '../../renderer/render-helpers.js';
import { createRegistry } from '../registry.js';
import { ALPHAMISSENSE_RAMP, alphaMissenseClass } from '../score-scales.js';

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
    // Read from the bundle: every spec stubs the package's `amColorScale`.
    const bundle = readFileSync(
      resolve(
        process.cwd(),
        'node_modules/@nightingale-elements/nightingale-structure/dist/index.js'
      ),
      'utf8'
    );
    const [, values, colors] = bundle.match(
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
