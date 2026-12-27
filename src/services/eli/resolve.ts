/**
 * @fileoverview Resolve Danish document identifiers and follow explicit consolidation links.
 * @module services/eli/resolve
 */

import { z } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';

import { normalizeProvisionAddress } from '../document-text/provision-address.js';
import type { RequestContext } from '../retsinformation-http/source.js';
import { search } from '../website/search.js';
import { consolidationLineage } from './consolidation-lineage.js';
import {
  type DocumentSummary,
  documentSummarySchema,
  type Eli,
  eliSchema,
} from './document-summary.js';
import {
  type ExplicitIdentifier,
  type Identifier,
  isRoutedIdentifier,
  parseIdentifier,
} from './identifier.js';
import { type EliMetadata, metadata } from './metadata.js';
import { matchesNumber, numberSearch } from './number-search.js';

const notFoundGuidance =
  'Try Danish terms or an exact popular title in dklaw_search_documents, or check identifier forms in dklaw_list_reference.';
const titleNotFoundGuidance =
  'Search with query and Danish terms in dklaw_search_documents, or check identifier forms in dklaw_list_reference.';
const invalidGuidance =
  'Use dklaw_list_reference with topic identifiers to check the accepted forms.';
const popularTitleGuidance =
  'Use dklaw_search_documents with popular_title to see matches and choose a canonical ELI.';
const historicalTitleGuidance =
  'Use dklaw_search_documents with popular_title and status: "all" to see historical matches and choose a canonical ELI.';
const ambiguityGuidance =
  'Choose a canonical ELI from the candidates and use it as the document identifier.';

/** Evidence for a successful resolution, including the original input and traversal. */
export const resolutionSuccessSchema = z
  .object({
    found: z.literal(true).describe('The document was resolved.'),
    document: documentSummarySchema.describe('Selected document.'),
    resolved_from: z
      .object({
        input: z.string().describe('Original document identifier or citation.'),
        matched: eliSchema.describe('Initial document before consolidation traversal.'),
        consolidation_hops: z
          .array(eliSchema)
          .describe('Ordered consolidation successors visited.'),
      })
      .describe('Identity and consolidation provenance.'),
    notices: z.array(z.string()).describe('Resolution notices.'),
  })
  .describe('Resolved document and the source identity used to locate it.');

/** Recoverable domain outcomes for a valid document request. */
export const resolutionMissSchema = z
  .object({
    found: z.literal(false).describe('The document could not be resolved uniquely.'),
    reason: z
      .enum(['not_found', 'ambiguous', 'unsupported_document_type'])
      .describe('Reason for the lookup miss.'),
    guidance: z.string().describe('How to continue after the miss.'),
    candidates: z
      .array(documentSummarySchema)
      .optional()
      .describe('Verified candidates, where applicable.'),
    candidate_total: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Exact number of popular-title or numbered citation matches.'),
  })
  .describe('Lookup miss and available recovery paths.');

type Match = z.infer<typeof resolutionSuccessSchema>;
type Miss = z.infer<typeof resolutionMissSchema>;
type CitationMiss = Omit<Miss, 'reason'> & { reason: 'not_found' | 'ambiguous' };

/** Resolution augmented with the verified metadata graph on success. */
export type ResolvedDocument = (Match & { metadata: EliMetadata }) | Miss;

type Version = 'as_given' | 'current';
type ResolvedAnchor = { found: true; graph: EliMetadata } | CitationMiss;

function sourceUnavailable(message: string) {
  return serviceUnavailable(message, { reason: 'source_unavailable', retryable: false });
}

async function anchor(
  identifier: Identifier,
  request: RequestContext,
  load = metadata,
): Promise<ResolvedAnchor> {
  request.signal.throwIfAborted();
  let target: string | ExplicitIdentifier;
  let websiteDocument: DocumentSummary | undefined;
  if (identifier.kind === 'title') {
    const current = await search(
      new URLSearchParams({ pttl: identifier.title, h: 'false' }),
      0,
      25,
      request,
    );
    const includeHistorical = current.total === 0;
    const result = includeHistorical
      ? await search(new URLSearchParams({ pttl: identifier.title }), 0, 25, request)
      : current;
    if (result.total === 0)
      return { found: false, reason: 'not_found', guidance: titleNotFoundGuidance };
    if (result.total > 1) {
      return {
        found: false,
        reason: 'ambiguous',
        guidance: includeHistorical ? historicalTitleGuidance : popularTitleGuidance,
        candidates: result.documents.map((document) => documentSummarySchema.parse(document)),
        candidate_total: result.total,
      };
    }
    const [hit] = result.documents;
    if (!hit) throw sourceUnavailable('Retsinformation reported a title match without a document.');
    websiteDocument = documentSummarySchema.parse(hit);
    target = hit.eli_path;
  } else if (!isRoutedIdentifier(identifier)) {
    return { found: false, reason: 'not_found', guidance: notFoundGuidance };
  } else if ('year' in identifier) {
    const candidates = await numberSearch(identifier, request);
    const [hit] = candidates;
    if (!hit) return { found: false, reason: 'not_found', guidance: notFoundGuidance };
    if (candidates.length > 1)
      return {
        found: false,
        reason: 'ambiguous',
        guidance: ambiguityGuidance,
        candidates,
        candidate_total: candidates.length,
      };
    websiteDocument = hit;
    target = hit.eli_path;
  } else {
    target = identifier;
  }
  const graph = await load(target, request);
  if (!graph) {
    if (websiteDocument)
      throw sourceUnavailable(
        'Retsinformation could not resolve the document from its search result.',
      );
    return { found: false, reason: 'not_found', guidance: notFoundGuidance };
  }
  if ('year' in identifier) {
    if (
      !graph.number ||
      !matchesNumber(identifier, graph.document) ||
      graph.number !== identifier.number ||
      (identifier.kind === 'bill' && graph.document.short_name !== websiteDocument?.short_name)
    )
      throw sourceUnavailable('Retsinformation returned inconsistent numbered document metadata.');
  }
  return {
    found: true,
    graph: websiteDocument
      ? { ...graph, document: { ...websiteDocument, ...graph.document } }
      : graph,
  };
}

