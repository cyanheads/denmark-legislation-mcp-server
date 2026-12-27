/**
 * @fileoverview Search result parsing and verified website document IDs.
 * @module services/website/search
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { parseDanishDate } from '../eli/calendar.js';
import { documentSummarySchema } from '../eli/document-summary.js';
import { parseEli } from '../eli/identifier.js';
import { classificationById, documentTypeByCode } from '../reference/document-types.js';
import {
  type RequestContext,
  readAdvancedSearch,
  readJson,
} from '../retsinformation-http/source.js';
import type { advancedSearch } from './advanced-search.js';

type SearchQuery = URLSearchParams | ReturnType<typeof advancedSearch>;

const endpoint = '/api/documentsearch';
/** Retsinformation rejects pages whose exclusive end exceeds this row count. */
export const searchWindowSize = 10_000;
/** Largest page size exposed by the search tool; divides the result window exactly. */
export const maxSearchPageSize = 100;
const searchParams = new Set([
  't',
  'pttl',
  'dt',
  'ce',
  'yl',
  'yh',
  'dl',
  'h',
  'o',
  'd',
  'dnr',
  'ppm',
  'r',
]);
const optionalText = z.string().nullish();
const rowSchema = z.object({
  id: z.int().positive(),
  retsinfoLink: z.string().min(1),
  shortName: optionalText,
  title: optionalText,
  popularTitle: optionalText,
  ressortName: optionalText,
  documentType: optionalText,
  documentTypeEliCode: optionalText,
  retsinfoKlassifikationId: z.int().nullish(),
  isHistoryFlag: z.boolean().nullish(),
  offentliggoerelsesDato: optionalText,
  score: z.number().nullish(),
});
const envelopeSchema = z.object({
  isError: z.boolean(),
  resultCount: z.int().nonnegative(),
  pageCount: z.int().nonnegative(),
  documents: z.array(rowSchema),
});
type SearchEnvelope = z.infer<typeof envelopeSchema>;

/** Shared search row, including an upstream relevance score when supplied. */
export const searchDocumentSchema = documentSummarySchema.extend({
  score: z.number().optional().describe('Relevance score reported by website search.'),
});

/** The normalized rows and source counts for one website search page. */
export type SearchPage = {
  documents: z.infer<typeof searchDocumentSchema>[];
  total: number;
  pageCount: number;
};

const ids = new Map<string, { id: number; expiresAtMs: number }>();
const maxCachedIds = 2048;
const idTtlMs = 900_000;

/** Read a recent website internal ID learned from a verified search result. */
export function cachedSearchId(eliPath: string): number | undefined {
  const entry = ids.get(eliPath);
  if (!entry) return undefined;
  ids.delete(eliPath);
  if (entry.expiresAtMs <= Date.now()) return undefined;
  ids.set(eliPath, entry);
  return entry.id;
}

/** Forget an internal ID when the publisher reports a change to the document. */
export function evictSearchId(eliPath: string): void {
  ids.delete(eliPath);
}

/** Remember the numeric ID from a document whose canonical identity was verified. */
export function rememberWebsiteId(path: string, id: number): void {
  ids.delete(path);
  ids.set(path, { id, expiresAtMs: Date.now() + idTtlMs });
  if (ids.size > maxCachedIds) {
    const oldest = ids.keys().next();
    if (!oldest.done) ids.delete(oldest.value);
  }
}

function unavailable(message: string) {
  return serviceUnavailable(message, { reason: 'source_unavailable' });
}

async function readPage(
  query: SearchQuery,
  page: number,
  limit: number,
  request: RequestContext,
): Promise<SearchEnvelope> {
  let raw: unknown;
  if (query instanceof URLSearchParams) {
    const params = new URLSearchParams(query);
    params.set('page', String(page));
    params.set('ps', String(limit));
    raw = await readJson(`${endpoint}?${params}`, request);
  } else {
    raw = await readAdvancedSearch(
      JSON.stringify({ ...query, pageNumber: page, pageSize: limit }),
      request,
    );
  }
  const result = envelopeSchema.safeParse(raw);
  if (!result.success) throw unavailable('Retsinformation returned a malformed search response.');
  return result.data;
}

