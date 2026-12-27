/** @fileoverview Publisher typography shared by LexDania and website HTML. */

import type { ContentNode } from './content-tree.js';

/** Remove discretionary breaks and joiners from decoded text nodes only. */
export function cleanText(value: string): string {
  return value.replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '');
}

/** The publisher combines character styles in one space-separated attribute. */
export function superscript(style: string | undefined): boolean {
  return style?.split(/\s+/).includes('Superscript') ?? false;
}

/** A single raised run may cross formatting or CDATA boundaries. Never flatten links or notes. */
export function exponent(children: ContentNode['children']): ContentNode['children'] {
  const parts: string[] = [];
  function collect(child: ContentNode | string): boolean {
    if (typeof child === 'string') {
      parts.push(child);
      return true;
    }
    return (
      !child.block && !child.link && child.noteRef === undefined && child.children.every(collect)
    );
  }
  if (!children.every(collect)) return children;
  const value = parts.join('');
  const power = value.trim();
  // Preserve note markers, punctuation and the raised o used for degrees.
  if (power === 'o' || !/^[+−–-]?[\p{L}\d]+$/u.test(power)) return children;
  const notation = power.length === 1 ? `^${power}` : `^(${power})`;
  return [value.replace(power, notation)];
}
