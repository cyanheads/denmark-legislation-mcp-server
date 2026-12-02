/**
 * @fileoverview Danish source and citation calendar validation.
 * @module services/eli/calendar
 */

import { z } from '@cyanheads/mcp-ts-core';

const isoDate = z.iso.date();
const months = [
  'januar',
  'februar',
  'marts',
  'april',
  'maj',
  'juni',
  'juli',
  'august',
  'september',
  'oktober',
  'november',
  'december',
];
const danishDatePatterns = {
  search: /^(\d{2})\/(\d{2})\/(\d{4})$/,
  references: /^(\d{2})-(\d{2})-(\d{4})$/,
  eli: /^(\d{2})-(\d{2})-(\d{4}) ((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/,
};

/** Constructs a zero-padded ISO calendar date, requiring a real date. */
export function calendarDate(year: string, month: string, day: string): string | null {
  const date = isoDate.safeParse([year, month.padStart(2, '0'), day.padStart(2, '0')].join('-'));
  return date.success ? date.data : null;
}

/** Parses an exact DD/MM/YYYY, DD-MM-YYYY or source-local DD-MM-YYYY HH:mm:ss date. */
export function parseDanishDate(
  value: string,
  form: keyof typeof danishDatePatterns,
): string | null {
  const match = danishDatePatterns[form].exec(value);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const date = calendarDate(match[3], match[2], match[1]);
  return date && match[4] ? `${date}T${match[4]}` : date;
}

/** Parses the signing date forms accepted in human-readable citations. */
export function parseCitationDate(value: string): string | null {
  const searchDate = parseDanishDate(value, 'search');
  if (searchDate) return searchDate;
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  if (dotted?.[1] && dotted[2] && dotted[3]) return calendarDate(dotted[3], dotted[2], dotted[1]);
  const written = /^(\d{1,2})\.?\s+([a-z]+)\s+(\d{4})$/i.exec(value);
  if (!written?.[1] || !written[2] || !written[3]) return null;
  const month = months.indexOf(written[2].toLowerCase()) + 1;
  return month ? calendarDate(written[3], String(month), written[1]) : null;
}
