/**
 * @fileoverview Verify website number searches against the cited type, year and session.
 * @module services/eli/number-search
 */
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { documentTypeByCode } from '../reference/document-types.js';
import type { RequestContext } from '../retsinformation-http/source.js';
import { maxSearchPageSize, search, searchWindowSize } from '../website/search.js';
import { type DocumentSummary, documentSummarySchema } from './document-summary.js';
import { type NumberedIdentifier, parseIdentifier } from './identifier.js';

function incomplete() {
  return serviceUnavailable(
    'Retsinformation could not verify the complete set of numbered documents.',
    {
      reason: 'source_unavailable',
      retryable: false,
    },
  );
}

/** A parliamentary session can start in a different year from the signing date. */
export function matchesNumber(id: NumberedIdentifier, document: DocumentSummary): boolean {
  if (!document.type?.code) throw incomplete();
  if (!id.typeCodes.includes(document.type.code.toUpperCase())) return false;
  if (id.kind === 'bill') {
    const bill = document.short_name ? parseIdentifier(document.short_name) : null;
    if (bill?.kind !== 'bill' || !bill.session) throw incomplete();
    return (
      document.eli_path.startsWith('/eli/ft/') &&
      bill.year === id.year &&
      bill.number === id.number &&
      (!id.session || bill.session === id.session)
    );
  }
  const [, , medium, year, number] = document.eli_path.split('/');
  return medium !== 'fob' && year === id.year && number === id.number;
}

/** Search historical and current records together, filtering all pages before judging uniqueness. */
export async function numberSearch(id: NumberedIdentifier, request: RequestContext) {
  // dnr ignores a lettered value entirely. Split bills share the numeric search with their parent.
  const query = new URLSearchParams({
    dnr: id.number.replace(/ [A-Z]$/, ''),
    yl: id.year,
    yh: id.year,
  });
  for (const code of id.typeCodes) {
    const type = documentTypeByCode(code);
    if (!type) throw new Error('Missing document type for numbered citation.');
    query.append('dt', String(type.id));
  }
  const candidates = new Map<string, DocumentSummary>();
  let total: number | undefined;
  for (let page = 0; ; page++) {
    request.signal.throwIfAborted();
    const result = await search(query, page, maxSearchPageSize, request);
    total ??= result.total;
    if (result.total !== total || total > searchWindowSize) throw incomplete();
    for (const row of result.documents) {
      if (matchesNumber(id, row)) candidates.set(row.eli_path, documentSummarySchema.parse(row));
    }
    if (page + 1 >= result.pageCount) return [...candidates.values()];
  }
}