function assertPage(result: SearchEnvelope, page: number, limit: number): void {
  if (result.isError)
    throw unavailable('Retsinformation could not return the requested search page.');
  const expectedRows =
    page >= result.pageCount ? 0 : Math.min(limit, result.resultCount - page * limit);
  if (
    result.pageCount !== Math.ceil(result.resultCount / limit) ||
    result.documents.length !== expectedRows
  ) {
    throw unavailable('Retsinformation search returned inconsistent pagination counts.');
  }
}

function normalizeDocument(row: z.infer<typeof rowSchema>): z.infer<typeof searchDocumentSchema> {
  const eli = parseEli(row.retsinfoLink);
  if (!eli) throw unavailable('Retsinformation search returned an invalid document ELI.');
  const date = row.offentliggoerelsesDato && parseDanishDate(row.offentliggoerelsesDato, 'search');
  if (row.offentliggoerelsesDato && !date) {
    throw unavailable('Retsinformation search returned an invalid publication date.');
  }
  const referenceType = row.documentTypeEliCode && documentTypeByCode(row.documentTypeEliCode);
  const type = {
    ...(referenceType && { id: referenceType.id }),
    ...(row.documentTypeEliCode && { code: row.documentTypeEliCode }),
    ...(row.documentType && { name: row.documentType }),
  };
  const classification =
    row.retsinfoKlassifikationId == null
      ? undefined
      : classificationById(row.retsinfoKlassifikationId);
  return {
    ...eli,
    ...(row.shortName && { short_name: row.shortName }),
    ...(row.title && { title: row.title }),
    ...(row.popularTitle && { popular_title: row.popularTitle }),
    ...(row.ressortName && { ministry: row.ressortName }),
    ...((row.documentType || row.documentTypeEliCode) && { type }),
    ...(classification && { classification }),
    ...(date && { published_on: date }),
    ...(row.isHistoryFlag != null && { current_text: !row.isHistoryFlag }),
    ...(row.score != null && { score: row.score }),
  };
}

/** Read one validated upstream page; repeated dt parameters retain their order. */
export async function search(
  query: SearchQuery,
  page: number,
  limit: number,
  request: RequestContext,
): Promise<SearchPage> {
  if (query instanceof URLSearchParams) {
    for (const key of query.keys()) {
      if (!searchParams.has(key))
        throw new Error('Unsupported internal Retsinformation search parameter.');
    }
  }
  const offset = page * limit;
  // A partial last page is a suffix of the final 100-row upstream page.
  const crossesWindow = offset < searchWindowSize && offset + limit > searchWindowSize;
  const sourceLimit = crossesWindow ? maxSearchPageSize : limit;
  const sourcePage = crossesWindow ? searchWindowSize / sourceLimit - 1 : page;
  const result = await readPage(query, sourcePage, sourceLimit, request);
  if (result.isError && page > 0) {
    // Large page numbers can trigger an upstream error even beyond the last page.
    const count = await readPage(query, 0, 1, request);
    assertPage(count, 0, 1);
    const pageCount = Math.ceil(count.resultCount / limit);
    if (page >= pageCount) return { documents: [], total: count.resultCount, pageCount };
  }
  assertPage(result, sourcePage, sourceLimit);
  const documents = crossesWindow
    ? result.documents.slice(offset - sourcePage * sourceLimit)
    : result.documents;
  const rows = documents.map((row) => ({ document: normalizeDocument(row), id: row.id }));
  for (const { document, id } of rows) rememberWebsiteId(document.eli_path, id);
  return {
    documents: rows.map(({ document }) => document),
    total: result.resultCount,
    pageCount: Math.ceil(result.resultCount / limit),
  };
}
