/**
 * @fileoverview Parse and normalize Danish provision addresses.
 * @module services/document-text/provision-address
 */

/** The components in an address, in source hierarchy order. */
export type ProvisionAddress =
  | { kind: 'chapter'; id: string }
  | { kind: 'annex'; id: string }
  | { kind: 'provision'; id: string; subsection?: string; number?: string; letter?: string };

const addressPattern =
  /^§\s*(\d+)\s*(\p{L})?(?:[\s,]+stk\.?\s*([1-9]\d*))?(?:[\s,]+nr\.?\s*([1-9]\d*)\)?)?(?:[\s,]+litra\s*(\p{L})\)?)?$/iu;

/** Return null when the text is outside the supported address grammar. */
export function parseProvisionAddress(address: string): ProvisionAddress | null {
  const input = address.trim();
  const group = /^(Kapitel|Bilag)\s+(\d+[a-z]?|[ivxlcdm]+)$/i.exec(input);
  if (group?.[1] && group[2]) {
    return {
      kind: group[1].toLowerCase() === 'kapitel' ? 'chapter' : 'annex',
      id: group[2].toLowerCase(),
    };
  }
  const match = addressPattern.exec(input);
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

/** Return the canonical Danish display form for a supported address. */
export function normalizeProvisionAddress(address: string): string | null {
  const parsed = parseProvisionAddress(address);
  if (!parsed) return null;
  if (parsed.kind === 'chapter') return `Kapitel ${parsed.id}`;
  if (parsed.kind === 'annex') return `Bilag ${parsed.id}`;
  return [
    `§ ${parsed.id.replace(/(\d)(\p{L})$/u, '$1 $2')}`,
    parsed.subsection && `stk. ${parsed.subsection}`,
    parsed.number && `nr. ${parsed.number}`,
    parsed.letter && `litra ${parsed.letter}`,
  ]
    .filter(Boolean)
    .join(', ');
}
