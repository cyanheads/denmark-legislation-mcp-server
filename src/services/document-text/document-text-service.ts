/**
 * @fileoverview Outline and select ordered legal text by revision or Danish address.
 * @module services/document-text/document-text-service
 */

import { conflict, validationError } from '@cyanheads/mcp-ts-core/errors';
import { graphPage } from '../graph/graph-page.js';
import {
  annexKinds,
  type ContentTree,
  commencementKinds,
  headingKinds,
  type LocatedNode,
} from './content-tree.js';
import {
  normalizeProvisionAddress,
  type ProvisionAddress,
  parseProvisionAddress,
} from './provision-address.js';

const pageSize = 12_000;
const selectorPattern = /^v1:([a-f0-9]{64}):(body(?:\.(?:0|[1-9]\d*))*)$/;
const missingAddressGuidance =
  'Use dklaw_get_document for section selectors. For exact provision labels and selectors, request outline: "provisions" and pass a section selector as section_selector if you know the section.';
const continueGuidance =
  'Continue with the returned selector and next_offset, the canonical ELI as document, and version as_given.';

/** Legacy HTML can be read as one body stream. */
export const legacyTextGuidance =
  'Legacy HTML has no exact provision addressing. Read it with selector: "body".';

function selector(tree: ContentTree, path: string): string {
  return `v1:${tree.digest}:${path}`;
}

function childrenOf(tree: ContentTree, part: LocatedNode): LocatedNode[] {
  return part.node.children
    .flatMap((child) => (typeof child === 'string' ? [] : [child]))
    .flatMap((_child, index) => {
      const located = tree.nodes.get(`${part.path}.${index}`);
      return located ? [located] : [];
    });
}

function partSummary(tree: ContentTree, { node, path, start, end }: LocatedNode) {
  return {
    label: node.label ?? node.title ?? node.kind,
    ...(node.title && { title: node.title }),
    selector: selector(tree, path),
    characters: end - start,
  };
}

/** Parse a digest-pinned selector without dereferencing it. */
export function parseVersionedSelector(value: string) {
  const [, digest, path] = selectorPattern.exec(value) ?? [];
  return digest && path ? { digest, path } : null;
}

type OutlineSelection =
  | { mode: 'sections' }
  | {
      mode: 'provisions';
      offset: number;
      limit: number;
      section?: NonNullable<ReturnType<typeof parseVersionedSelector>>;
    };

function outlineSections(tree: ContentTree, nodes: LocatedNode[], provisions: LocatedNode[]) {
  const sections = new Set(
    nodes.filter((part) => headingKinds.has(part.node.kind) && part.addressable),
  );
  if (provisions.length === 0) {
    const groups = new Set([
      'TekstGruppe',
      'AendringCentreretParagraf',
      'Bemaerkninger',
      'Indledning',
      'Rykningsklausul',
    ]);
    for (const part of nodes) {
      if (groups.has(part.node.kind)) sections.add(part);
    }
    if (sections.size === 0) {
      for (const part of nodes) {
        if (part.node.kind === 'DokumentIndhold' && part.end > part.start) sections.add(part);
      }
    }
  } else {
    for (const provision of provisions) {
      let path = provision.path;
      let container: LocatedNode | undefined;
      while (path !== 'body') {
        path = path.slice(0, path.lastIndexOf('.'));
        const parent = tree.nodes.get(path);
        if (parent && headingKinds.has(parent.node.kind)) break;
        if (parent?.node.kind === 'DokumentIndhold' || parent?.node.kind === 'body') {
          container ??= parent;
        }
      }
      if (path === 'body' && container) sections.add(container);
    }
  }
  return nodes.filter((part) => sections.has(part));
}

