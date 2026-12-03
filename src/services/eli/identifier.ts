/**
 * @fileoverview Retsinformation identifier grammar and canonicalization.
 * @module services/eli/identifier
 */

import { calendarDate, parseCitationDate } from './calendar.js';
import type { Eli } from './document-summary.js';

/** Fixed public origin used for verified canonical ELI URLs. */
export const eliOrigin = 'https://www.retsinformation.dk';

const accessionPattern = /^(?:[A-Z]\d{11}|\d{5}[A-Z0-9][A-Z](?:\d{5}|[A-Z]\d{4}))$/i;
const legalPath =
  /^(\/eli\/(?:fob\/\d{4}\/0*[1-9]\d*|(?:lta|ltb|ltc|mt|retsinfo)\/\d{4}\/[1-9]\d*))(?=$|[/.])/i;
const accessionPath = /^(\/eli\/(ft|accn)\/([A-Z0-9]+))(?=$|[/.])/i;
const datedPath =
  /^(\/eli\/regel\/(lov|lbk|bek|cir|and)\/(\d{4})\/(\d{2})\/(\d{2})\/([1-9]\d*))(?=$|[/.])/i;
const suffix = /^(?:\/dan)?(?:[./](?:xml|html|pdf|json))?$/i;
const abbreviatedType =
  /^(lovbekendtgørelse|bekendtgørelse|cirkulære|anordning|lov|lbk|bek|cir|and)\.?(?=\s|$)/iu;
const aliases = new Map([
  ['lovbekendtgørelse', 'lbk'],
  ['bekendtgørelse', 'bek'],
  ['cirkulære', 'cir'],
  ['anordning', 'and'],
]);
const families = {
  lov: ['LOVH', 'LOVC', 'LBKH'],
  lbk: ['LBKH'],
  bek: ['BEKH', 'BEKI', 'BEKC'],
  cir: ['CIR1H', 'CIRH', 'CIR1C', 'CIRC'],
  and: ['ANDH', 'ANDC', 'ANDI'],
};
type Family = keyof typeof families;

/** Parsed document identifier, with the evidence expected from an alias response. */
export type Identifier =
  | { kind: 'canonical'; path: string; eli: Eli }
  | { kind: 'accession'; path: string; accession: string }
  | { kind: 'dated'; path: string; date: string; number: string; typeCodes: readonly string[] }
  | { kind: 'title'; title: string };

function isFamily(candidate: string): candidate is Family {
  return Object.hasOwn(families, candidate);
}

/** Normalizes a verified accession without making a source request. */
export function parseAccession(input: string): string | null {
  return accessionPattern.test(input) ? input.toUpperCase() : null;
}

function parsePath(input: string): string | null {
  if (input.startsWith('/')) return input;
  return /^(?:https?:\/\/)?(?:www\.)?retsinformation\.dk(\/eli\/.+)$/i.exec(input)?.[1] ?? null;
}

function isComplete(path: string, prefix: string): boolean {
  return suffix.test(path.slice(prefix.length));
}

/** Returns the canonical identity for recognized paths or links, including format links. */
export function parseEli(input: string): Eli | null {
  const path = parsePath(input);
  if (!path) return null;
  const legal = legalPath.exec(path)?.[1];
  let canonical: string;
  if (legal && isComplete(path, legal)) {
    canonical = legal.toLowerCase();
  } else {
    const match = accessionPath.exec(path);
    if (!match?.[1] || match[2]?.toLowerCase() !== 'ft' || !match[3] || !isComplete(path, match[1]))
      return null;
    const accession = parseAccession(match[3]);
    if (!accession || !/^\d/.test(accession)) return null;
    canonical = `/eli/ft/${accession}`;
  }
  return { eli_path: canonical, eli_uri: eliOrigin + canonical };
}

function datedIdentifier(family: Family, date: string, number: string): Identifier {
  return {
    kind: 'dated',
    path: `/eli/regel/${family}/${date.replaceAll('-', '/')}/${number}`,
    date,
    number,
    typeCodes: families[family],
  };
}

/** Retsinformation routes years 1600–2199 to year-bearing ELI metadata endpoints. */
export function isRoutedIdentifier(identifier: Exclude<Identifier, { kind: 'title' }>): boolean {
  if (identifier.kind === 'accession') return true;
  if (identifier.kind === 'canonical' && identifier.path.startsWith('/eli/ft/')) return true;
  const year = Number(
    identifier.kind === 'dated' ? identifier.date.slice(0, 4) : identifier.path.split('/')[3],
  );
  return year >= 1600 && year <= 2199;
}

/** Parses a supported explicit identifier or exact popular title; malformed explicit input returns null. */
export function parseIdentifier(input: string): Identifier | null {
  const value = input.trim();
  const eli = parseEli(value);
  if (eli) return { kind: 'canonical', path: eli.eli_path, eli };
  const path = parsePath(value);
  if (path) {
    const alias = accessionPath.exec(path);
    if (
      alias?.[1] &&
      alias[2]?.toLowerCase() === 'accn' &&
      alias[3] &&
      isComplete(path, alias[1])
    ) {
      const accession = parseAccession(alias[3]);
      return accession ? { kind: 'accession', path: `/eli/accn/${accession}`, accession } : null;
    }
    const match = datedPath.exec(path);
    if (
      !match?.[1] ||
      !match[2] ||
      !match[3] ||
      !match[4] ||
      !match[5] ||
      !match[6] ||
      !isComplete(path, match[1])
    )
      return null;
    const family = match[2].toLowerCase();
    const date = calendarDate(match[3], match[4], match[5]);
    return date && isFamily(family) ? datedIdentifier(family, date, match[6]) : null;
  }
  const accession = parseAccession(value);
  if (accession) return { kind: 'accession', path: `/eli/accn/${accession}`, accession };
  const type = abbreviatedType.exec(value);
  if (type?.[0] && type[1]) {
    const tail = value.slice(type[0].length).trim();
    if (/^(?:nr\.?(?=\s|[0-9]|$)|\d)/i.test(tail)) {
      const citation = /^(?:nr\.?\s*)?([1-9]\d*)\s+af\s+(.+)$/i.exec(tail);
      if (!citation?.[1] || !citation[2]) return null;
      const date = parseCitationDate(citation[2]);
      const word = type[1].toLowerCase();
      const family = aliases.get(word) ?? word;
      return date && isFamily(family) ? datedIdentifier(family, date, citation[1]) : null;
    }
  }
  if (
    !value ||
    /§|:\/\/|^(?:www\.|retsinformation\.dk\b|eli\/|[^\s/]+\/eli\/|[a-z][a-z0-9+.-]*:|[a-z]\d{8,}|\d{5}[a-z0-9][a-z]\d|\d+(?=\s*\/))|\bnr\.?\s*\d+\s+af\b/iu.test(
      value,
    )
  )
    return null;
  return { kind: 'title', title: value };
}
