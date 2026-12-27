/**
 * @fileoverview Compare main provisions and annexes of two verified Danish revisions.
 * @module services/document-text/compare-versions
 */
import { serviceUnavailable, validationError } from '@cyanheads/mcp-ts-core/errors';
import { cachedXmlId, loadDocumentText } from '../document/load-document-text.js';
import { consolidationLineage } from '../eli/consolidation-lineage.js';
import { type EliMetadata, metadata } from '../eli/metadata.js';
import { resolve } from '../eli/resolve.js';
import { graphPage, publicResolution } from '../graph/graph-page.js';
import { consolidationCodes, websiteTimeline } from '../graph/website-timeline.js';
import type { RequestContext } from '../retsinformation-http/source.js';
import { internalId } from '../website/document.js';
import { annexKinds, isMainProvision } from './content-tree.js';
import { normalizeProvisionAddress } from './provision-address.js';

function notComparable(message: string) {
  return validationError(message, { reason: 'not_comparable' });
}

function unavailable(message: string) {
  return serviceUnavailable(message, { reason: 'source_unavailable' });
}

/**
 * A consolidation also incorporates unrelated acts. Use the anchored timeline to identify
 * the preceding edition, then corroborate the edge rather than relying on ELI graph order.
 */
async function predecessor(
  target: EliMetadata,
  explicit: EliMetadata | undefined,
  request: RequestContext,
) {
  const path = target.document.eli_path;
  const code = target.document.type?.code;
  if (code && !consolidationCodes.has(code.toUpperCase()))
    throw notComparable('Use a consolidated text as document and its earlier edition as base.');
  const id = await internalId(target, request, cachedXmlId(path));
  const timeline = await websiteTimeline(id, path, request);
  if (!timeline || timeline === 'empty')
    throw unavailable('Retsinformation could not verify the revision timeline.');
  const { rows, anchorIndex } = timeline;
  const anchor = rows[anchorIndex];
  if (!anchor || !consolidationCodes.has(anchor.type.code?.toUpperCase() ?? ''))
    throw notComparable('The document must be a consolidated text.');
  const earlier = rows
    .slice(0, anchorIndex)
    .filter((row) => row.is_main_law || consolidationCodes.has(row.type.code?.toUpperCase() ?? ''));
  const selected = explicit
    ? earlier.find((row) => row.eli_path === explicit.document.eli_path)
    : earlier.at(-1);
  if (!selected) {
    if (explicit && rows.some((row) => row.eli_path === explicit.document.eli_path))
      throw notComparable('Choose an earlier consolidation or the original act as base.');
    if (rows.some((row) => row.coverage_before.length || row.coverage_after.length))
      throw unavailable(
        'The publisher reports gaps in the timeline. An earlier edition could not be verified.',
      );
    throw notComparable(
      'No matching earlier edition of this act appears on the document timeline.',
    );
  }
  if (selected.out_of_order || anchor.out_of_order || selected.eli_path === path)
    throw unavailable('Retsinformation could not verify the order of these revisions.');
  if (
    !explicit &&
    !target.relations.consolidates?.some((link) => link.eli_path === selected.eli_path)
  )
    throw unavailable(
      'The preceding timeline entry could not be confirmed from the consolidation links. Specify a base from dklaw_list_versions.',
    );
  const base = explicit ?? (await metadata(selected, request));
  if (!base) throw unavailable('Retsinformation did not return the preceding edition’s metadata.');
  const lineage = await consolidationLineage(request)(base, target);
  if (lineage === 'empty')
    throw unavailable('Retsinformation could not verify the consolidation lineage.');
  if (!lineage) throw notComparable('These revisions do not belong to the same act.');
  return base;
}

async function parts(graph: EliMetadata, request: RequestContext) {
  const { parsed } = await loadDocumentText(graph, request, 'xml');
  const path = graph.document.eli_path;
  if (!parsed) throw unavailable(`Retsinformation could not return verified XML for ${path}.`);
  if (parsed.kind !== 'lex_dania')
    throw notComparable(`${path} has no LexDania sections to compare.`);
  const { tree } = parsed;
  const result = new Map<string, string>();
  for (const part of tree.nodes.values()) {
    const annex = annexKinds.has(part.node.kind);
    if (!annex && !isMainProvision(part)) continue;
    const label =
      part.node.label?.normalize('NFC').trim() ||
      (part.node.localId && (annex ? 'Bilag ' : '§ ') + part.node.localId);
    if (!label) throw notComparable(`${path} contains an unlabelled section or annex.`);
    const normalized = normalizeProvisionAddress(label) ?? label.replace(/\s+/gu, ' ');
    const address = annex && !/^Bilag\b/iu.test(normalized) ? `Bilag ${normalized}` : normalized;
    if (result.has(address))
      throw notComparable(
        `${path} has more than one part labelled ${address}. Read the individual selectors with dklaw_get_document.`,
      );
    result.set(address, tree.text.slice(part.startUnit, part.endUnit));
  }
  if (result.size === 0)
    throw notComparable(`${path} has no LexDania sections or annexes to compare.`);
  return result;
}

type Difference = {
  address: string;
  change: 'added' | 'removed' | 'changed';
  before?: string;
  after?: string;
};

/** Return unmodified text in newer-document order followed by removals in base order. */
export async function compareVersions(
  input: { document: string; base?: string | undefined; limit: number; offset: number },
  request: RequestContext,
) {
  const target = await resolve(input.document, 'as_given', request);
  if (!target.found) return target;
  const explicit =
    input.base === undefined ? undefined : await resolve(input.base, 'as_given', request);
  if (explicit && !explicit.found)
    return { ...explicit, guidance: `Could not resolve base. ${explicit.guidance}` };
  const base = await predecessor(target.metadata, explicit?.metadata, request);
  const [older, newer] = await Promise.all([parts(base, request), parts(target.metadata, request)]);
  request.signal.throwIfAborted();
  const differences: Difference[] = [];
  const counts = { changed: 0, added: 0, removed: 0 };
  for (const [address, after] of newer) {
    const before = older.get(address);
    if (before === undefined) {
      differences.push({ address, change: 'added', after });
      counts.added++;
    } else if (before.trim().replace(/\s+/gu, ' ') !== after.trim().replace(/\s+/gu, ' ')) {
      differences.push({ address, change: 'changed', before, after });
      counts.changed++;
    }
  }
  for (const [address, before] of older) {
    if (newer.has(address)) continue;
    differences.push({ address, change: 'removed', before });
    counts.removed++;
  }
  const page = graphPage(differences, input.offset, input.limit);
  const notices = [...target.notices, ...page.notices];
  if (!differences.length)
    notices.push(
      'No differences in the compared provisions and annexes after whitespace normalization.',
    );
  else if (!page.rows.length)
    notices.push('The offset is past the last difference. Start at offset 0 to read the index.');
  notices.push(
    'A renumbered part appears as a removal and an addition. Use dklaw_get_relations for amending instruments and check commencement separately.',
  );
  return {
    ...publicResolution(target),
    base: base.document,
    ...page.page,
    counts,
    ...(input.offset === 0 && {
      index: differences.map(({ address, change }) => ({ address, change })),
    }),
    differences: page.rows,
    notices,
  };
}
