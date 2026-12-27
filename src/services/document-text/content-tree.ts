/**
 * @fileoverview Shared ordered content and canonical text ranges.
 * @module services/document-text/content-tree
 */

import { createHash } from 'node:crypto';
import { eliOrigin } from '../eli/identifier.js';

/** One footnote and its source marker. */
export interface Footnote {
  label: string;
  text: string;
}

/** Source link or image, exposed as data without dereferencing it. */
export interface Attachment {
  kind: 'link' | 'image';
  label?: string;
  url: string;
}

const imageKind = /^(img|image|illustration|billede)$/i;

/** Resolve only the image references whose base the publisher supplies. */
export function attachmentUrl(kind: string, url: string, documentId?: number): string {
  if (!imageKind.test(kind)) return url;
  if (url.startsWith('/') && !url.startsWith('//')) return `${eliOrigin}${url}`;
  if (!documentId || /^[#?]|[/:\\]/.test(url)) return url;
  return `${eliOrigin}/image.aspx?id=${documentId}&img=${encodeURIComponent(url)}`;
}

export interface ContentNode {
  block?: boolean;
  children: (ContentNode | string)[];
  kind: string;
  label?: string;
  link?: { url: string; alt?: string };
  listStyle?: string;
  localId?: string;
  noteId?: number;
  noteRef?: number;
  prefix?: string;
  suffix?: string;
  title?: string;
}

export interface LocatedNode {
  addressable: boolean;
  end: number;
  endUnit: number;
  headings: string[];
  node: ContentNode;
  path: string;
  start: number;
  startUnit: number;
}

type Range<T> = { start: number; end: number; value: T };

/** A parsed revision and indexed ranges into its single canonical text stream. */
export interface ContentTree {
  astralPositions: number[];
  attachments: Range<Attachment>[];
  boundaries: number[];
  digest: string;
  footnotes: Range<Footnote>[];
  kind: 'lex_dania' | 'legacy_text';
  nodes: Map<string, LocatedNode>;
  text: string;
}

export const headingKinds = new Set(['Bog', 'Afsnit', 'Kapitel']);
export const annexKinds = new Set(['Bilag', 'BilagTilBemaerkninger']);
export const commencementKinds = new Set(['Ikraft', 'IkraftCentreretParagraf']);
/**
 * The LexDania elements a `§` labels: an ordinary section, an amending section (every section of
 * an amending act, and an act's amendments to other laws), and a commencement section.
 */
const provisionKinds = new Set([
  'Paragraf',
  'AendringCentreretParagraf',
  'IkraftCentreretParagraf',
]);
/**
 * Subtrees outside the main body. `Ikraft` blocks restate historical commencement sections whose
 * `localId` can repeat a main-body section, while a top-level `IkraftCentreretParagraf` is the
 * document's own commencement section and stays addressable.
 */
const nonMainKinds = new Set([
  ...annexKinds,
  'Ikraft',
  'Bemaerkninger',
  'AendringNyTekst',
  'Nota',
  'Table',
]);

/** A main-body section that `§` addresses and provision outlines reach. */
export function isMainProvision({ node, addressable }: LocatedNode): boolean {
  return addressable && provisionKinds.has(node.kind);
}

/** Index the canonical stream once, keeping separators between rather than inside neighboring blocks. */
export function buildContentTree(
  kind: ContentTree['kind'],
  eli: string,
  root: ContentNode,
): ContentTree {
  const digest = createHash('sha256')
    .update(JSON.stringify([eli, kind, root]))
    .digest('hex');
  const nodes = new Map<string, LocatedNode>();
  const chunks: string[] = [];
  const boundaries: number[] = [];
  const astralPositions: number[] = [];
  const footnotes: Range<Footnote>[] = [];
  const attachments: Range<Attachment>[] = [];
  const notesById = new Map<number, Footnote>();
  const noteReferences: Range<number>[] = [];
  const pendingStarts: LocatedNode[] = [];
  let pendingLine = false;
  let position = 0;
  let unit = 0;

  function emit(value: string) {
    if (!value) return;
    if (pendingLine && position > 0) {
      chunks.push('\n');
      position++;
      unit++;
      boundaries.push(position);
    }
    pendingLine = false;
    for (const location of pendingStarts) {
      location.start = position;
      location.startUnit = unit;
    }
    pendingStarts.length = 0;
    chunks.push(value);
    for (const character of value) {
      if (character.length === 2) astralPositions.push(position);
      position++;
      if (character === '\n') boundaries.push(position);
    }
    unit += value.length;
  }

  function walk(node: ContentNode, path: string, headings: string[], addressable: boolean) {
    if (node.block) pendingLine = true;
    if (nonMainKinds.has(node.kind)) addressable = false;
    const location: LocatedNode = {
      node,
      path,
      headings,
      addressable,
      start: position,
      end: position,
      startUnit: unit,
      endUnit: unit,
    };
    nodes.set(path, location);
    pendingStarts.push(location);
    emit(node.prefix ?? '');

    const heading = [node.label, node.title].filter(Boolean).join(' ');
    const nextHeadings = heading && headingKinds.has(node.kind) ? [...headings, heading] : headings;
    let childIndex = 0;
    const chunkStart = chunks.length;
    for (const child of node.children) {
      if (typeof child === 'string') emit(child);
      else walk(child, `${path}.${childIndex++}`, nextHeadings, addressable);
    }
    if (node.link) {
      const label = node.link.alt || chunks.slice(chunkStart).join('').trim();
      emit(
        `${label && node.link.alt ? label : ''}${label && !node.link.alt ? ' ' : ''}<${node.link.url}>`,
      );
      attachments.push({
        start: location.start,
        end: position,
        value: {
          kind: imageKind.test(node.kind) ? 'image' : 'link',
          url: node.link.url,
          ...(label && { label }),
        },
      });
    }
    const contentEnd = chunks.length;
    emit(node.suffix ?? '');
    location.end = position;
    location.endUnit = unit;
    if (pendingStarts.at(-1) === location) pendingStarts.pop();
    if (node.kind === 'Nota' && location.start !== location.end) {
      const value = {
        label: node.label ?? 'Note',
        text: chunks.slice(chunkStart, contentEnd).join('').trim(),
      };
      footnotes.push({
        start: location.start,
        end: position,
        value,
      });
      if (node.noteId !== undefined) notesById.set(node.noteId, value);
    }
    if (node.noteRef !== undefined) {
      noteReferences.push({ start: location.start, end: position, value: node.noteRef });
    }
    if (node.block && location.end > location.start) pendingLine = true;
  }

  walk(root, 'body', [], true);
  for (const reference of noteReferences) {
    const value = notesById.get(reference.value);
    if (value) footnotes.push({ start: reference.start, end: reference.end, value });
  }
  footnotes.sort((left, right) => left.start - right.start);
  return {
    kind,
    digest,
    text: chunks.join(''),
    nodes,
    boundaries,
    astralPositions,
    footnotes,
    attachments,
  };
}
