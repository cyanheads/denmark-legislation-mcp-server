/**
 * @fileoverview Read source-reported document changes and their coverage.
 * @module services/changes/change-feed
 */
import { z } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { XMLParser } from 'fast-xml-parser';
import { SyntaxValidator } from 'fast-xml-validator';
import { documentTypeSchema } from '../eli/document-summary.js';
import { parseEli } from '../eli/identifier.js';
import {
  invalidateSource,
  type RequestContext,
  readJson,
  readText,
} from '../retsinformation-http/source.js';
import { evictSearchId } from '../website/search.js';

export const changeItemSchema = z
  .object({
    eli_path: z.string().optional().describe('Canonical ELI path, when supplied by the source.'),
    eli_uri: z.string().optional().describe('Canonical document URL.'),
    accession: z.string().optional().describe('Harvest service accession identifier.'),
    title: z.string().optional().describe('Document title from the source.'),
    short_name: z.string().optional().describe('Short Danish citation.'),
    type: documentTypeSchema.optional().describe('Type fields known for this document.'),
    ministry: z.string().optional().describe('Publishing ministry as recorded by Retsinformation.'),
    medium: z.string().optional().describe('Canonical ELI publication medium code.'),
    reason: z.string().describe('Publication or exact upstream change reason.'),
    date: z.iso.date().describe('Date interpreted according to coverage.date_basis.'),
  })
  .describe('One publication or source-recorded change.');
type Item = z.infer<typeof changeItemSchema>;

const feedEntry = z.object({
  id: z.string(),
  title: z.union([z.string(), z.object({ '#text': z.string() })]),
  link: z.object({ '@_href': z.string() }),
  reasonForChange: z.string().min(1),
  changeDate: z.iso.date(),
});
const atomEnvelope = z.object({ feed: z.object({ entry: z.array(feedEntry).default([]) }) });
const atomParser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  isArray: (_name, path) => path === 'feed.entry',
});
const harvestRows = z.array(
  z.object({
    accessionsnummer: z.string().nullish(),
    changeDate: z.iso.date(),
    reasonForChange: z.string(),
    href: z.string().nullish(),
    documentType: z.object({ shortName: z.string().nullish(), id: z.number().int() }).nullish(),
  }),
);
const dayMs = 86_400_000;
const copenhagen = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Copenhagen',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const daily = new Map<string, Item[]>();
type Snapshot = {
  items: Item[];
  fetched: number;
  earliest?: string | undefined;
  latest?: string | undefined;
};
let snapshot: Snapshot | undefined;

/** Shift an ISO calendar date without applying local-machine DST rules. */
export function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}
export function copenhagenNow(): { date: string; time: string } {
  const formatted = copenhagen.format(new Date());
  return { date: formatted.slice(0, 10), time: formatted.slice(11, 16) };
}

function malformed(message: string, cause?: unknown) {
  return serviceUnavailable(message, { reason: 'source_unavailable', retryable: false }, { cause });
}

async function atom(request: RequestContext): Promise<Snapshot> {
  if (snapshot && Date.now() - snapshot.fetched < 2 * 60 * 60 * 1000) return snapshot;
  const xml = await readText('/eli/eli-update-feed.atom', request, 'atom');
  if (!xml || /<!DOCTYPE/i.test(xml))
    throw malformed('The change feed is unavailable or has an unsupported XML declaration.');
  const prior = snapshot;
  const fetched = Date.now();
  let raw: unknown;
  try {
    SyntaxValidator.validate(xml, { multipleRoots: false });
    raw = atomParser.parse(xml);
  } catch (error) {
    throw malformed('Retsinformation returned malformed Atom XML.', error);
  }
  const parsed = atomEnvelope.safeParse(raw);
  if (!parsed.success)
    throw malformed('Retsinformation returned an unrecognized change feed.', parsed.error);
  const items = parsed.data.feed.entry
    .map((entry): Item => {
      const eli = parseEli(entry.link['@_href']);
      if (!eli || parseEli(entry.id)?.eli_path !== eli.eli_path)
        throw malformed('A change-feed entry has inconsistent document identifiers.');
      return {
        ...eli,
        medium: eli.eli_path.split('/')[2],
        title: typeof entry.title === 'string' ? entry.title : entry.title['#text'],
        reason: entry.reasonForChange,
        date: entry.changeDate,
      };
    })
    .sort(
      (a, b) => b.date.localeCompare(a.date) || (a.eli_path ?? '').localeCompare(b.eli_path ?? ''),
    );
  if (prior) {
    const stamps = new Map(
      prior.items.map((item) => [item.eli_path, `${item.date}/${item.reason}`]),
    );
    let changed = false;
    for (const item of items) {
      if (item.eli_path && stamps.get(item.eli_path) !== `${item.date}/${item.reason}`) {
        changed = true;
        evictSearchId(item.eli_path);
      }
    }
    if (changed) invalidateSource();
  }
  snapshot = {
    items,
    fetched,
    ...(items.at(-1) ? { earliest: items.at(-1)?.date, latest: items[0]?.date } : {}),
  };
  return snapshot;
}

