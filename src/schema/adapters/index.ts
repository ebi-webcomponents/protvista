/**
 * Built-in adapter table.
 *
 * The single aggregation point for adapters the library ships with.
 * `registerBuiltinAdapters()` in `../registry` walks this table and
 * registers every entry into each new registry, so consumers get them
 * without calling `registerAdapter()` themselves — and, crucially, the
 * loader resolves the runtime adapter function through the same registry
 * (`registry.getAdapter(name)`), so this table is the single source of
 * truth for both config validation and data loading.
 *
 * Every entry is a UniProt/EBI *domain* adapter (`uniprot-features-json`,
 * `interpro-entries-json`, `alphafold-prediction-json`, …): it transforms a
 * specific EBI API response into what a track renders, under the adapter
 * name `BUILTIN_SEMANTIC_KINDS` references. Author-supplied files (CSV, TSV,
 * JSON, BED) are not named adapters any more; see the comment on the table.
 *
 * To add a built-in adapter: write the adapter module in this directory
 * (a named `export const … : AdapterFunction`), add its name to
 * `KnownAdapterName` in `../types`, and add one line to the table below.
 */

import type { AdapterFunction, KnownAdapterName } from '../types.js';
import { featureAdapter } from './feature-adapter.js';
import { interproAdapter } from './interpro-adapter.js';
import { proteomicsAdapter } from './proteomics-adapter.js';
import { proteomicsPtmAdapter } from './ptm-exchange-adapter.js';
import { structureAdapter } from './structure-adapter.js';
import { variationAdapter } from './variation-adapter.js';
import { variationGraphAdapter } from './variation-graph-adapter.js';
import { rnaEditingAdapter } from './rna-editing-adapter.js';
import { rnaEditingGraphAdapter } from './rna-editing-graph-adapter.js';
import { alphafoldConfidenceAdapter } from './alphafold-confidence-adapter.js';
import { alphamissensePathogenicityAdapter } from './alphamissense-pathogenicity-adapter.js';
import { alphamissenseHeatmapAdapter } from './alphamissense-heatmap-adapter.js';
import { alphafoldDomainsAdapter } from './alphafold-domains-adapter.js';
import { uniprotIsoformsAdapter } from './uniprot-isoforms-adapter.js';

export const BUILTIN_ADAPTERS: ReadonlyArray<
  readonly [KnownAdapterName, AdapterFunction]
> = [
  // Bring-your-own-data sources are no longer named adapters: a track's
  // `kind` declares the records and the source declares the format, and
  // `runPipeline` composes the pair. What remains here is the set of
  // provider transforms — the things an author reaches only by naming one.
  // UniProt/EBI domain adapters (referenced by the built-in semantic kinds).
  ['uniprot-features-json', featureAdapter],
  ['interpro-entries-json', interproAdapter],
  ['uniprot-proteomics-json', proteomicsAdapter],
  ['uniprot-proteomics-ptm-json', proteomicsPtmAdapter],
  ['uniprot-proteins-pdb-json', structureAdapter],
  ['uniprot-variation-json', variationAdapter],
  ['uniprot-variation-counts-json', variationGraphAdapter],
  ['uniprot-rna-editing-json', rnaEditingAdapter],
  ['uniprot-rna-editing-counts-json', rnaEditingGraphAdapter],
  ['alphafold-prediction-json', alphafoldConfidenceAdapter],
  ['alphamissense-average-csv', alphamissensePathogenicityAdapter],
  ['alphamissense-full-csv', alphamissenseHeatmapAdapter],
  ['alphafold-domains-json', alphafoldDomainsAdapter],
  ['uniprot-isoforms-json', uniprotIsoformsAdapter],
];
