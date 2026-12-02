/**
 * @fileoverview Load verified LexDania and legacy document text with bounded revision-aware caching.
 * @module services/document/load-document-text
 */

import { JsonRpcErrorCode, McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

import type { ContentTree } from '../document-text/content-tree.js';
import { parseLegacyHtml } from '../document-text/legacy-html.js';
import { parseLexDania } from '../document-text/lex-dania.js';
import { parseAccession } from '../eli/identifier.js';
import type { EliMetadata } from '../eli/metadata.js';
import { xml } from '../eli/xml.js';
import { type RequestContext, sourceRevision } from '../retsinformation-http/source.js';
import { websiteDocument } from '../website/document.js';

type ParsedXml = ReturnType<typeof parseLexDania>;
type WebsiteDocument = NonNullable<Awaited<ReturnType<typeof websiteDocument>>>;
type WebsiteMetadata = Omit<WebsiteDocument, 'documentHtml' | 'caseHistoryReferenceGroup'>;
type Entry = {
  revision: number;
  expiresAtMs: number;
  accession: string;
  parsed?: ParsedXml;
  tree?: ContentTree;
  website?: WebsiteMetadata;
  notices: string[];
};

const cache = new Map<string, Entry>();
const maximumEntries = 32;
const cacheLifetimeMs = 15 * 60_000;

function currentEntry(path: string): Entry | undefined {
  const entry = cache.get(path);
  if (entry && entry.revision === sourceRevision() && entry.expiresAtMs > Date.now()) return entry;
  cache.delete(path);
  return undefined;
}

function remember(path: string, entry: Entry): void {
  cache.delete(path);
  cache.set(path, entry);
  const oldest = cache.keys().next();
  if (cache.size > maximumEntries && !oldest.done) cache.delete(oldest.value);
}

/** Use only a verified XML ID from the active upstream revision. */
export function cachedXmlId(eliPath: string): number | undefined {
  const id = currentEntry(eliPath)?.parsed?.metadata.website_id;
  return id && id > 0 ? id : undefined;
}

function matchingEntry(graph: EliMetadata): Entry | undefined {
  const path = graph.document.eli_path;
  const entry = currentEntry(path);
  if (!entry || entry.accession !== graph.document.accession) return undefined;
  remember(path, entry);
  return entry;
}

/** Downgrade only operational source failures when an independent source remains usable. */
export function isOptionalDocumentFailure(error: unknown, request: RequestContext): boolean {
  request.signal.throwIfAborted();
  return (
    error instanceof McpError &&
    (error.code === JsonRpcErrorCode.ServiceUnavailable ||
      error.code === JsonRpcErrorCode.SerializationError ||
      error.code === JsonRpcErrorCode.RateLimited ||
      error.code === JsonRpcErrorCode.Timeout)
  );
}

/** Read the website response only for opted-in history or eligible text fallback. */
export async function readWebsiteDocument(
  graph: EliMetadata,
  request: RequestContext,
): Promise<WebsiteDocument | null> {
  try {
    return await websiteDocument(graph, request);
  } catch (error) {
    if (!isOptionalDocumentFailure(error, request)) throw error;
    return null;
  }
}

/** Read document text or preserve the exact reason an alternative format was needed. */
export async function loadDocumentText(
  graph: EliMetadata,
  request: RequestContext,
  readBody: boolean,
): Promise<{
  parsed?: ParsedXml;
  tree?: ContentTree;
  website?: WebsiteMetadata;
  notices: string[];
}> {
  request.signal.throwIfAborted();
  const path = graph.document.eli_path;
  const revision = sourceRevision();
  const notices: string[] = [];
  let entry = matchingEntry(graph);
  if (!entry?.parsed) {
    try {
      const source = await xml(graph.document, request);
      if (source) {
        // Concurrent XML reads share transport. Recheck the parsed cache before parsing the response.
        entry = matchingEntry(graph);
        if (!entry?.parsed) {
          const parsed = parseLexDania(source.text, path);
          const accession = parsed.metadata.accession && parseAccession(parsed.metadata.accession);
          if (graph.document.accession && accession !== graph.document.accession) {
            throw serviceUnavailable('The LexDania accession did not match the selected ELI.', {
              reason: 'source_unavailable',
            });
          }
          if (accession) parsed.metadata.accession = accession;
          entry = {
            revision,
            expiresAtMs: Date.now() + cacheLifetimeMs,
            accession: accession || '',
            parsed,
            notices: [],
            ...(parsed.tree && { tree: parsed.tree }),
          };
          if (revision === sourceRevision() && graph.document.accession && accession)
            remember(path, entry);
        }
      } else {
        notices.push('Retsinformation did not provide an XML representation for this document.');
      }
    } catch (error) {
      if (!isOptionalDocumentFailure(error, request)) throw error;
      notices.push(
        'Retsinformation XML could not be retrieved or verified for the selected document.',
      );
    }
  }
  if (entry?.parsed?.kind === 'unavailable') {
    notices.push('The XML representation did not contain a readable legal text body.');
  }
  const parsed = entry?.parsed;
  if (entry?.tree && (readBody || parsed?.kind === 'lex_dania')) {
    return {
      ...(parsed && { parsed }),
      tree: entry.tree,
      ...(entry.website && { website: entry.website }),
      notices: [...new Set([...notices, ...entry.notices])],
    };
  }
  if (!readBody) return { ...(parsed && { parsed }), notices };

  const websiteGraph =
    parsed?.metadata.accession && !graph.document.accession
      ? { ...graph, document: { ...graph.document, accession: parsed.metadata.accession } }
      : graph;
  const website = await readWebsiteDocument(websiteGraph, request);
  request.signal.throwIfAborted();
  if (website?.documentHtml) {
    const current = matchingEntry(graph);
    if (current?.tree) {
      return {
        ...(current.parsed && { parsed: current.parsed }),
        tree: current.tree,
        ...(current.website && { website: current.website }),
        notices: current.notices,
      };
    }
    let tree: ContentTree | undefined;
    try {
      tree = parseLegacyHtml(website.documentHtml, path);
    } catch (error) {
      if (!isOptionalDocumentFailure(error, request)) throw error;
    }
    if (tree) {
      if (parsed?.kind !== 'legacy_text') {
        notices.push(
          'The website HTML is supplied as a body stream because LexDania text is unavailable.',
        );
      }
      const {
        id,
        accessionNumber,
        shortName,
        title,
        isHistorical,
        historicalDate,
        historicalCauseId,
        historicalCauseNote,
      } = website;
      const websiteMetadata = {
        id,
        accessionNumber,
        shortName,
        title,
        isHistorical,
        historicalDate,
        historicalCauseId,
        historicalCauseNote,
      };
      if (
        graph.document.accession &&
        graph.document.accession === accessionNumber &&
        revision === sourceRevision()
      ) {
        remember(path, {
          revision,
          expiresAtMs: Date.now() + cacheLifetimeMs,
          accession: accessionNumber,
          ...(parsed && { parsed }),
          tree,
          website: websiteMetadata,
          notices,
        });
      }
      return { ...(parsed && { parsed }), tree, website: websiteMetadata, notices };
    }
  }
  notices.push('Retsinformation did not provide readable website text for the selected document.');
  return { ...(parsed && { parsed }), ...(website && { website }), notices };
}
