/**
 * @fileoverview Exact date-window pagination over the website's lower-bound-only date filter.
 * @module services/changes/publications
 */
import { conflict, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { RequestContext } from '../retsinformation-http/source.js';
import { search, searchWindowSize } from '../website/search.js';
import { shiftDay } from './change-feed.js';

export async function publications(
  from: string,
  to: string,
  filters: URLSearchParams,
  offset: number,
  limit: number,
  request: RequestContext,
) {
  function read(date: string, page: number, size: number) {
    const query = new URLSearchParams(filters);
    query.set('dl', `${date}T00:00:00`);
    query.set('d', 'true');
    query.set('o', '80');
    return search(query, page, size, request);
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const [lower, upper] = await Promise.all([read(from, 0, 1), read(shiftDay(to, 1), 0, 1)]);
    const total = lower.total - upper.total;
    if (total < 0) continue;
    const count = Math.max(0, Math.min(limit, total - offset));
    if (!count) return { total, items: [] };
    // Read the equivalent slice in ascending order. A date lower bound keeps historical windows reachable.
    const firstIndex = total - offset - count;
    let anchor = from;
    let anchorTotal = lower.total;
    let relative = firstIndex;
    if (relative + count > searchWindowSize) {
      let low = Date.parse(from) / 86_400_000;
      let high = Date.parse(to) / 86_400_000;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        const date = new Date(mid * 86_400_000).toISOString().slice(0, 10);
        const currentTotal = (await read(date, 0, 1)).total;
        if (lower.total - currentTotal <= firstIndex) {
          low = mid;
          anchor = date;
          anchorTotal = currentTotal;
        } else high = mid - 1;
      }
      relative = firstIndex - (lower.total - anchorTotal);
      if (relative + count > searchWindowSize)
        throw serviceUnavailable(
          'Retsinformation cannot page this deeply within one publication date. Narrow the ministry, classification, document types or medium.',
          { reason: 'source_unavailable', retryable: false },
        );
    }
    const page = Math.floor(relative / 100);
    const first = await read(anchor, page, 100);
    const second = (relative % 100) + count > 100 ? await read(anchor, page + 1, 100) : undefined;
    if (first.total !== anchorTotal || (second && second.total !== anchorTotal)) continue;
    const rows = [...first.documents, ...(second?.documents ?? [])]
      .slice(relative % 100, (relative % 100) + count)
      .reverse()
      .filter((row): row is typeof row & { published_on: string } =>
        Boolean(row.published_on && row.published_on >= from && row.published_on <= to),
      );
    if (rows.length !== count || new Set(rows.map((row) => row.eli_path)).size !== count) continue;
    const items = rows.map((row) => ({
      eli_path: row.eli_path,
      eli_uri: row.eli_uri,
      title: row.title,
      short_name: row.short_name,
      type: row.type,
      ministry: row.ministry,
      medium: row.eli_path.split('/')[2],
      reason: 'published',
      date: row.published_on,
    }));
    return { items, total };
  }
  throw conflict('Publication counts changed while the page was being read.', {
    reason: 'window_changed',
  });
}
