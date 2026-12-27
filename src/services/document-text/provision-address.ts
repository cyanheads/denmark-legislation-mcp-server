/**
 * @fileoverview Parse and normalize Danish provision addresses.
 * @module services/document-text/provision-address
 */

/**
 * The components in an address, in source hierarchy order. Each `id` is the source `localId`
 * form: lowercase, no whitespace (`21b`, `3a`, `a`, `iv`, `166-167`, `745-745b`).
 */
export type ProvisionAddress =
  | { kind: 'chapter'; id: string }
  | { kind: 'annex'; id: string }
  | {
      kind: 'provision';
      id: string;
      subsection?: string;
      number?: string;
      letter?: string;
      sentence?: string;
    }
  | { kind: 'pair'; id: string }
  | { kind: 'range'; id: string };

// Matching stays linear in the address length; the cost suite in provision-address.test.ts guards it.
const sectionPattern =
  /^§\s*(\d+)(?:\s*(\p{L}))?(?:[\s,]+stk\.?\s*([1-9]\d*))?(?:[\s,]+nr\.?\s*([1-9]\d*)\)?)?(?:[\s,]+litra\s*(\p{L})\)?)?(?:[\s,]+([1-9]\d*)\.(?:\s*(og|\p{Dash})\s*([1-9]\d*)\.)?\s*(?:pkt|punktum))?$/iu;
const rangePattern = /^§§?\s*(\d+)(?:\s*(\p{L}))?\s*(og|\p{Dash})\s*(\d+)(?:\s*(\p{L}))?$/iu;
const groupPattern = /^(Kapitel|Bilag)\s+(?:(\d+)(?:\s*(\p{L}))?|([ivxlcdm]+|\p{L}))$/iu;

/**
 * Return null when the text is outside the supported address grammar. Accepts the labels that
 * dklaw_get_document outlines emit: one terminal period is ignored, and whitespace, U+00A0
 * included, can separate a number from its letter.
 */
export function parseProvisionAddress(address: string): ProvisionAddress | null {
  const trimmed = address.trim().normalize('NFC');
  const input = trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed;
  const group = groupPattern.exec(input);
  if (group) {
    const [, heading, digits, suffix = '', name = ''] = group;
    return {
      kind: heading?.toLowerCase() === 'kapitel' ? 'chapter' : 'annex',
      id: (digits ? `${digits}${suffix}` : name).toLowerCase(),
    };
  }
  const range = rangePattern.exec(input);
  if (range) {
    const [, first, firstSuffix = '', separator, last, lastSuffix = ''] = range;
    const pair = separator?.toLowerCase() === 'og';
    return {
      kind: pair ? 'pair' : 'range',
      id: `${first}${firstSuffix}${pair ? 'og' : '-'}${last}${lastSuffix}`.toLowerCase(),
    };
  }
  const comma = input.endsWith(',');
  const match = sectionPattern.exec(comma ? input.slice(0, -1).trimEnd() : input);
  if (!match?.[1]) return null;
  const [, digits, suffix, subsection, number, letter, first, separator, last] = match;
  if (comma && (subsection || number || letter || first || trimmed.endsWith('.'))) return null;
  const pair = separator?.toLowerCase() === 'og';
  if (first && last && !pair && compareDigits(first, last) > 0) return null;
  return {
    kind: 'provision',
    id: `${digits}${suffix?.toLowerCase() ?? ''}`,
    ...(subsection && { subsection }),
    ...(number && { number }),
    ...(letter && { letter: letter.toLowerCase() }),
    ...(first && { sentence: `${first}.${last ? `${pair ? ' og ' : '-'}${last}.` : ''} pkt.` }),
  };
}

const spaceSuffix = (id: string) => id.replace(/(\d)(\p{L})$/u, '$1 $2');

/** Return the canonical Danish display form for a supported address. */
export function normalizeProvisionAddress(address: string): string | null {
  const parsed = parseProvisionAddress(address);
  if (!parsed) return null;
  return parsed.kind === 'provision' && parsed.sentence
    ? `${unitAddress(parsed)}, ${parsed.sentence}`
    : unitAddress(parsed);
}

/** Address of the whole unit LexDania can return, without a sentence qualifier. */
export function unitAddress(parsed: ProvisionAddress): string {
  if (parsed.kind === 'chapter') return `Kapitel ${parsed.id}`;
  if (parsed.kind === 'annex') return `Bilag ${parsed.id}`;
  if (parsed.kind === 'pair') return `§§ ${parsed.id.split('og').map(spaceSuffix).join(' og ')}`;
  if (parsed.kind === 'range') return `§§ ${parsed.id.split('-').map(spaceSuffix).join('-')}`;
  return [
    `§ ${spaceSuffix(parsed.id)}`,
    parsed.subsection && `stk. ${parsed.subsection}`,
    parsed.number && `nr. ${parsed.number}`,
    parsed.letter && `litra ${parsed.letter}`,
  ]
    .filter(Boolean)
    .join(', ');
}

const letterOrder = ['', ...'abcdefghijklmnopqrstuvwxyzæøå'];

/** Positive decimal labels can be compared without rounding a caller's long number. */
export function compareDigits(first: string, second: string) {
  return first.length - second.length || (first === second ? 0 : first < second ? -1 : 1);
}

/**
 * Sort key for a section id: its number, then its letter in Danish order with no letter first.
 * NaN, which compares false with every key, when the id has no number or an unordered letter.
 */
function sectionKey(id: string): number {
  const [, digits, letter = ''] = /^(\d+)(\p{L})?$/u.exec(id) ?? [];
  const rank = letterOrder.indexOf(letter);
  return digits && rank >= 0 ? Number(digits) * letterOrder.length + rank : Number.NaN;
}

/**
 * Use the printed section before the local id. Numbered prose headings such as
 * “2. Definitioner” are not sections, even when a publisher gives them a numeric id.
 */
export function sourceSection({ label, localId }: { localId?: string; label?: string }) {
  if (label && !label.trimStart().startsWith('§')) return null;
  const parsed =
    (label && parseProvisionAddress(label)) || (localId && parseProvisionAddress(`§ ${localId}`));
  if (!parsed || parsed.kind === 'chapter' || parsed.kind === 'annex') return null;
  if (
    parsed.kind === 'provision' &&
    (parsed.subsection || parsed.number || parsed.letter || parsed.sentence)
  )
    return null;
  return parsed;
}

/**
 * An exact label, a member of a grouped section, or no match. The caller filters
 * eligible element kinds and keeps the printed label for grouped matches.
 */
export function matchAddress(
  parsed: ProvisionAddress,
  source: { localId?: string; label?: string },
): 'exact' | 'range' | null {
  if (parsed.kind === 'chapter' || parsed.kind === 'annex') {
    const id =
      source.localId?.normalize('NFC').replace(/\s/g, '').toLowerCase() ||
      (source.label && parseProvisionAddress(source.label)?.id);
    return id === parsed.id ? 'exact' : null;
  }
  const printed = sourceSection(source);
  if (!printed) return null;
  if (printed.id === parsed.id) return 'exact';
  if (parsed.kind !== 'provision') return null;
  if (printed.kind === 'pair') return printed.id.split('og').includes(parsed.id) ? 'range' : null;
  if (printed.kind !== 'range') return null;
  const id = printed.id;
  const [, first = '', last = ''] = /^(\d+\p{L}?)-(\d+\p{L}?)$/u.exec(id) ?? [];
  const section = sectionKey(parsed.id);
  return sectionKey(first) <= section && section <= sectionKey(last) ? 'range' : null;
}
