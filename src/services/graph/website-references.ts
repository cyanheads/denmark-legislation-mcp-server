/**
 * @fileoverview Read the website's typed relationship groups and source annotations.
 * @module services/graph/website-references
 */
import { z } from '@cyanheads/mcp-ts-core';
import { parseProvisionAddress } from '../document-text/provision-address.js';
import { parseDanishDate } from '../eli/calendar.js';
import { documentSummarySchema } from '../eli/document-summary.js';
import { parseEli } from '../eli/identifier.js';
import { relationSchema } from '../eli/metadata.js';
import {
  classificationById,
  type DocumentTypeReference,
  documentTypeById,
  documentTypes,
} from '../reference/document-types.js';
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
  'follows_up',
  'followed_up_by',
]);
type GraphRelation = z.infer<typeof graphRelationSchema>;

const amendmentHeading = 'Senere ændringer til forskriften';
const followUpHeading = 'Opfølgning / Opfølgning til';
const decisionLegislationHeading = 'Lovgivning, afgørelsen vedrører';
const appliedRuleHeading = 'Anvendt retsforskrift';
const followUpNamePrefix = 'Opfølgning til ';

/** Spellings the ELI metadata may use for a type: its own code and its aliases. */
function anchorCodes(entry: DocumentTypeReference): string[] {
  return [entry.code, ...entry.aliases]
    .filter((code): code is string => Boolean(code))
    .map((code) => code.toUpperCase());
}

/**
 * The Ombudsman publishes a follow-up document type next to each of its three
 * types, named "Opfølgning til <the type it follows>". A follow-up reference
 * group carries no type of its own, so its direction comes from the anchor
 * document: the base type is followed up by its follow-up, and the follow-up
 * follows the base. Read from the type table so a new pair needs no change here.
 */
const ombudsmanTypes = documentTypes.filter((type) => type.classification === 'ombudsman');
const followUpByAnchor = new Map<string, GraphRelation>(
  ombudsmanTypes
    .filter((type) => type.name.startsWith(followUpNamePrefix))
    .flatMap((followUp) => {
      const followedName = followUp.name.slice(followUpNamePrefix.length).toLowerCase();
      const followed = ombudsmanTypes.find((type) => type.name.toLowerCase() === followedName);
      if (!followed) return [];
      return [
        ...anchorCodes(followed).map((code) => [code, 'followed_up_by'] as const),
        ...anchorCodes(followUp).map((code) => [code, 'follows_up'] as const),
      ];
    }),
);
const byHeader = new Map<string, GraphRelation>([
  ['Konsolideret ved', 'consolidated_by'],
  [amendmentHeading, 'changed_by'],
  ['Senere ændringer til afgørelsen', 'changed_by'],
  ['Ændrer i/ophæver', 'changes'],
  ['Dokumentets indarbejdede forskrifter', 'consolidates'],
  ['Lovgivning forskriften vedrører', 'based_on'],
  [decisionLegislationHeading, 'based_on'],
  [appliedRuleHeading, 'based_on'],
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
      .describe('Provision reference in the linked document, as reported by the website.'),
    provisions: z
      .array(z.string().describe('Explicit Danish provision address.'))
      .optional()
      .describe('Provision addresses reported in the website legal-basis reference.'),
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

function legalBasisProvisions(shortName: string): string[] {
  const start = shortName.indexOf('§');
  if (start < 0) return [];
  const candidates = shortName.slice(start).split(/\s*(?:,|\bog\b)\s*(?=§)/iu);
  return [
    ...new Set(
      candidates.filter((address) => parseProvisionAddress(address)?.kind === 'provision'),
    ),
  ];
}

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
  const shortName = row.shortName.trim();
  const provisions =
    header === decisionLegislationHeading || header === appliedRuleHeading
      ? legalBasisProvisions(shortName)
      : [];
  return {
    ...eli,
    relation,
    ...(celex && { celex }),
    short_name: shortName,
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
    ...(provisions.length > 0 && { provisions }),
    source: {
      kind: 'website_references',
      group_header: header,
      ...(groupType !== undefined && { group_type: groupType }),
    },
  };
}

/** Read core groups and optional typed links. Follow-up direction uses the verified ELI anchor. */
export function websiteReferences(
  id: number,
  includeLinks: boolean,
  request: RequestContext,
  anchorType?: string,
) {
  return readValidatedJson(
    `/api/document/${id}/references/${includeLinks ? 1 : 0}`,
    request,
    (raw) => normalizeReferences(raw, id, includeLinks, anchorType),
  );
}

function normalizeReferences(raw: unknown, id: number, includeLinks: boolean, anchorType?: string) {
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
    let relation: GraphRelation | undefined;
    if (implementation) relation = 'shares_eu_implementation';
    else if (euReference) relation = 'shares_eu_reference';
    else if (type !== undefined) relation = byType.get(type);
    else if (item.header === followUpHeading && anchorType)
      relation = followUpByAnchor.get(anchorType);
    else relation = byHeader.get(item.header);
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
