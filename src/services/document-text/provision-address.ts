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
  | { kind: 'provision'; id: string; subsection?: string; number?: string; letter?: string }
  | { kind: 'range'; id: string };

// Matching stays linear in the address length; the cost suite in provision-address.test.ts guards it.
const sectionPattern =
  /^§\s*(\d+)(?:\s*(\p{L}))?(?:[\s,]+stk\.?\s*([1-9]\d*))?(?:[\s,]+nr\.?\s*([1-9]\d*)\)?)?(?:[\s,]+litra\s*(\p{L})\)?)?$/iu;
const rangePattern = /^§§\s*(\d+)(?:\s*(\p{L}))?\s*[-–]\s*(\d+)(?:\s*(\p{L}))?$/iu;
const groupPattern = /^(Kapitel|Bilag)\s+(?:(\d+)(?:\s*(\p{L}))?|([ivxlcdm]+|\p{L}))$/iu;

/**
 * Return null when the text is outside the supported address grammar. Accepts the labels that
 * dklaw_get_document outlines emit: one terminal period is ignored, and whitespace, U+00A0
 * included, can separate a number from its letter.
 */
export function parseProvisionAddress(address: string): ProvisionAddress | null {
  const trimmed = address.trim();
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
    const [, first, firstSuffix = '', last, lastSuffix = ''] = range;
    return { kind: 'range', id: `${first}${firstSuffix}-${last}${lastSuffix}`.toLowerCase() };
  }
  const match = sectionPattern.exec(input);
  if (!match?.[1]) return null;
  const [, digits, suffix, subsection, number, letter] = match;
  return {
    kind: 'provision',
    id: `${digits}${suffix?.toLowerCase() ?? ''}`,
    ...(subsection && { subsection }),
    ...(number && { number }),
    ...(letter && { letter: letter.toLowerCase() }),
  };
}

const spaceSuffix = (id: string) => id.replace(/(\d)(\p{L})$/u, '$1 $2');

/** Return the canonical Danish display form for a supported address. */
export function normalizeProvisionAddress(address: string): string | null {
  const parsed = parseProvisionAddress(address);
  if (!parsed) return null;
  if (parsed.kind === 'chapter') return `Kapitel ${parsed.id}`;
  if (parsed.kind === 'annex') return `Bilag ${parsed.id}`;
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
 * How a source element names a parsed address: `exact` when its `localId`, or its label when it
 * has none, gives the same id; `range` when it is a `§§` range whose bounds include the section;
 * otherwise null. The caller's element filter decides which element kinds are eligible.
 */
export function matchAddress(
  parsed: ProvisionAddress,
  source: { localId?: string; label?: string },
): 'exact' | 'range' | null {
  const id =
    source.localId?.replace(/\s/g, '').toLowerCase() ||
    (source.label && parseProvisionAddress(source.label)?.id);
  if (!id) return null;
  if (id === parsed.id) return 'exact';
  if (parsed.kind !== 'provision') return null;
  const [, first = '', last = ''] = /^(\d+\p{L}?)-(\d+\p{L}?)$/u.exec(id) ?? [];
  const section = sectionKey(parsed.id);
  return sectionKey(first) <= section && section <= sectionKey(last) ? 'range' : null;
}
