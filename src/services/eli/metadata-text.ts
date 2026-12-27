/** @fileoverview Retsinformation title and signature separators. */

/** Some publisher fields contain literal backslash-n even after JSON or XML decoding. */
export function metadataText(value: string): string {
  if (!value.includes('\\n')) return value;
  // Only try the beginning of a horizontal run, even when no separator follows.
  return value.replace(/(?<![\t\p{Zs}])[\t\p{Zs}]*(?:\\n[\t\p{Zs}]*)+/gu, ' ');
}
