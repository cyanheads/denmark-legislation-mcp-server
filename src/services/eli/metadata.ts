/**
 * @fileoverview Assemble expanded Retsinformation ELI records without loading JSON-LD contexts.
 * @module services/eli/metadata
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';

import { documentTypeByCode } from '../reference/document-types.js';
import { type RequestContext, readValidatedJson } from '../retsinformation-http/source.js';
import { parseDanishDate } from './calendar.js';
import type { DocumentSummary, Eli } from './document-summary.js';
import {
  type ExplicitIdentifier,
  parseAccession,
  parseEli,
  parseIdentifier,
} from './identifier.js';
import { metadataText } from './metadata-text.js';

const ontology = 'http://data.europa.eu/eli/ontology#';
const supportedMedia = ['xml', 'html', 'pdf'] as const;

/** Relation predicates shared by the ELI graph and website relation views. */
export const relationSchema = z.enum([
  'changed_by',
  'consolidated_by',
  'consolidates',
  'changes',
  'subordinate',
  'decision',
  'ombudsman',
  'basis_for',
  'based_on',
  'commences',
  'commenced_by',
]);

/** A named relation in Retsinformation's source graph. */
export type Relation = z.infer<typeof relationSchema>;

/** Source page and available ELI embodiments. */
export const eliLinkSchema = z
  .object({
    label: z.string().describe('Document or source format label.'),
    url: z.string().describe('Retsinformation page or canonical format URL.'),
    format: z.enum(supportedMedia).optional().describe('ELI embodiment format.'),
    media_type: z.string().optional().describe('Source media type.'),
    legal_value: z.string().optional().describe('Source ELI legal-value designation.'),
  })
  .describe('Retsinformation source link.');

type GraphLink = z.infer<typeof eliLinkSchema>;

/** Metadata from one verified LegalResource and the expressions and embodiments it references. */
export interface EliMetadata {
  celex?: string[];
  date_no_longer_in_force?: string;
  document: DocumentSummary;
  in_force?: string;
  links: GraphLink[];
  medium?: string;
  number?: string;
  relations: Partial<Record<Relation, Eli[]>>;
  signatories?: string[];
  stopped_being_current_at?: string;
}

const graphSchema = z
  .array(
    z.looseObject({
      '@id': z.string().min(1),
      '@type': z.array(z.string()).min(1),
    }),
  )
  .min(1);
type Node = z.infer<typeof graphSchema>[number];

const valuesSchema = z.array(z.looseObject({ '@value': z.string() }));
const idsSchema = z.array(z.looseObject({ '@id': z.string().min(1) }));
const relationNodes = z.array(
  z.union([
    valuesSchema.element.transform((node) => node['@value']),
    idsSchema.element.transform((node) => node['@id']),
  ]),
);

function malformed() {
  return serviceUnavailable('Retsinformation returned an invalid ELI metadata graph.', {
    reason: 'source_unavailable',
    retryable: false,
  });
}

function values(node: Node, name: string): string[] | undefined {
  const raw = node[ontology + name];
  if (raw === undefined) return undefined;
  const parsed = valuesSchema.safeParse(raw);
  if (!parsed.success) throw malformed();
  return parsed.data.map((item) => item['@value']);
}

function ids(node: Node, name: string): string[] | undefined {
  const raw = node[ontology + name];
  if (raw === undefined) return undefined;
  const parsed = idsSchema.safeParse(raw);
  if (!parsed.success) throw malformed();
  return parsed.data.map((item) => item['@id']);
}

function sourceDate(node: Node, name: string): string | undefined {
  const value = values(node, name)?.[0];
  if (value === undefined || (name === 'date_document' && value === '01-01-0001 00:00:00'))
    return undefined;
  const date = parseDanishDate(value, 'eli');
  if (!date) throw malformed();
  return date;
}

function authorityTerm(value: string | undefined): string | undefined {
  return value?.slice(value.lastIndexOf('#') + 1);
}

function typedNode(nodes: ReadonlyMap<string, Node>, id: string, type: string): Node {
  const node = nodes.get(id);
  if (!node?.['@type'].includes(ontology + type)) throw malformed();
  return node;
}

function relationTargets(resource: Node, relation: Relation): Eli[] | undefined {
  const raw = resource[ontology + relation];
  if (raw === undefined) return undefined;
  const links = relationNodes.safeParse(raw);
  if (!links.success) throw malformed();
  const unique = new Map<string, Eli>();
  for (const target of links.data) {
    const eli = parseEli(target);
    if (!eli) throw malformed();
    if (!unique.has(eli.eli_path)) unique.set(eli.eli_path, eli);
  }
  return [...unique.values()];
}

