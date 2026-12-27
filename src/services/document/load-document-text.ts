/**
 * @fileoverview Load verified LexDania and legacy document text with bounded revision-aware caching.
 * @module services/document/load-document-text
 */

import { JsonRpcErrorCode, McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

import type { ContentTree } from '../document-text/content-tree.js';
import { parseLegacyHtml } from '../document-text/legacy-html.js';
import { type ParsedLexDania, parseLexDania } from '../document-text/lex-dania.js';
import { parseAccession } from '../eli/identifier.js';
import type { EliMetadata } from '../eli/metadata.js';
import { xml } from '../eli/xml.js';
import { type RequestContext, sourceRevision } from '../retsinformation-http/source.js';
import { type WebsiteDocument, websiteDocument } from '../website/document.js';

type Entry = {
  revision: number;
  expiresAtMs: number;
  accession: string;
  parsed?: ParsedLexDania;
  tree?: ContentTree;
  website?: WebsiteDocument;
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

/** Leave time for the main result when an optional publisher endpoint stalls. */
export async function optionalRead<T>(
  request: RequestContext,
  read: (bounded: RequestContext) => Promise<T | null>,
  budgetMs = 10_000,
  stillRequired?: () => boolean,
): Promise<T | null> {
  request.signal.throwIfAborted();
  const deadlineAtMs = Math.min(Date.now() + budgetMs, request.deadlineAtMs - 500);
  const remainingMs = deadlineAtMs - Date.now();
  if (remainingMs <= 0) return null;
  const budget = new AbortController();
  const timer = setTimeout(() => {
    if (!stillRequired?.()) budget.abort();
  }, remainingMs);
  try {
    return await read({ signal: AbortSignal.any([request.signal, budget.signal]), deadlineAtMs });
  } catch (error) {
    if (
      !isOptionalDocumentFailure(error, request) &&
      !(budget.signal.aborted && error === budget.signal.reason)
    )
      throw error;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function loadXml(graph: EliMetadata, request: RequestContext) {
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
            ...(parsed.kind === 'lex_dania' && { tree: parsed.tree }),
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
  return { entry, notices };
}

/** The comparison reader uses XML alone. Both public readers need the same verified website row. */
export async function loadDocumentText(
  graph: EliMetadata,
  request: RequestContext,
  mode: 'xml' | 'outline' | 'history' | 'text',
): Promise<{
  parsed?: ParsedLexDania;
  tree?: ContentTree;
  website?: WebsiteDocument;
  notices: string[];
}> {
  const revision = sourceRevision();
  const path = graph.document.eli_path;
  // Until XML supplies a body the website is the text reader's only fallback.
  let needsHtml = mode === 'text';
  const [{ entry, notices }, row] = await Promise.all([
    loadXml(graph, request).then((result) => {
      if (result.entry?.tree) needsHtml = false;
      return result;
    }),
    mode === 'xml'
      ? undefined
      : readWebsiteDocument(graph, request, () => mode === 'history' || needsHtml),
  ]);
  request.signal.throwIfAborted();
  const parsed = entry?.parsed;
  const website = row ? verifiedWebsite(graph, parsed, row, revision) : undefined;
  const source = { ...(parsed && { parsed }), ...(website && { website }), notices };
  if (entry?.tree && (mode === 'text' || parsed?.kind === 'lex_dania')) {
    return { ...source, tree: entry.tree, notices: [...new Set([...notices, ...entry.notices])] };
  }
  if (mode !== 'text') return source;
  if (website?.documentHtml) {
    const current = matchingEntry(graph);
    if (current?.tree) {
      return {
        ...source,
        tree: current.tree,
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
      const { documentHtml: _html, ...websiteMetadata } = website;
      if (
        graph.document.accession &&
        graph.document.accession === websiteMetadata.accessionNumber &&
        revision === sourceRevision()
      ) {
        remember(path, {
          revision,
          expiresAtMs: Date.now() + cacheLifetimeMs,
          accession: websiteMetadata.accessionNumber,
          ...(parsed && { parsed }),
          tree,
          ...(websiteMetadata.editorialNotes && { website: parsed ? websiteMetadata : website }),
          notices,
        });
      }
      return { ...source, tree };
    }
  }
  notices.push('Retsinformation did not provide readable website text for the selected document.');
  return source;
}

function readWebsiteDocument(
  graph: EliMetadata,
  request: RequestContext,
  needsContent: () => boolean,
) {
  return (
    matchingEntry(graph)?.website ??
    optionalRead(
      request,
      (bounded) => websiteDocument(graph, request, bounded),
      10_000,
      needsContent,
    )
  );
}

/** Scoped outlines validate their selector before requesting any website data. */
export async function outlineWebsite(
  graph: EliMetadata,
  parsed: ParsedLexDania | undefined,
  request: RequestContext,
  history: boolean,
) {
  const revision = sourceRevision();
  const row = await readWebsiteDocument(graph, request, () => history);
  request.signal.throwIfAborted();
  return row ? verifiedWebsite(graph, parsed, row, revision) : undefined;
}

function verifiedWebsite(
  graph: EliMetadata,
  parsed: ParsedLexDania | undefined,
  row: WebsiteDocument,
  revision: number,
) {
  const xmlId = parsed?.metadata.website_id;
  if (
    (parsed?.metadata.accession && parsed.metadata.accession !== row.accessionNumber) ||
    (xmlId && xmlId > 0 && xmlId !== row.id)
  )
    return;
  if (revision === sourceRevision() && graph.document.accession && row.editorialNotes) {
    const entry = matchingEntry(graph);
    if (!entry) {
      // XML may recover on the next call. Keep the independently verified website result.
      remember(graph.document.eli_path, {
        accession: row.accessionNumber,
        revision,
        expiresAtMs: Date.now() + cacheLifetimeMs,
        website: row,
        notices: [],
      });
    } else if (entry.tree && entry.parsed) {
      const { documentHtml: _html, ...metadata } = row;
      entry.website = metadata;
    } else entry.website = row;
  }
  return row;
}
