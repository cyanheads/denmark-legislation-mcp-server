/**
 * @fileoverview Read the website's typed relationship groups and source annotations.
 * @module services/graph/website-references
 */
import { z } from '@cyanheads/mcp-ts-core';
import { parseDanishDate } from '../eli/calendar.js';
import { documentSummarySchema } from '../eli/document-summary.js';
import { parseEli } from '../eli/identifier.js';
import { relationSchema } from '../eli/metadata.js';
import { classificationById, documentTypeById } from '../reference/document-types.js';
import { type RequestContext, readValidatedJson } from '../retsinformation-http/source.js';
import { invalidWebsite } from './graph-page.js';

const reference = z.object({
  id: z.int().positive(),
  eliPath: z.string(),
  shortName: z.string(),
  title: z.string().nullish(),
  isHistorical: z.boolean(),
  ressort: z.string().nullish(),
  offentliggoerelsesDato: z.string().nullish(),
  popularTitle: z.string().nullish(),
  paragraph: z.union([z.int(), z.string()]).nullish(),
  documentTypeId: z.int().positive().nullish(),
  retsinfoKlassifikationId: z.int().nullish(),
});
const group = z.object({ header: z.string(), references: z.array(reference) });
const corePayload = z.object({
  documentId: z.int().positive(),
  referenceGroups: z.array(group),
  euReferenceGroups: z.array(z.unknown()),
});
const linkDescriptor = z.object({ type: z.int(), header: z.string(), data: z.string() });
const descriptorPayload = corePayload
  .extend({ documentLinkGroups: z.array(linkDescriptor) })
  .transform(({ documentId, referenceGroups }) => ({
    documentId,
    referenceGroups,
    documentLinkGroups: [],
  }));
const expandedPayload = corePayload.extend({
  documentLinkGroups: z.array(group.extend({ type: z.int() })),
});

/** Public graph relations, in page order. Additional values are website-only groups. */
export const graphRelationSchema = z.enum([
  ...relationSchema.options,
  'shares_eu_implementation',
  'publication_exemption_reference',
  'shares_eu_reference',
]);
type GraphRelation = z.infer<typeof graphRelationSchema>;

const amendmentHeading = 'Senere ændringer til forskriften';
const byHeader = new Map<string, GraphRelation>([
  ['Konsolideret ved', 'consolidated_by'],
  [amendmentHeading, 'changed_by'],
  ['Ændrer i/ophæver', 'changes'],
  ['Dokumentets indarbejdede forskrifter', 'consolidates'],
  ['Lovgivning forskriften vedrører', 'based_on'],
  ['Undtaget for offentliggørelse i LT', 'publication_exemption_reference'],
  ['Sætter i kraft', 'commenced_by'],
]);
const byType = new Map<number, GraphRelation>([
  [3, 'subordinate'],
  [4, 'decision'],
  [6, 'decision'],
  [5, 'ombudsman'],
  [13, 'subordinate'],
]);
const directiveHeading = /^Forskrifter, som implementerer EU direktiv (3\d{4}L\d{4})$/u;
const euDocumentHeading = /^Forskrifter, som relaterer sig til EU dokument (3\d{4}[A-Z]\d{4})$/u;

/** One source relationship, with website group or ELI predicate provenance. */
export const relationRowSchema = documentSummarySchema
  .extend({
    relation: graphRelationSchema.describe(
      'Explicit source relationship to the requested document.',
    ),
    celex: z
      .string()
      .optional()
      .describe('CELEX identifier shared by this EU implementation or reference group.'),
    paragraph: z
      .union([
        z.int().describe('Numeric provision number.'),
        z.string().describe('Source-text provision reference.'),
      ])
      .optional()
      .describe('Amending provision in the linked document, as reported by the website.'),
    source: z
      .object({
        kind: z
          .enum(['website_references', 'eli_json_ld'])
          .describe('Source that established this relationship.'),
        group_header: z.string().optional().describe('Original Danish website group heading.'),
        group_type: z.int().optional().describe('Numeric website document-link group type.'),
        predicate: relationSchema.optional().describe('Original ELI metadata predicate.'),
      })
      .describe('Relationship provenance.'),
  })
  .describe('Linked document and the source that established the relationship.');
export type RelationRow = z.infer<typeof relationRowSchema>;

function websiteRow(
  row: z.infer<typeof reference>,
  relation: GraphRelation,
  header: string,
  groupType?: number,
  celex?: string,
): RelationRow {
  const eli = parseEli(row.eliPath);
  const published = row.offentliggoerelsesDato
    ? parseDanishDate(row.offentliggoerelsesDato, 'references')
    : undefined;
  if (!eli || published === null) throw invalidWebsite('references');
  const type = row.documentTypeId == null ? undefined : documentTypeById(row.documentTypeId);
  const classification =
    type?.classification ??
    (row.retsinfoKlassifikationId == null
      ? undefined
      : classificationById(row.retsinfoKlassifikationId));
  return {
    ...eli,
    relation,
    ...(celex && { celex }),
    short_name: row.shortName,
    current_text: !row.isHistorical,
    ...(row.title && { title: row.title }),
    ...(row.ressort && { ministry: row.ressort }),
    ...(row.popularTitle && { popular_title: row.popularTitle }),
    ...(published && { published_on: published }),
    ...(row.documentTypeId != null && {
      type: {
        id: row.documentTypeId,
        ...(type?.code && { code: type.code }),
        ...(type && { name: type.name }),
      },
    }),
    ...(classification && { classification }),
    ...(row.paragraph != null && { paragraph: row.paragraph }),
    source: {
      kind: 'website_references',
      group_header: header,
      ...(groupType !== undefined && { group_type: groupType }),
    },
  };
}

/** Read core groups and, when requested, typed link groups. */
export function websiteReferences(id: number, includeLinks: boolean, request: RequestContext) {
  return readValidatedJson(
    `/api/document/${id}/references/${includeLinks ? 1 : 0}`,
    request,
    (raw) => normalizeReferences(raw, id, includeLinks),
  );
}

function normalizeReferences(raw: unknown, id: number, includeLinks: boolean) {
  const response = (includeLinks ? expandedPayload : descriptorPayload).safeParse(raw);
  if (!response.success || response.data.documentId !== id) throw invalidWebsite('references');
  const rows: RelationRow[] = [];
  const unknownGroups: string[] = [];
  const groups: Array<z.infer<typeof group> & { type?: number }> = [
    ...response.data.referenceGroups,
    ...response.data.documentLinkGroups,
  ];
  for (const { type, ...item } of groups) {
    const implementation = type === 1 ? directiveHeading.exec(item.header)?.[1] : undefined;
    const euReference = type === 20 ? euDocumentHeading.exec(item.header)?.[1] : undefined;
    const relation = implementation
      ? 'shares_eu_implementation'
      : euReference
        ? 'shares_eu_reference'
        : type === undefined
          ? byHeader.get(item.header)
          : byType.get(type);
    if (!relation) {
      if (item.references.length) unknownGroups.push(item.header);
      continue;
    }
    for (const row of item.references)
      rows.push(websiteRow(row, relation, item.header, type, implementation ?? euReference));
  }
  const hasAmendmentGroup = response.data.referenceGroups.some(
    ({ header }) => header === amendmentHeading,
  );
  return { rows, unknownGroups, hasAmendmentGroup };
}
