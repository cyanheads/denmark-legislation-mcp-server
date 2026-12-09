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
  documentTypeByCode,
  documentTypeById,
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
/**
 * Direction of the follow-up group from a verified Ombudsman anchor type. Case types
 * (`fouh`, `isph`, `edph`) are followed up by their `…æ` types, which ELI spells `FOUC`,
 * `ISPC` and `EDPC`. Any other anchor leaves the group unmapped.
 */
function followUpByAnchor(anchorType: string): GraphRelation | undefined {
  const type = documentTypeByCode(anchorType);
  if (type?.classification !== 'ombudsman') return undefined;
  if (type.code?.endsWith('h')) return 'followed_up_by';
  if (type.code?.endsWith('æ')) return 'follows_up';
  return undefined;
}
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
      .describe(
        'The § addresses the website legal-basis short name cites, in source order, including jf. cross-references and each listed subsection or number. Each is an address dklaw_get_provisions accepts; a sentence qualifier (pkt.) is cut back to its subsection.',
      ),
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

/**
 * One part of a legal-basis citation after any spaces and commas: the end with an optional
 * period, an `og` or `jf.` break, a `§`, `stk.`, `nr.` or `litra` level, a sentence qualifier
 * (`1. pkt.`, `1. og 2. pkt.`), or a bare number continuing a list at the previous part's level.
 */
const citationPart =
  /[\s,]*(?:(?<end>\.?$)|(?<separator>og|jf\.?)(?![\p{L}\p{N}])|§\s*(?<paragraph>\d+)(?:\s*(?<suffix>\p{L})(?!\p{L}))?|stk\.?\s*(?<subsection>\d+)|nr\.?\s*(?<number>\d+)\)?|litra\s*(?<letter>\p{L})(?!\p{L})\)?|(?<sentence>\d+\.(?:\s*(?:,|og)\s*\d+\.)*\s*pkt(?![\p{L}\p{N}])\.?)|(?<item>\d+)(?![\p{L}\p{N}]|\.(?!$)))/iuy;
const levelLabels = ['§', 'stk.', 'nr.', 'litra'] as const;
type Depth = 0 | 1 | 2 | 3;

/**
 * Every § address a website legal-basis short name cites, in source order without duplicates.
 * Parts joined by commas form one address while they descend from § through stk., nr. and
 * litra. A part at the same or a higher level, or after `og` or `jf.`, starts the next address
 * and takes the levels above it from the address before, so `stk. 2 og 3` and `jf. nr. 1` each
 * yield a full address. Sentence qualifiers are cut back to their subsection. Text outside this
 * grammar ends the scan and drops the address it may qualify. An address spelled out whole keeps
 * its published form; one completed from the address before takes the `§ N, stk. M` form.
 */
export function legalBasisProvisions(shortName: string): string[] {
  const start = shortName.indexOf('§');
  if (start < 0) return [];
  // Parts indexed by depth; a skipped level (`§ 30, nr. 1`) leaves a gap.
  const cited: { parts: (string | undefined)[]; published?: string }[] = [];
  let previous: (string | undefined)[] = [];
  let current: (string | undefined)[] | undefined;
  let spelled: { start: number; end: number } | undefined;
  let listDepth: Depth = 0;
  const close = () => {
    if (current)
      cited.push({
        parts: current,
        ...(spelled && { published: shortName.slice(spelled.start, spelled.end) }),
      });
    current = undefined;
  };
  citationPart.lastIndex = start;
  for (;;) {
    const at = citationPart.lastIndex;
    const groups = citationPart.exec(shortName)?.groups;
    if (!groups) {
      current = undefined;
      break;
    }
    const { end, separator, paragraph, suffix, subsection, number, letter, item } = groups;
    if (end !== undefined) {
      close();
      break;
    }
    if (separator !== undefined) {
      close();
      continue;
    }
    let depth: Depth;
    let value: string;
    if (paragraph !== undefined)
      [depth, value] = [0, suffix ? `${paragraph} ${suffix}` : paragraph];
    else if (subsection !== undefined) [depth, value] = [1, subsection];
    else if (number !== undefined) [depth, value] = [2, number];
    else if (letter !== undefined) [depth, value] = [3, letter];
    else if (item !== undefined) [depth, value] = [listDepth, item];
    else continue; // a sentence qualifier
    if (!current || depth < current.length) {
      close();
      current = previous.slice(0, depth);
      spelled = paragraph === undefined ? undefined : { start: shortName.indexOf('§', at), end: 0 };
    }
    current[depth] = `${levelLabels[depth]} ${value}`;
    if (spelled) spelled.end = citationPart.lastIndex;
    previous = current;
    listDepth = depth;
  }
  const read = (address: string) => {
    const parsed = parseProvisionAddress(address);
    return parsed?.kind === 'provision' ? { address, key: JSON.stringify(parsed) } : undefined;
  };
  const seen = new Set<string>();
  const addresses: string[] = [];
  for (const { parts, published } of cited) {
    const found =
      (published !== undefined && read(published)) ||
      read(parts.filter((part) => part !== undefined).join(', '));
    if (!found || seen.has(found.key)) continue;
    seen.add(found.key);
    addresses.push(found.address);
  }
  return addresses;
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
    else if (item.header === followUpHeading && anchorType) relation = followUpByAnchor(anchorType);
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
