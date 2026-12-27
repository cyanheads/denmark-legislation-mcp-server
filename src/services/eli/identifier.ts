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
const aliasPath =
  /^(\/eli\/((?:regel|afgoerelse)\/[a-z0-9]+)\/(\d{4})\/(\d{1,2})\/(\d{1,2})\/([1-9]\d*))(?=$|[/.])/i;
const suffix = /^(?:\/dan)?(?:[./](?:xml|html|pdf|json))?$/i;
const typeWord = /^([\p{L}\d]+)\.?(?=\s|$)/u;
const citationStart = /^(?:nr\.?(?=\s|[0-9]|$)|\d)/i;
const datedCitation = /^(?:nr\.?\s*)?([1-9]\d*)\s+af\s+(\S.*)$/i;
const numberedCitation = /^(?:nr\.?\s*)?([1-9]\d*)(?:\s*\/\s*|\s+(?:af|fra)\s+)(\d{4})$/i;
const billSession = /^(\d{4})\s*\/\s*([1-9]\d*)\s+LSF\s+([1-9]\d*)(?:\s*([a-z]))?$/i;
const billSpan = /^L\s*([1-9]\d*)(?:\s*([a-z]))?\s*\(\s*(\d{4})\s*\p{Dash}\s*(\d{2}|\d{4})\s*\)$/iu;

function billNumber(digits: string, letter: string | undefined) {
  return letter ? [digits, letter.toUpperCase()].join(' ') : digits;
}
const ombudsmanCitation = /^(?:nr\.?\s*)?(\d{4})\.(0*[1-9]\d*)$/i;

/**
 * Alias routes `/eli/{classification}/{type}/{year}/{month}/{day}/{number}` with the ELI type codes
 * each may return. The publisher's meta-types cover several codes; every other route names one.
 * Rule types route only under `regel` and decisions only under `afgoerelse`.
 */
const aliasRoutes = new Map<string, readonly string[]>([
  ['regel/lov', ['LOVH', 'LOVC', 'LBKH']],
  ['regel/lbk', ['LBKH']],
  ['regel/bek', ['BEKH', 'BEKI', 'BEKC']],
  ['regel/cir', ['CIR1H', 'CIRH', 'CIR1C', 'CIRC']],
  ['regel/and', ['ANDH', 'ANDC', 'ANDI']],
  ...[
    'lovh',
    'lovc',
    'lbkh',
    'bekh',
    'bekc',
    'beki',
    'andh',
    'andc',
    'andi',
    'cirh',
    'cir1h',
    'circ',
    'cir1c',
    'angi',
    'abk',
    'abr',
    'vej',
    'skr',
    'cis',
    'bki',
    'fin',
    'ltb',
    'dskh',
  ].map((code) => [`regel/${code}`, [code.toUpperCase()]] as const),
  ...['ken', 'afg', 'udt', 'dom'].map(
    (code) => [`afgoerelse/${code}`, [code.toUpperCase()]] as const,
  ),
]);

/** Citation type words, including the publisher's short-name prefixes, by alias route. */
const citationRoutes = new Map([
  ['lov', 'regel/lov'],
  ['lbk', 'regel/lbk'],
  ['lovbekendtgørelse', 'regel/lbk'],
  ['bek', 'regel/bek'],
  ['bekendtgørelse', 'regel/bek'],
  ['cir', 'regel/cir'],
  ['cirkulære', 'regel/cir'],
  ['cir1h', 'regel/cir1h'],
  ['cir1æ', 'regel/cir1c'],
  ['and', 'regel/and'],
  ['anordning', 'regel/and'],
  ['abk', 'regel/abk'],
  ['anordningsbekendtgørelse', 'regel/abk'],
  ['ang', 'regel/angi'],
  ['åbr', 'regel/abr'],
  ['vej', 'regel/vej'],
  ['vejledning', 'regel/vej'],
  ['skr', 'regel/skr'],
  ['skrivelse', 'regel/skr'],
  ['cis', 'regel/cis'],
  ['cirkulæreskrivelse', 'regel/cis'],
  ['bki', 'regel/bki'],
  ['fin', 'regel/fin'],
  ['ltb', 'regel/ltb'],
  ['dsk', 'regel/dskh'],
  ['ken', 'afgoerelse/ken'],
  ['afg', 'afgoerelse/afg'],
  ['udt', 'afgoerelse/udt'],
  ['dom', 'afgoerelse/dom'],
]);

/** Ombudsman short-name prefixes share `/eli/fob/{year}/{number}`; only the type code tells them apart. */
const ombudsmanTypes = new Map([
  ['fou', ['FOUH', 'FOUC']],
  ['isp', ['ISPH', 'ISPC']],
  ['edp', ['EDPH', 'EDPC']],
]);

