import type { AdapterFunction } from '../types.js';

type AlphaFoldDomainSegment = {
  af_start: number;
  af_end: number;
  segment_id?: number;
};

type AlphaFoldDomainAnnotation = {
  ted_domain_no: number;
  cath_label?: string;
  cath_assignment_level?: string;
  nres_domain?: number;
  plddt?: number;
  qscore?: number;
  segments?: AlphaFoldDomainSegment[];
};

/** The AlphaFold DB `api/domains/{accession}` response (TED domains). */
export type AlphaFoldDomainsPayload = {
  total?: number;
  annotations?: AlphaFoldDomainAnnotation[];
};

type Fragment = { start: number; end: number };

/** One predicted domain, as `nightingale-track-canvas` draws it. */
export interface AlphaFoldDomainFeature {
  type: 'AF_DOMAIN';
  accession: string;
  name: string;
  /** First and last residue over all segments. */
  start: number;
  end: number;
  /** One fragment per segment, so a discontinuous domain is drawn in pieces. */
  locations: Array<{ fragments: Fragment[] }>;
  segments: string;
  color: string;
  cathLabel?: string;
  cathAssignmentLevel?: string;
  residues?: number;
  plddt?: number;
  qscore?: number;
}

// Okabe–Ito: neighbouring domains stay apart under colour-vision deficiency.
const DOMAIN_COLORS = [
  '#0072b2',
  '#d55e00',
  '#009e73',
  '#cc79a7',
  '#e69f00',
  '#56b4e9',
];

const round = (value: number | undefined, digits: number) =>
  typeof value === 'number' ? Number(value.toFixed(digits)) : undefined;

const toFragments = (segments: AlphaFoldDomainSegment[] = []): Fragment[] =>
  segments
    .filter(
      ({ af_start, af_end }) =>
        Number.isFinite(af_start) && Number.isFinite(af_end)
    )
    .map(({ af_start, af_end }) => ({ start: af_start, end: af_end }))
    .sort((a, b) => a.start - b.start);

/**
 * `alphafold-domains-json` — one feature per AlphaFold DB (TED) predicted
 * domain. A discontinuous domain keeps all its segments as fragments of one
 * location, so they share a row and a colour. A protein without predicted
 * domains gets a 404 from the API, which reaches here as `null`.
 */
export const alphafoldDomainsAdapter: AdapterFunction = (raw) => {
  const annotations = (raw as AlphaFoldDomainsPayload | null)?.annotations;
  if (!Array.isArray(annotations)) return [];

  return annotations
    .map((domain) => ({ domain, fragments: toFragments(domain.segments) }))
    .filter(({ fragments }) => fragments.length > 0)
    .sort((a, b) => a.fragments[0].start - b.fragments[0].start)
    .map(({ domain, fragments }, index): AlphaFoldDomainFeature => {
      const cathLabel =
        domain.cath_label && domain.cath_label !== '-'
          ? domain.cath_label
          : undefined;
      return {
        type: 'AF_DOMAIN',
        accession: `TED${String(domain.ted_domain_no).padStart(2, '0')}`,
        name: cathLabel
          ? `Domain ${domain.ted_domain_no} (CATH ${cathLabel})`
          : `Domain ${domain.ted_domain_no}`,
        start: fragments[0].start,
        end: Math.max(...fragments.map(({ end }) => end)),
        locations: [{ fragments }],
        segments: fragments.map(({ start, end }) => `${start}-${end}`).join(', '),
        color: DOMAIN_COLORS[index % DOMAIN_COLORS.length],
        ...(cathLabel ? { cathLabel } : {}),
        ...(domain.cath_assignment_level
          ? { cathAssignmentLevel: domain.cath_assignment_level }
          : {}),
        ...(typeof domain.nres_domain === 'number'
          ? { residues: domain.nres_domain }
          : {}),
        ...(typeof domain.plddt === 'number'
          ? { plddt: round(domain.plddt, 1) }
          : {}),
        ...(typeof domain.qscore === 'number'
          ? { qscore: round(domain.qscore, 1) }
          : {}),
      };
    });
};
