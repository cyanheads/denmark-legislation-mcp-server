/**
 * @fileoverview Resolve the version anchor and page its timeline or direct ELI graph.
 * @module services/graph/versions
 */
import { cachedXmlId } from '../document/load-document-text.js';
import { type ResolvedDocument, resolve } from '../eli/resolve.js';
import type { RequestContext } from '../retsinformation-http/source.js';
import { internalId } from '../website/document.js';
import {
  available,
  enrichGraphRows,
  type GraphCoverage,
  graphPage,
  publicResolution,
} from './graph-page.js';
import { fallbackVersions } from './version-fallback.js';
import { websiteReferences } from './website-references.js';
import { consolidationCodes, type VersionRow, websiteTimeline } from './website-timeline.js';

function withVersionGuidance<T extends Extract<ResolvedDocument, { found: false }>>(miss: T): T {
  return miss.reason === 'not_found'
    ? {
        ...miss,
        guidance:
          'Use dklaw_lookup_citation to verify the document identifier before listing its versions.',
      }
    : miss;
}

/** Trace the selected law or order to a source-backed, paginated version sequence. */
export async function listDocumentVersions(
  input: { document: string; offset: number; limit: number },
  request: RequestContext,
) {
  const initial = await resolve(input.document, 'as_given', request);
  if (!initial.found) return withVersionGuidance(initial);
  const code = initial.document.type?.code?.toUpperCase() ?? '';
  const standalone = code === 'BEKH' || code === 'ANDH';
  if (!standalone && code !== 'LOVH' && !consolidationCodes.has(code)) {
    const targets = initial.metadata.relations.changes ?? [];
    return {
      found: false as const,
      reason: 'unsupported_document_type' as const,
      guidance:
        targets.length > 0
          ? 'Call dklaw_list_versions for one of the linked documents this record amends.'
          : 'Use dklaw_get_relations to inspect the links for this document type.',
      ...(targets.length > 0 && { candidates: targets }),
    };
  }

  const anchor = standalone ? initial : await resolve(input.document, 'current', request);
  if (!anchor.found) return withVersionGuidance(anchor);
  const id = await available(
    () => internalId(anchor.metadata, request, cachedXmlId(anchor.document.eli_path)),
    request,
  );
  const [timelineResponse, references] =
    id === null
      ? [null, null]
      : await Promise.all([
          standalone
            ? null
            : available(() => websiteTimeline(id, anchor.document.eli_path, request), request),
          available(() => websiteReferences(id, false, request), request),
        ]);
  const timeline = timelineResponse === 'empty' ? null : timelineResponse;
  const later = references?.rows.filter((row) => row.relation === 'changed_by') ?? [];
  const direct = new Map(later.map((row) => [row.eli_path, row]));
  const pending = new Set([
    ...direct.keys(),
    ...(anchor.metadata.relations.changed_by ?? []).map((document) => document.eli_path),
  ]);
  const coverage: GraphCoverage = {
    source: timeline ? 'website_timeline' : 'eli_json_ld',
    completeness: timeline ? 'exact' : 'partial',
    notes: [],
  };
  if (references?.unknownGroups.length) {
    coverage.completeness = 'partial';
    for (const header of references.unknownGroups)
      coverage.notes.push(`Unrecognized Retsinformation reference group: ${header}`);
  }
  let sequence: VersionRow[];
  if (timeline) {
    const notes = new Set<string>();
    const missing = new Set(pending);
    const knownPending =
      references?.hasAmendmentGroup || anchor.metadata.relations.changed_by !== undefined;
    sequence = timeline.rows
      .map(({ is_anchor, ...row }, index) => {
        for (const note of [...row.coverage_before, ...row.coverage_after]) notes.add(note);
        if (index > timeline.anchorIndex) missing.delete(row.eli_path);
        const ref = direct.get(row.eli_path);
        return {
          ...(is_anchor && { ...anchor.document }),
          ...row,
          ...(ref?.published_on && { published_on: ref.published_on }),
          ...((index <= timeline.anchorIndex || knownPending) && {
            is_pending_amendment: index > timeline.anchorIndex && pending.has(row.eli_path),
          }),
        };
      })
      .reverse();
    if (notes.size > 0) {
      coverage.completeness = 'partial';
      coverage.notes.push(...notes);
    }
    if (!knownPending || missing.size > 0) {
      coverage.completeness = 'partial';
      coverage.notes.push(
        !knownPending
          ? 'Direct later-amendment links were unavailable for corroborating timeline entries.'
          : 'Some direct later-amendment links are absent after the anchor in the website timeline.',
      );
    }
  } else {
    const fallback = await fallbackVersions(anchor.metadata, later, request);
    sequence = fallback.rows;
    coverage.notes.push(
      standalone
        ? 'The sequence covers the executive order and its direct later-amendment links.'
        : 'The website timeline was unavailable. The ELI graph can omit historical records and timeline flags.',
      'Rows are ordered by descending canonical ELI publication year and document number, with canonical ELI as the tie-break.',
      ...fallback.notes,
    );
    if (later.length > 0) coverage.source = 'website_references_and_eli';
    if (standalone && references?.hasAmendmentGroup && references.unknownGroups.length === 0)
      coverage.completeness = 'exact';
  }
  const { rows, page, notices } = graphPage(sequence, input.offset, input.limit);
  const versions = await enrichGraphRows(rows, request, coverage.notes);
  const timelineAnchor = timeline?.rows[timeline.anchorIndex];
  if (sequence.length <= 1)
    notices.push('Use dklaw_get_document for the available text and its stated coverage.');
  return {
    ...publicResolution(anchor),
    document: {
      ...anchor.document,
      ...(timelineAnchor && { current_text: timelineAnchor.current_text }),
    },
    versions,
    coverage,
    ...page,
    notices: [...anchor.notices, ...notices],
  };
}
