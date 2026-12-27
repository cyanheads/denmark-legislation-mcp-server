/**
 * @fileoverview Literal phrase search across the same stream that selector pages expose.
 * @module services/document-text/find-text
 */
import { graphPage } from '../graph/graph-page.js';
import {
  annexKinds,
  type ContentTree,
  commencementKinds,
  headingKinds,
  isMainProvision,
  type LocatedNode,
} from './content-tree.js';
import { selector, textRange } from './document-text-service.js';
import { cleanText } from './inline-text.js';

const groups = new Set([
  ...headingKinds,
  ...annexKinds,
  ...commencementKinds,
  'Indledning',
  'Bemaerkninger',
  'TekstGruppe',
  'Rykningsklausul',
]);

type Shift = { at: number; delta: number };

/**
 * Most of the stream maps one-to-one. Track just the runs that change length, including
 * supplementary characters (two UTF-16 units) and dotted İ (two lowercase code points).
 */
function fold(text: string, shifts?: Shift[]) {
  let units = 0;
  let delta = 0;
  const mapped = text.replace(/\s{2,}|\S\p{M}+|[İ\u{10000}-\u{10ffff}]/gu, (raw, index: number) => {
    const value = /^\s/u.test(raw)
      ? ' '
      : raw
          .normalize('NFC')
          .toLowerCase()
          .replace(/[\p{Dash_Punctuation}−]/gu, '-');
    if (shifts) {
      units += value.length - raw.length;
      delta += Array.from(raw).length - value.length;
      shifts.push({ at: index + raw.length + units, delta });
    }
    return value;
  });
  return mapped
    .toLowerCase()
    .replace(/\s/gu, ' ')
    .replace(/[\p{Dash_Punctuation}−]/gu, '-');
}

/** An empty result has no searchable characters and must be rejected before any source read. */
export function normalizePhrase(value: string) {
  return fold(cleanText(value).trim());
}

/** Count non-overlapping literal matches and return the first excerpt from each containing part. */
export function findText(
  tree: ContentTree,
  phrase: string,
  offset = 0,
  limit = 25,
  document: string,
) {
  const shifts: Shift[] = [];
  const folded = fold(tree.text, shifts);
  let shift = 0;
  function sourceOffset(unit: number) {
    while (shift < shifts.length && (shifts[shift]?.at ?? Infinity) <= unit) shift++;
    return unit + (shifts[shift - 1]?.delta ?? 0);
  }
  const body = tree.nodes.get('body');
  if (!body) throw new Error('The content tree has no body.');
  const parts =
    tree.kind === 'legacy_text'
      ? []
      : [...tree.nodes.values()].filter(
          (part) => isMainProvision(part) || groups.has(part.node.kind),
        );
  const active: LocatedNode[] = [];
  const matches = new Map<LocatedNode, { first: number; end: number; occurrences: number }>();
  let index = 0;
  for (
    let at = folded.indexOf(phrase);
    at !== -1;
    at = folded.indexOf(phrase, at + phrase.length)
  ) {
    const first = sourceOffset(at);
    const end = sourceOffset(at + phrase.length);
    // Nodes are in preorder. Advance through each only once, even for a one-letter query.
    while (index < parts.length) {
      const part = parts[index];
      if (!part || part.start > first) break;
      while (active.length && (active.at(-1)?.end ?? 0) <= part.start) active.pop();
      active.push(part);
      index++;
    }
    const part =
      active.findLast(
        (node) => node.end >= end && (isMainProvision(node) || annexKinds.has(node.node.kind)),
      ) ??
      active.findLast((node) => node.end >= end) ??
      body;
    const hit = matches.get(part);
    if (hit) hit.occurrences++;
    else matches.set(part, { first, end, occurrences: 1 });
  }
  const { page, rows, notices } = graphPage([...matches], offset, limit);
  if (!matches.size)
    notices.push(
      `No matches in the text of ${document}. Try a shorter phrase or check the selected revision.`,
    );
  else if (!rows.length)
    notices.push('The offset is past the last matching part. Restart at offset 0.');
  return {
    total: page.total,
    next_offset: page.next_offset,
    has_more: page.next_offset !== null,
    matches: rows.map(([part, hit]) => {
      const start = Math.max(part.start, hit.first - 70);
      const end = Math.min(part.end, hit.end + 70);
      return {
        label: part.node.label ?? part.node.title ?? part.node.kind,
        headings: part.headings,
        selector: selector(tree, part.path),
        occurrences: hit.occurrences,
        offset: hit.first - part.start,
        excerpt: `${start > part.start ? '…' : ''}${textRange(tree, start, end)}${end < part.end ? '…' : ''}`,
      };
    }),
    notices,
  };
}