type Traversal = { found: true; graph: EliMetadata; hops: Eli[] } | CitationMiss;

async function consolidation(
  start: EliMetadata,
  request: RequestContext,
  sameAct = consolidationLineage(request),
  load = metadata,
): Promise<Traversal> {
  let graph = start;
  const hops: Eli[] = [];
  const visited = new Set([graph.document.eli_path]);
  for (;;) {
    request.signal.throwIfAborted();
    const successors = graph.relations.consolidated_by ?? [];
    if (successors.length === 0) return { found: true, graph, hops };

    const linked = await Promise.all(
      successors.map(async (successor) => {
        const candidate = await load(successor, request);
        if (!candidate)
          throw sourceUnavailable(
            'Retsinformation did not return metadata for a linked consolidation.',
          );
        return { candidate, lineage: await sameAct(graph, candidate) };
      }),
    );
    const candidates = linked
      .filter(({ lineage }) => lineage === true)
      .map(({ candidate }) => candidate);
    if (
      linked.some(
        ({ candidate, lineage }) => lineage !== false && visited.has(candidate.document.eli_path),
      )
    )
      throw sourceUnavailable('Retsinformation returned a cycle in the consolidation links.');
    const [next] = candidates;
    if (candidates.length > 1) {
      return {
        found: false,
        reason: 'ambiguous',
        guidance: ambiguityGuidance,
        candidates: candidates.map((candidate) => candidate.document),
      };
    }
    for (const { candidate, lineage } of linked) {
      if (lineage !== 'empty') continue;
      const successors = candidate.relations.consolidated_by;
      if (
        !next ||
        successors?.length !== 1 ||
        successors[0]?.eli_path !== next.document.eli_path ||
        !next.relations.consolidates?.some(
          ({ eli_path }) => eli_path === candidate.document.eli_path,
        )
      ) {
        throw sourceUnavailable(
          'Retsinformation could not verify the linked consolidation’s lineage.',
        );
      }
    }
    if (!next) return { found: true, graph, hops };
    const { eli_path, eli_uri } = next.document;
    visited.add(eli_path);
    hops.push({ eli_path, eli_uri });
    graph = next;
  }
}

function resolved(graph: EliMetadata, input: string, matched: Eli, hops: Eli[]): ResolvedDocument {
  return {
    found: true,
    document: graph.document,
    metadata: graph,
    resolved_from: {
      input,
      matched: { eli_path: matched.eli_path, eli_uri: matched.eli_uri },
      consolidation_hops: hops,
    },
    notices: [],
  };
}

/** Select the matched version or traverse verified successors to the terminal consolidation. */
export async function resolve(
  document: string,
  version: Version,
  request: RequestContext,
): Promise<ResolvedDocument> {
  const identifier = parseIdentifier(document);
  if (!identifier)
    throw validationError('The document identifier is malformed.', {
      reason: 'invalid_identifier',
    });
  const start = await anchor(identifier, request);
  if (!start.found) return start;
  if (version === 'as_given') return resolved(start.graph, document, start.graph.document, []);
  const terminal = await consolidation(start.graph, request);
  return terminal.found
    ? resolved(terminal.graph, document, start.graph.document, terminal.hops)
    : terminal;
}

const itemFields = {
  citation: z.string().describe('Original citation supplied by the caller.'),
  provision: z
    .string()
    .optional()
    .describe('Normalized provision address for dklaw_get_provisions.'),
};

/** Ordered citation lookup rows, including item-local input errors. */
export const citationLookupSchema = z
  .discriminatedUnion('found', [
    resolutionSuccessSchema
      .extend({
        ...itemFields,
        current_consolidation: documentSummarySchema
          .optional()
          .describe('Terminal consolidation linked by the source.'),
      })
      .describe('Citation matched to a Retsinformation document.'),
    resolutionMissSchema
      .extend({
        ...itemFields,
        retryable: z.boolean().optional().describe('Whether repeating the failed lookup can help.'),
        reason: z
          .enum(['not_found', 'ambiguous', 'invalid_identifier', 'source_unavailable'])
          .describe('Reason this citation did not resolve.'),
      })
      .describe('Citation miss and suggested next action.'),
  ])
  .describe('Resolution of one input citation.');