/** Website number searches use the parliamentary year for bills and the ELI year otherwise. */
export type NumberedIdentifier = {
  kind: 'numbered' | 'bill';
  number: string;
  year: string;
  typeCodes: readonly string[];
  session?: string;
};

/** Parsed document identifier, with the evidence expected from an alias response. */
export type Identifier =
  | NumberedIdentifier
  | { kind: 'canonical'; path: string; eli: Eli }
  | { kind: 'accession'; path: string; accession: string }
  | { kind: 'dated'; path: string; date: string; number: string; typeCodes: readonly string[] }
  | { kind: 'ombudsman'; path: string; typeCodes: readonly string[] }
  | { kind: 'title'; title: string };

/** An identifier that names a source path rather than a popular title. */
export type ExplicitIdentifier = Extract<Identifier, { path: string }>;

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

function datedIdentifier(route: string, date: string | null, number: string): Identifier | null {
  const typeCodes = aliasRoutes.get(route);
  if (!date || !typeCodes) return null;
  return {
    kind: 'dated',
    path: `/eli/${route}/${date.replaceAll('-', '/')}/${number}`,
    date,
    number,
    typeCodes,
  };
}

/** Retsinformation routes years 1600–2199 to year-bearing ELI metadata endpoints. */
export function isRoutedIdentifier(identifier: ExplicitIdentifier | NumberedIdentifier): boolean {
  if (identifier.kind === 'accession') return true;
  if (identifier.kind === 'canonical' && identifier.path.startsWith('/eli/ft/')) return true;
  const year = Number(
    'year' in identifier
      ? identifier.year
      : identifier.kind === 'dated'
        ? identifier.date.slice(0, 4)
        : identifier.path.split('/')[3],
  );
  return year >= 1600 && year <= 2199;
}

/**
 * Parses a supported explicit identifier or exact popular title; malformed explicit input returns null.
 * Input is NFC-normalized first, so a decomposed `Å` (A + U+030A) reads as the `ÅBR` type word.
 */
export function parseIdentifier(input: string): Identifier | null {
  // Only caller input may omit the leading slash. Publisher links go through parseEli directly.
  const value = input
    .normalize('NFC')
    .trim()
    .replace(/^eli\//i, '/eli/');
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
    const match = aliasPath.exec(path);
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
    const date = calendarDate(match[3], match[4], match[5]);
    return datedIdentifier(match[2].toLowerCase(), date, match[6]);
  }
  const accession = parseAccession(value);
  if (accession) return { kind: 'accession', path: `/eli/accn/${accession}`, accession };
  const bill = billSession.exec(value);
  if (bill?.[1] && bill[2] && bill[3])
    return {
      kind: 'bill',
      year: bill[1],
      session: bill[2],
      number: billNumber(bill[3], bill[4]),
      typeCodes: ['LSFL'],
    };
  const span = billSpan.exec(value);
  if (span?.[1] && span[3] && span[4]) {
    const end = String(Number(span[3]) + 1).padStart(4, '0');
    if (span[4] !== end && span[4] !== end.slice(-2)) return null;
    return {
      kind: 'bill',
      year: span[3],
      number: billNumber(span[1], span[2]),
      typeCodes: ['LSFL'],
    };
  }
  if (/^L(?:SF)?(?:$|\s*(?:\d|\(|nr\b))/i.test(value)) return null;
  const type = typeWord.exec(value);
  if (type?.[1]) {
    const tail = value.slice(type[0].length).trim();
    const word = type[1].toLowerCase();
    const route = citationRoutes.get(word);
    if (route && citationStart.test(tail)) {
      const numbered = numberedCitation.exec(tail);
      // The dated LOV alias includes consolidations, but number searches distinguish LBK.
      const typeCodes = route === 'regel/lov' ? ['LOVH', 'LOVC'] : aliasRoutes.get(route);
      if (numbered?.[1] && numbered[2] && typeCodes)
        return { kind: 'numbered', number: numbered[1], year: numbered[2], typeCodes };
      const citation = datedCitation.exec(tail);
      if (!citation?.[1] || !citation[2]) return null;
      return datedIdentifier(route, parseCitationDate(citation[2]), citation[1]);
    }
    const typeCodes = ombudsmanTypes.get(word);
    if (typeCodes && citationStart.test(tail)) {
      const citation = ombudsmanCitation.exec(tail);
      if (!citation?.[1] || !citation[2]) return null;
      return { kind: 'ombudsman', path: `/eli/fob/${citation[1]}/${citation[2]}`, typeCodes };
    }
  }
  if (
    !value ||
    /§|:\/\/|^(?:www\.|retsinformation\.dk\b|[^\s/]+\/eli\/|[a-z][a-z0-9+.-]*:|[a-z]\d{8,}|\d{5}[a-z0-9][a-z]\d|\d+(?=\s*\/))|\bnr\.?\s*\d+\s+af\b/iu.test(
      value,
    )
  )
    return null;
  return { kind: 'title', title: value };
}