function formatsFor(
  expressions: readonly Node[],
  nodes: ReadonlyMap<string, Node>,
  eli: Eli,
): { links: GraphLink[]; medium?: string } {
  const links: GraphLink[] = [{ label: 'Retsinformation', url: eli.eli_uri }];
  const seen = new Set<string>();
  let medium: string | undefined;
  for (const expression of expressions) {
    for (const formatId of ids(expression, 'is_embodied_by') ?? []) {
      const node = typedNode(nodes, formatId, 'Format');
      const target = parseEli(formatId);
      if (target?.eli_path !== eli.eli_path) throw malformed();
      const format = supportedMedia.find((item) => formatId.toLowerCase().endsWith(`/${item}`));
      if (!format || seen.has(format)) continue;
      seen.add(format);
      const mediaType = ids(node, 'media_type')?.[0]?.replace(
        /^https?:\/\/www\.iana\.org\/assignments\/media-types\//,
        '',
      );
      const legalValue = authorityTerm(ids(node, 'legal_value')?.[0]);
      medium ??= values(node, 'published_in')?.[0];
      links.push({
        label: format.toUpperCase(),
        format,
        url: `${eli.eli_uri}/dan/${format}`,
        ...(mediaType !== undefined && { media_type: mediaType }),
        ...(legalValue !== undefined && { legal_value: legalValue }),
      });
    }
  }
  return { links, ...(medium !== undefined && { medium }) };
}

/**
 * Read and validate the JSON-LD document, or return null for an authoritative miss. Pass a parsed
 * identifier to keep evidence its path cannot carry, such as an Ombudsman citation's type codes.
 */
export async function metadata(
  identifier: string | Eli | ExplicitIdentifier,
  request: RequestContext,
): Promise<EliMetadata | null> {
  const parsed =
    typeof identifier === 'string'
      ? parseIdentifier(identifier)
      : 'kind' in identifier
        ? identifier
        : parseIdentifier(identifier.eli_path);
  if (!parsed || !('path' in parsed))
    throw validationError('Use a supported Retsinformation ELI or accession.', {
      reason: 'invalid_identifier',
    });
  return await readValidatedJson(`${parsed.path}.json`, request, (raw) =>
    normalizeMetadata(raw, parsed),
  );
}

function normalizeMetadata(raw: unknown, parsed: ExplicitIdentifier): EliMetadata | null {
  const graph = graphSchema.safeParse(raw);
  if (!graph.success) throw malformed();
  const resources = graph.data.filter((node) => node['@type'].includes(`${ontology}LegalResource`));
  const [resource] = resources;
  if (resources.length !== 1 || !resource) throw malformed();
  const eli = parseEli(resource['@id']);
  if (
    !eli ||
    ((parsed.kind === 'canonical' || parsed.kind === 'ombudsman') && parsed.path !== eli.eli_path)
  )
    throw malformed();

  const nodes = new Map(graph.data.map((node) => [node['@id'], node]));
  if (nodes.size !== graph.data.length) throw malformed();
  const expressions = (values(resource, 'is_realized_by') ?? []).map((id) =>
    typedNode(nodes, id, 'LegalExpression'),
  );
  const danish =
    expressions.find((expression) => expression['@id'].endsWith('/dan')) ?? expressions[0];
  const title = danish && values(danish, 'title')?.[0];
  const shortName = danish && values(danish, 'title_short')?.[0];
  const popularTitle = danish && values(danish, 'title_alternative')?.[0];
  const localId = values(resource, 'id_local')?.[0];
  const accession = localId === undefined ? undefined : parseAccession(localId);
  if (accession === null || (parsed.kind === 'accession' && accession !== parsed.accession))
    throw malformed();
  const code = authorityTerm(ids(resource, 'type_document')?.[0]);
  const type = code === undefined ? undefined : documentTypeByCode(code);
  const ministry = values(resource, 'responsibility_of')?.[0];
  const number = values(resource, 'number')?.[0];
  const signedOn = sourceDate(resource, 'date_document')?.slice(0, 10);
  const publishedOn = sourceDate(resource, 'date_publication')?.slice(0, 10);
  const inForce = authorityTerm(ids(resource, 'in_force')?.[0]);
  const endedAt = sourceDate(resource, 'date_no_longer_in_force');

  const typeCodes = 'typeCodes' in parsed ? parsed.typeCodes : undefined;
  if (
    (typeCodes && (code === undefined || !typeCodes.includes(code.toUpperCase()))) ||
    (parsed.kind === 'dated' && (number !== parsed.number || signedOn !== parsed.date))
  )
    return null;

  const relations: EliMetadata['relations'] = {};
  for (const relation of relationSchema.options) {
    const targets = relationTargets(resource, relation);
    if (targets !== undefined) relations[relation] = targets;
  }
  const signatories = values(resource, 'countersigned_by')?.map(metadataText);
  const celex = values(resource, 'id_celex');
  return {
    document: {
      ...eli,
      ...(accession !== undefined && { accession }),
      ...(title !== undefined && { title: metadataText(title) }),
      ...(popularTitle !== undefined && { popular_title: metadataText(popularTitle) }),
      ...(shortName !== undefined && { short_name: metadataText(shortName) }),
      ...(code !== undefined && {
        type: { code, ...(type && { id: type.id, name: type.name }) },
      }),
      ...(ministry !== undefined && { ministry }),
      ...(signedOn !== undefined && { signed_on: signedOn }),
      ...(publishedOn !== undefined && { published_on: publishedOn }),
    },
    relations,
    ...formatsFor(expressions, nodes, eli),
    ...(number !== undefined && { number }),
    ...(inForce !== undefined && { in_force: inForce }),
    ...(endedAt !== undefined && { date_no_longer_in_force: endedAt }),
    ...(signatories !== undefined && { signatories }),
    ...(celex !== undefined && { celex }),
  };
}
