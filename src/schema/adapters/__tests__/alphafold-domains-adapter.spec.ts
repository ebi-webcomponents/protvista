import { describe, it, expect } from 'vitest';

import { alphafoldDomainsAdapter } from '../alphafold-domains-adapter.js';

// AlphaFold DB `api/domains/P0A6F5` (GroEL): domains 1 and 2 are discontinuous.
const GROEL = {
  total: 3,
  annotations: [
    {
      ted_domain_no: 1,
      cath_label: '1.10.560.10',
      cath_assignment_level: 'C.A.T.H. Homologous Superfamily',
      nres_domain: 244,
      plddt: 94.2671,
      qscore: 88.23,
      segments: [
        { af_start: 3, af_end: 135, segment_id: 1 },
        { af_start: 411, af_end: 521, segment_id: 2 },
      ],
    },
    {
      ted_domain_no: 2,
      cath_label: '3.30.260.10',
      cath_assignment_level: 'C.A.T.H. Homologous Superfamily',
      nres_domain: 77,
      plddt: 91.0812,
      qscore: 80.1,
      segments: [
        { af_start: 382, af_end: 409, segment_id: 2 },
        { af_start: 137, af_end: 185, segment_id: 1 },
      ],
    },
    {
      ted_domain_no: 3,
      cath_label: '3.50.7.10',
      cath_assignment_level: 'C.A.T.H. Homologous Superfamily',
      nres_domain: 184,
      plddt: 89.5,
      qscore: 92,
      segments: [{ af_start: 190, af_end: 373, segment_id: 1 }],
    },
  ],
};

describe('alphafoldDomainsAdapter', () => {
  it('draws each domain as one feature, its segments as fragments', () => {
    const [first, second, third] = alphafoldDomainsAdapter(GROEL) as Array<
      Record<string, unknown>
    >;

    expect(first).toMatchObject({
      type: 'AF_DOMAIN',
      accession: 'TED01',
      name: 'Domain 1 (CATH 1.10.560.10)',
      start: 3,
      end: 521,
      locations: [
        {
          fragments: [
            { start: 3, end: 135 },
            { start: 411, end: 521 },
          ],
        },
      ],
      segments: '3-135, 411-521',
      cathLabel: '1.10.560.10',
      cathAssignmentLevel: 'C.A.T.H. Homologous Superfamily',
      residues: 244,
      plddt: 94.3,
      qscore: 88.2,
    });
    expect(second).toMatchObject({
      start: 137,
      end: 409,
      locations: [
        {
          fragments: [
            { start: 137, end: 185 },
            { start: 382, end: 409 },
          ],
        },
      ],
    });
    expect(third).toMatchObject({
      start: 190,
      end: 373,
      locations: [{ fragments: [{ start: 190, end: 373 }] }],
    });
  });

  it('gives neighbouring domains different colours', () => {
    const colours = (
      alphafoldDomainsAdapter(GROEL) as Array<{ color: string }>
    ).map(({ color }) => color);
    expect(new Set(colours).size).toBe(3);
  });

  it('orders domains by their first residue', () => {
    const shuffled = {
      annotations: [...GROEL.annotations].reverse(),
    };
    expect(
      (alphafoldDomainsAdapter(shuffled) as Array<{ start: number }>).map(
        ({ start }) => start
      )
    ).toEqual([3, 137, 190]);
  });

  it('leaves out the CATH label when the domain has none', () => {
    const [domain] = alphafoldDomainsAdapter({
      annotations: [
        {
          ted_domain_no: 4,
          cath_label: '-',
          segments: [{ af_start: 10, af_end: 60 }],
        },
      ],
    }) as Array<Record<string, unknown>>;
    expect(domain.name).toBe('Domain 4');
    expect(domain).not.toHaveProperty('cathLabel');
  });

  it('drops a domain without segments', () => {
    expect(
      alphafoldDomainsAdapter({
        annotations: [{ ted_domain_no: 1, segments: [] }],
      })
    ).toEqual([]);
  });

  it.each([
    ['no response (the API 404s for a protein without domains)', null],
    ['an empty object', {}],
    ['no annotations', { total: 0, annotations: [] }],
  ])('returns no features for %s', (_label, raw) => {
    expect(alphafoldDomainsAdapter(raw)).toEqual([]);
  });
});
