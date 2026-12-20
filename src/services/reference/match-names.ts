/**
 * @fileoverview Match pasted Danish filter names without altering the source vocabulary.
 * @module services/reference/match-names
 */

function normalizeName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .replace(/[‐‑–—−]/gu, '-');
}

function removeAccents(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '');
}

/** Prefer an accented spelling over its folded matches. Count aliases only once per entry. */
export function matchNames<T extends { name: string; aliases?: readonly string[] }>(
  entries: readonly T[],
  value: string,
): T[] {
  const name = normalizeName(value);
  const folded = removeAccents(name);
  const exact: T[] = [];
  const fallback: T[] = [];
  for (const entry of entries) {
    const labels = [entry.name, ...(entry.aliases ?? [])].map(normalizeName);
    if (labels.includes(name)) exact.push(entry);
    else if (labels.some((label) => removeAccents(label) === folded)) fallback.push(entry);
  }
  return exact.length ? exact : fallback;
}
