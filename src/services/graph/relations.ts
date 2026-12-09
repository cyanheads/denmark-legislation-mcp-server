/**
 * @fileoverview Merge website relationship groups with explicit ELI predicates.
 * @module services/graph/relations
 */
import { z } from '@cyanheads/mcp-ts-core';
import { cachedXmlId } from '../document/load-document-text.js';
import type { DocumentSummary } from '../eli/document-summary.js';
import { type EliMetadata, type Relation, relationSchema } from '../eli/metadata.js';
import { resolve } from '../eli/resolve.js';
import { documentTypeByCode, documentTypeById } from '../reference/document-types.js';
import type { RequestContext } from '../retsinformation-http/source.js';
import { internalId } from '../website/document.js';
import {
  available,
  enrichGraphRows,
  type GraphCoverage,
  graphPage,
  publicResolution,
} from './graph-page.js';
import { graphRelationSchema, type RelationRow, websiteReferences } from './website-references.js';

/** Relationship filters after defaults are applied. */
export const relationFiltersSchema = z.object({
  relation: graphRelationSchema
    .optional()
    .describe(
      'Return only this relationship kind. Omit to read all groups in relationship enum order.',
    ),
  status: z
    .enum(['current', 'all'])
    .default('current')
    .describe(
      'Current or all records for subordinate rules and unclassified basis links. Other groups retain historical records.',
    ),
});
type Filters = z.infer<typeof relationFiltersSchema>;
const typedRelations = ['subordinate', 'decision', 'ombudsman'] as const;
const typedRelationSet = new Set<RelationRow['relation']>(typedRelations);
const subordinateCodes = new Set([
  'BEKH',
  'BEKC',
  'BEKI',
  'ANDH',
  'ANDC',
  'ANDI',
  'ANGI',
  'CIR1H',
  'CIRH',
  'CIR1C',
  'CIRC',
  'VEJ',
  'CIS',
]);
const typedGuidance =
  'Use relation basis_for in dklaw_get_relations for the available source links.';

function verifiedGroup(document: DocumentSummary): Relation | undefined {
  const type =
    document.type?.id !== undefined
      ? documentTypeById(document.type.id)
      : document.type?.code
        ? documentTypeByCode(document.type.code)
        : undefined;
  const classification = document.classification ?? type?.classification;
  if (classification === 'decisions') return 'decision';
  if (classification === 'ombudsman') return 'ombudsman';
  const code = (type?.code ?? document.type?.code)?.toUpperCase();
  if (code && subordinateCodes.has(code)) return 'subordinate';
  return undefined;
}

/** Website reference groups as the relationship membership step reads them. */
type RelationGroups = NonNullable<Awaited<ReturnType<typeof websiteReferences>>>;

/** Read the expanded website groups through the source cache that both relation views share. */
export function relationGroups(metadata: EliMetadata, websiteId: number, request: RequestContext) {
  return websiteReferences(websiteId, true, request, metadata.document.type?.code);
}

/**
 * Establish every relationship's rows before status filtering and paging: website group rows,
 * then ELI targets the website did not list. A typed group claims the `basis_for` targets it lists,
 * and without usable groups a target's verified type classifies it. `eli` marks a group that ELI
 * rows supplemented; `unclassifiedBasis` marks basis links no typed group could claim.
 */
export function relationMembership(
  document: DocumentSummary,
  metadata: EliMetadata,
  website: RelationGroups | null,
) {
  const sourceRows = website?.rows ?? [];
  const sourceGroups = Object.groupBy(sourceRows, (row) => row.relation);
  const byTarget = new Map<string, DocumentSummary>([[document.eli_path, document]]);
  const typed = new Set<string>();
  for (const row of sourceRows) {
    const {
      relation,
      celex: _celex,
      paragraph: _paragraph,
      provisions: _provisions,
      source: _source,
      ...summary
    } = row;
    if (!byTarget.has(row.eli_path)) byTarget.set(row.eli_path, summary);
    if (typedRelationSet.has(relation)) typed.add(row.eli_path);
  }
  for (const relation of typedRelations)
    for (const target of metadata.relations[relation] ?? []) typed.add(target.eli_path);

  const fallbackGroups = !website || website.unknownGroups.length > 0;
  const basis = metadata.relations.basis_for ?? [];
  const categorized = new Map<RelationRow['relation'], RelationRow[]>();
  if (fallbackGroups) {
    for (const target of basis.toSorted((a, b) => a.eli_path.localeCompare(b.eli_path))) {
      if (typed.has(target.eli_path)) continue;
      const record = byTarget.get(target.eli_path);
      const relation = record && verifiedGroup(record);
      if (!relation) continue;
      const rows = categorized.get(relation) ?? [];
      rows.push({
        ...target,
        ...record,
        relation,
        source: { kind: 'eli_json_ld', predicate: 'basis_for' },
      });
      categorized.set(relation, rows);
      typed.add(target.eli_path);
    }
  }
  const groups = new Map<RelationRow['relation'], { rows: RelationRow[]; eli: boolean }>();
  for (const relation of graphRelationSchema.options) {
    const rows = sourceGroups[relation] ?? [];
    const represented = new Set(rows.map((row) => row.eli_path));
    const predicate = relationSchema.safeParse(relation).data;
    const targets = predicate ? (metadata.relations[predicate] ?? []) : [];
    let eli = false;
    for (const target of targets.toSorted((a, b) => a.eli_path.localeCompare(b.eli_path))) {
      if (
        represented.has(target.eli_path) ||
        (relation === 'basis_for' && typed.has(target.eli_path))
      )
        continue;
      const known = byTarget.get(target.eli_path);
      rows.push({
        ...target,
        ...known,
        relation,
        source: { kind: 'eli_json_ld', predicate },
      });
      eli = true;
    }
    const classified = categorized.get(relation) ?? [];
    rows.push(...classified);
    groups.set(relation, { rows, eli: eli || classified.length > 0 });
  }
  return {
    groups,
    unclassifiedBasis: fallbackGroups && basis.some((target) => !typed.has(target.eli_path)),
  };
}