type CitationLookup = z.infer<typeof citationLookupSchema>;

/** Split a supported citation into its document identifier and optional provision. */
export function parseCitation(citation: string) {
  const section = citation.indexOf('§');
  if (section < 0) return { identifier: parseIdentifier(citation) };
  const provision = normalizeProvisionAddress(citation.slice(section));
  if (!provision && !citation.slice(0, section).trim()) {
    // An address can contain at most two standalone i letters (suffix and litra, or two endpoints).
    // Prefer the longest valid address. Leave every subsequent i in the title untouched.
    let split: { provision: string; start: number } | undefined;
    let count = 0;
    for (const separator of citation.matchAll(/[\s,]i(?=\s)/gi)) {
      const address = citation
        .slice(0, separator.index + 1)
        .trimEnd()
        .replace(/,$/, '');
      const normalized = normalizeProvisionAddress(address);
      if (normalized) split = { provision: normalized, start: separator.index + 2 };
      if (++count === 3) break;
    }
    if (split)
      return {
        identifier: parseIdentifier(citation.slice(split.start)),
        provision: split.provision,
      };
  }
  if (!provision) return { identifier: null };
  return {
    identifier: parseIdentifier(citation.slice(0, section).trimEnd().replace(/,$/, '')),
    provision,
  };
}

type Lookup =
  | (Omit<z.infer<typeof resolutionSuccessSchema>, 'resolved_from'> & {
      matched: Eli;
      hops: Eli[];
      current_consolidation?: DocumentSummary;
    })
  | CitationMiss;

/** Batch key; citations that share a read path but verify different type codes stay distinct. */
function readKey(identifier: ExplicitIdentifier): string {
  return 'typeCodes' in identifier
    ? `${identifier.path} ${identifier.typeCodes.join(',')}`
    : identifier.path;
}

/** Resolve each citation in order and reuse source work shared by batch members. */
export function lookupCitations(
  citations: readonly string[],
  request: RequestContext,
): Promise<CitationLookup[]> {
  const reads = new Map<string, Promise<Lookup>>();
  const canonical = new Map<string, Promise<EliMetadata | null>>();
  const sameAct = consolidationLineage(request);
  function load(target: string | Eli | ExplicitIdentifier, context: RequestContext) {
    const key =
      typeof target === 'string' ? target : 'kind' in target ? readKey(target) : target.eli_path;
    const cached = canonical.get(key);
    if (cached) return cached;
    const pending = metadata(target, context);
    canonical.set(key, pending);
    return pending;
  }

  async function lookup(identifier: Identifier): Promise<Lookup> {
    const initial = await anchor(identifier, request, load);
    if (!initial.found) return initial;
    const end = await consolidation(initial.graph, request, sameAct, load);
    if (!end.found) return end;
    const { eli_path, eli_uri } = initial.graph.document;
    return {
      found: true,
      document: initial.graph.document,
      matched: { eli_path, eli_uri },
      hops: end.hops,
      notices: [],
      ...(end.hops.length > 0 && { current_consolidation: end.graph.document }),
    };
  }

  function read(identifier: Identifier) {
    const key =
      identifier.kind === 'title'
        ? `title:${identifier.title.toLocaleLowerCase('da')}`
        : 'year' in identifier
          ? JSON.stringify(identifier)
          : readKey(identifier);
    let pending = reads.get(key);
    if (!pending) {
      pending = lookup(identifier);
      reads.set(key, pending);
    }
    return pending;
  }

  return Promise.all(
    citations.map(async (citation) => {
      const { identifier, provision } = parseCitation(citation);
      const item = { citation, ...(provision && { provision }) };
      if (!identifier)
        return { ...item, found: false, reason: 'invalid_identifier', guidance: invalidGuidance };
      try {
        let result = await read(identifier);
        if (
          !result.found &&
          result.reason === 'not_found' &&
          identifier.kind === 'title' &&
          provision &&
          !citation.trimStart().startsWith('§') &&
          /s$/i.test(identifier.title)
        ) {
          const base = parseIdentifier(identifier.title.slice(0, -1));
          if (base?.kind === 'title') result = await read(base);
        }
        if (!result.found) return { ...result, ...item };
        const { matched, hops, ...publicFields } = result;
        return {
          ...publicFields,
          ...item,
          resolved_from: { input: citation, matched, consolidation_hops: hops },
        };
      } catch (error) {
        request.signal.throwIfAborted();
        if (!(error instanceof McpError) || error.data?.reason !== 'source_unavailable')
          throw error;
        const { retryable } = error.data;
        return {
          ...item,
          found: false,
          reason: 'source_unavailable',
          ...(typeof retryable === 'boolean' && { retryable }),
          guidance:
            retryable === true
              ? 'Repeat dklaw_lookup_citation later with this citation.'
              : 'Open the cited document on Retsinformation to check its legal identifiers and links.',
        };
      }
    }),
  );
}