/** Summarize source sections and build provision rows only for the requested page. */
export function getOutline(tree: ContentTree, selection: OutlineSelection) {
  const nodes = [...tree.nodes.values()];
  const provisions = nodes.filter((part) => part.addressable && part.node.kind === 'Paragraf');
  const includeSections =
    selection.mode === 'sections' || (!selection.section && selection.offset === 0);
  const sections =
    includeSections || selection.section ? outlineSections(tree, nodes, provisions) : [];
  const outline = {
    kind: 'lex_dania' as const,
    ...(includeSections && {
      sections: sections.map((part) => {
        const prefix = `${part.path}.`;
        const nested = provisions.filter((provision) => provision.path.startsWith(prefix));
        const first = nested[0]?.node.label;
        const last = nested.at(-1)?.node.label;
        return {
          kind: part.node.kind,
          ...partSummary(tree, part),
          ...(first && { first_provision: first }),
          ...(last && { last_provision: last }),
        };
      }),
    }),
    annexes: nodes
      .filter(({ node }) => annexKinds.has(node.kind))
      .map((part) => partSummary(tree, part)),
    commencement: nodes
      .filter(({ node, path }) => {
        if (!commencementKinds.has(node.kind)) return false;
        const parent = tree.nodes.get(path.slice(0, path.lastIndexOf('.')));
        return !parent || !commencementKinds.has(parent.node.kind);
      })
      .map((part) => partSummary(tree, part)),
    body_selector: selector(tree, 'body'),
  };
  if (selection.mode === 'sections') return { outline, page: null, notices: [] };
  const { section, offset, limit } = selection;
  if (section && section.digest !== tree.digest) {
    throw conflict('Document text or revision changed since the section selector was issued.', {
      reason: 'selector_changed',
    });
  }
  if (section && !sections.some(({ path }) => path === section.path)) {
    throw validationError('Use a selector from the sections of this outline.', {
      reason: 'invalid_outline_request',
    });
  }
  const prefix = section && `${section.path}.`;
  const rowsInScope = prefix
    ? provisions.filter(({ path }) => path.startsWith(prefix))
    : provisions;
  const { rows, page, notices } = graphPage(rowsInScope, offset, limit);
  return {
    outline: {
      ...outline,
      provisions: rows.map((part) => ({
        ...partSummary(tree, part),
        headings: part.headings,
        paragraph_count: childrenOf(tree, part).filter(({ node }) => node.kind === 'Stk').length,
      })),
    },
    page,
    notices,
  };
}

/** Validate caller selectors without interpreting them as URLs or file paths. */
export function validateTextSelector(value: string, offset: number): void {
  if ((value === 'body' && offset === 0) || selectorPattern.test(value)) return;
  throw validationError(
    value === 'body'
      ? 'Use the versioned selector to continue paging.'
      : 'Invalid document text selector.',
    {
      reason: 'invalid_provision_request',
    },
  );
}

function associated<T>(
  items: { start: number; end: number; value: T }[],
  start: number,
  end: number,
): T[] {
  return [
    ...new Set(
      items.filter((item) => item.start < end && item.end > start).map(({ value }) => value),
    ),
  ];
}