async function harvestDay(date: string, request: RequestContext): Promise<Item[]> {
  const cached = daily.get(date);
  if (cached) return cached;
  const rows = harvestRows.safeParse(
    await readJson(`/v1/Documents?date=${date}`, request, 'harvest'),
  );
  if (!rows.success)
    throw malformed('Retsinformation returned an unrecognized harvest window.', rows.error);
  const items = rows.data.map((row): Item => {
    if (row.changeDate !== date)
      throw malformed('The harvest service returned a different date window.');
    const eli = row.href ? parseEli(row.href) : null;
    return {
      ...eli,
      ...(eli ? { medium: eli.eli_path.split('/')[2] } : {}),
      ...(row.accessionsnummer ? { accession: row.accessionsnummer } : {}),
      ...(row.documentType
        ? {
            type: {
              id: row.documentType.id,
              ...(row.documentType.shortName ? { name: row.documentType.shortName } : {}),
            },
          }
        : {}),
      reason: row.reasonForChange,
      date,
    };
  });
  if (date < copenhagenNow().date) daily.set(date, items);
  for (const day of daily.keys()) if (day < shiftDay(copenhagenNow().date, -10)) daily.delete(day);
  return items;
}

export const coverageSchema = z
  .object({
    source: z
      .enum(['website_search', 'eli_atom', 'daily_harvest'])
      .describe('Source used for the returned total.'),
    completeness: z
      .enum(['exact', 'partial'])
      .describe('Whether the requested window is fully covered under the stated date basis.'),
    date_basis: z
      .enum(['publication_date', 'latest_change_date', 'harvest_window_end'])
      .describe('Meaning of each returned date.'),
    available_from: z.iso.date().optional().describe('Earliest available source date.'),
    available_to: z.iso.date().optional().describe('Latest available source date.'),
    covered_dates: z
      .array(z.iso.date().describe('One fetched daily window.'))
      .optional()
      .describe('Harvest dates successfully read.'),
    notes: z
      .array(z.string().describe('One coverage qualification.'))
      .describe('Limitations of the source and date window.'),
  })
  .describe('Coverage of these dates, independent of the exact total over matching source rows.');

/** Filter one latest-change snapshot, falling back to eligible 03:00-ending harvest windows. */
export async function changedItems(
  from: string,
  to: string,
  medium: string | undefined,
  reasons: readonly string[],
  request: RequestContext,
): Promise<{ items: Item[]; coverage: z.infer<typeof coverageSchema> }> {
  const accepts = (row: Item) =>
    row.date >= from &&
    row.date <= to &&
    reasons.includes(row.reason) &&
    (!medium || row.medium === medium);
  try {
    const data = await atom(request);
    const exact = Boolean(
      data.earliest && from >= data.earliest && data.latest && to <= data.latest,
    );
    const notes = ['The Atom feed retains only the latest change to each document.'];
    if (!exact)
      notes.push(
        `Available entry dates: ${data.earliest ?? 'unknown'} through ${data.latest ?? 'unknown'}. Use kind published for earlier publications.`,
      );
    return {
      items: data.items.filter(accepts),
      coverage: {
        source: 'eli_atom',
        completeness: exact ? 'exact' : 'partial',
        date_basis: 'latest_change_date',
        available_from: data.earliest,
        available_to: data.latest,
        notes,
      },
    };
  } catch (error) {
    request.signal.throwIfAborted();
    if (
      !(error instanceof McpError) ||
      !['source_unavailable', 'source_rate_limited'].includes(String(error.data?.reason))
    )
      throw error;
    const now = copenhagenNow();
    const oldest = shiftDay(now.date, -10);
    const covered: string[] = [];
    const records = new Map<string, Item>();
    let lastError = error;
    for (let date = to; date >= from && date >= oldest; date = shiftDay(date, -1)) {
      if (
        !daily.has(date) &&
        (now.time < '03:00' ||
          now.time > '23:45' ||
          (covered.length > 0 && request.deadlineAtMs - Date.now() < 11_000))
      )
        continue;
      try {
        const rows = await harvestDay(date, request);
        covered.push(date);
        for (const [i, row] of rows.entries()) {
          const key = row.accession ?? row.eli_path ?? `${date}:${i}`;
          if (!records.has(key)) records.set(key, row);
        }
      } catch (failure) {
        request.signal.throwIfAborted();
        if (!(failure instanceof McpError)) throw failure;
        lastError = failure;
        break;
      }
    }
    if (!covered.length) throw lastError;
    const unknownMedia = medium ? [...records.values()].filter((row) => !row.medium).length : 0;
    const notes = [
      'Atom unavailable. Each covered harvest date ends at 03:00 Copenhagen time. Dates absent from covered_dates were unavailable.',
    ];
    if (unknownMedia)
      notes.push(
        `${unknownMedia} documents had no verified publication medium and are excluded from the filtered total.`,
      );
    return {
      items: [...records.values()].filter(accepts),
      coverage: {
        source: 'daily_harvest',
        completeness: 'partial',
        date_basis: 'harvest_window_end',
        covered_dates: covered,
        notes,
      },
    };
  }
}