/**
 * Count each document's distinct ELI targets under the relation its membership lists them in:
 * a predicate's own targets, plus the `basis_for` targets a typed group claims.
 */
export function eliTargetCounts(
  metadata: EliMetadata,
  membership: ReturnType<typeof relationMembership>,
): Map<Relation, number> {
  const basis = new Set((metadata.relations.basis_for ?? []).map(({ eli_path }) => eli_path));
  return new Map(
    relationSchema.options.map((relation) => {
      const own = new Set((metadata.relations[relation] ?? []).map(({ eli_path }) => eli_path));
      const claimsBasis = typedRelationSet.has(relation);
      const counted = new Set(
        (membership.groups.get(relation)?.rows ?? [])
          .map(({ eli_path }) => eli_path)
          .filter((path) => own.has(path) || (claimsBasis && basis.has(path))),
      );
      return [relation, counted.size];
    }),
  );
}

/** Read an as-supplied document's relationships with stable membership before page enrichment. */
export async function getDocumentRelations(
  input: Filters & { document: string; offset: number; limit: number },
  request: RequestContext,
) {
  const resolved = await resolve(input.document, 'as_given', request);
  if (!resolved.found) return resolved;
  const applied_filters: Filters = {
    status: input.status,
    ...(input.relation && { relation: input.relation }),
  };
  const { metadata } = resolved;
  const website = await available(async () => {
    const id = await internalId(metadata, request, cachedXmlId(resolved.document.eli_path));
    return relationGroups(metadata, id, request);
  }, request);
  const coverage: GraphCoverage = {
    source: website ? 'website_references' : 'eli_json_ld',
    completeness: website ? 'exact' : 'partial',
    notes: website
      ? []
      : [
          'Website reference groups were unavailable. Relationships are from the ELI metadata graph.',
        ],
  };
  if (website?.unknownGroups.length) {
    coverage.completeness = 'partial';
    for (const header of website.unknownGroups)
      coverage.notes.push(`Unrecognized Retsinformation reference group: ${header}`);
  }

  const membership = relationMembership(resolved.document, metadata, website);
  const all: RelationRow[] = [];
  let unknownStatus = false;
  let unknownType = false;
  const relations = input.relation ? [input.relation] : graphRelationSchema.options;
  for (const relation of relations) {
    const { rows, eli } = membership.groups.get(relation) ?? { rows: [], eli: false };
    if (eli && website) coverage.source = 'website_references_and_eli';
    const fingerprints = new Set<string>();
    for (const row of rows) {
      const euMembership =
        relation === 'shares_eu_reference' || relation === 'shares_eu_implementation';
      if (euMembership && row.eli_path === resolved.document.eli_path) continue;
      if (input.status === 'current' && (relation === 'subordinate' || relation === 'basis_for')) {
        if (row.current_text !== true) {
          if (row.current_text === undefined) unknownStatus = true;
          continue;
        }
      }
      const key = JSON.stringify(
        euMembership ? [row.eli_path, row.celex] : [row.eli_path, row.paragraph, row.provisions],
      );
      if (fingerprints.has(key)) continue;
      fingerprints.add(key);
      all.push(row);
    }
    if (typedRelationSet.has(relation) && membership.unclassifiedBasis) unknownType = true;
  }
  if (unknownStatus) {
    coverage.completeness = 'partial';
    coverage.notes.push(
      'Some links lack a current-text indicator. Use status all to include them.',
    );
  }
  if (unknownType) {
    coverage.completeness = 'partial';
    coverage.notes.push(typedGuidance);
  }
  const { rows, page, notices } = graphPage(all, input.offset, input.limit);
  const relationsPage = await enrichGraphRows(rows, request, coverage.notes);
  if (all.length === 0) notices.push('Try status all or omit relation in dklaw_get_relations.');
  return {
    ...publicResolution(resolved),
    relations: relationsPage,
    applied_filters,
    coverage,
    ...page,
    notices: [...resolved.notices, ...notices],
  };
}