function lowerBound(positions: number[], target: number): number {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const position = positions[middle];
    if (position !== undefined && position < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Read one page with Unicode code point offsets, favoring original block boundaries. */
export function selectText(tree: ContentTree, requested: string, offset = 0, limit = pageSize) {
  validateTextSelector(requested, offset);
  const pinned = parseVersionedSelector(requested);
  if (pinned && pinned.digest !== tree.digest) {
    throw conflict('Document text or revision changed since the selector was issued.', {
      reason: 'selector_changed',
    });
  }
  const path = pinned?.path ?? 'body';
  const part = tree.nodes.get(path);
  if (!part)
    return { kind: 'not_found' as const, selector: requested, guidance: missingAddressGuidance };
  const total = part.end - part.start;
  const maxEnd = Math.min(offset + limit, total);
  let end = maxEnd;
  if (maxEnd < total) {
    const afterBoundary = lowerBound(tree.boundaries, part.start + maxEnd + 1);
    const boundary = (tree.boundaries[afterBoundary - 1] ?? part.start) - part.start;
    if (boundary > offset) end = boundary;
  }
  const startPoint = part.start + Math.min(offset, total);
  const endPoint = part.start + end;
  const text = tree.text.slice(
    startPoint + lowerBound(tree.astralPositions, startPoint),
    endPoint + lowerBound(tree.astralPositions, endPoint),
  );
  const page = { offset, limit, total, next_offset: end < total ? end : null };
  const attachments = associated(tree.attachments, part.start + offset, part.start + end);
  if (tree.kind === 'legacy_text') {
    return {
      kind: 'legacy_text' as const,
      selector: selector(tree, path),
      text,
      page,
      attachments,
      guidance: `${legacyTextGuidance} ${continueGuidance}`,
    };
  }
  return {
    kind: 'text' as const,
    selector: selector(tree, path),
    label: partSummary(tree, part).label,
    text,
    page,
    footnotes: associated(tree.footnotes, part.start + offset, part.start + end),
    attachments,
  };
}

function matchingListItems(
  tree: ContentTree,
  enclosing: LocatedNode,
  value: string,
  type: 'number' | 'letter',
) {
  const prefix = `${enclosing.path}.`;
  return [...tree.nodes.values()].filter(({ node, path, addressable }) => {
    if (!addressable || node.kind !== 'Indentatio' || !path.startsWith(prefix)) return false;
    const mark = node.label
      ?.trim()
      .replace(/[.)]+$/, '')
      .toLowerCase();
    if (mark !== value) return false;
    if (node.listStyle === 'Nummer') return type === 'number';
    if (node.listStyle === 'Litra') return type === 'letter';
    return type === 'number' ? /^\d+$/.test(mark) : /^\p{L}$/u.test(mark);
  });
}

/** Return one fallback for a document without addressable text, even when several addresses are requested. */
export function readDocumentParts(
  tree: ContentTree | undefined,
  provisions: string[] | undefined,
  requested: string,
  offset?: number,
  limit?: number,
) {
  const fallback = () =>
    tree
      ? selectText(tree, requested, offset, limit)
      : {
          kind: 'unavailable' as const,
          guidance:
            'Retry later or open the canonical Retsinformation page and available source formats.',
        };
  if (!provisions) return [fallback()];
  const results = [];
  let emittedFallback = false;
  for (const address of provisions) {
    const parsed = parseProvisionAddress(address);
    if (!parsed) {
      results.push({
        kind: 'invalid_address' as const,
        address,
        guidance: 'Use dklaw_list_reference with topic provisions for Danish address syntax.',
      });
    } else if (tree?.kind === 'lex_dania') {
      results.push(selectAddress(tree, address, parsed));
    } else if (!emittedFallback) {
      results.push(fallback());
      emittedFallback = true;
    }
  }
  return results;
}

function selectAddress(tree: ContentTree, address: string, parsed: ProvisionAddress) {
  const nodes = [...tree.nodes.values()];
  const mainKind =
    parsed.kind === 'chapter' ? 'Kapitel' : parsed.kind === 'annex' ? 'Bilag' : 'Paragraf';
  let matches = nodes.filter(({ node, addressable }) => {
    if (
      parsed.kind === 'annex' ? !annexKinds.has(node.kind) : node.kind !== mainKind || !addressable
    )
      return false;
    const sourceId = node.localId?.replace(/\s/g, '').toLowerCase();
    if (sourceId) return sourceId === parsed.id;
    return node.label
      ? parseProvisionAddress(node.label.replace(/\.$/, ''))?.id === parsed.id
      : false;
  });
  if (parsed.kind === 'provision') {
    const { subsection, number, letter } = parsed;
    if (subsection || number || letter) {
      matches = matches.flatMap((part) => {
        const paragraphs = childrenOf(tree, part).filter(({ node }) => node.kind === 'Stk');
        const chosen = paragraphs[Number(subsection ?? '1') - 1];
        return chosen ? [chosen] : [];
      });
    }
    if (number)
      matches = matches.flatMap((part) => matchingListItems(tree, part, number, 'number'));
    if (letter)
      matches = matches.flatMap((part) => matchingListItems(tree, part, letter, 'letter'));
  }
  const match = matches[0];
  if (!match) return { kind: 'not_found' as const, address, guidance: missingAddressGuidance };
  const summary = partSummary(tree, match);
  const label =
    parsed.kind === 'provision'
      ? (normalizeProvisionAddress(address) ?? summary.label)
      : summary.label;
  if (matches.length > 1) {
    return {
      kind: 'outline' as const,
      address,
      label,
      selector: selector(tree, 'body'),
      characters: matches.reduce((total, part) => total + part.end - part.start, 0),
      parts: matches.map((part) => {
        const summary = partSummary(tree, part);
        const path = [...part.headings, summary.label].join(' / ');
        return { label: path, selector: summary.selector, characters: summary.characters };
      }),
    };
  }
  if (summary.characters > pageSize) {
    const parts = childrenOf(tree, match).filter(({ start, end }) => end > start);
    return {
      kind: 'outline' as const,
      address,
      label,
      selector: summary.selector,
      characters: summary.characters,
      parts: (parts.length ? parts : [match]).map((part) => partSummary(tree, part)),
    };
  }
  return {
    kind: 'found' as const,
    address,
    label,
    headings: match.headings,
    text: tree.text.slice(match.startUnit, match.endUnit),
    footnotes: associated(tree.footnotes, match.start, match.end),
    attachments: associated(tree.attachments, match.start, match.end),
  };
}
