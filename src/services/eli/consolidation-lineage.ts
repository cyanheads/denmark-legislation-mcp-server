/**
 * @fileoverview Corroborate same-act consolidation edges with publisher timelines.
 */
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { consolidationCodes, websiteTimeline } from '../graph/website-timeline.js';
import type { RequestContext } from '../retsinformation-http/source.js';
import { internalId } from '../website/document.js';
import type { EliMetadata } from './metadata.js';

type Timeline = NonNullable<Awaited<ReturnType<typeof websiteTimeline>>>;

/** Corroborate each edge using cached timelines, distinguishing an empty candidate timeline. */
export function consolidationLineage(request: RequestContext) {
  const timelines = new Map<string, Promise<Timeline>>();
  function timeline(graph: EliMetadata) {
    const path = graph.document.eli_path;
    let pending = timelines.get(path);
    if (!pending) {
      pending = internalId(graph, request).then(async (id) => {
        const found = await websiteTimeline(id, path, request);
        if (!found) throw unverified();
        return found;
      });
      timelines.set(path, pending);
    }
    return pending;
  }

  return async (previous: EliMetadata, candidate: EliMetadata): Promise<boolean | 'empty'> => {
    const candidateCode = candidate.document.type?.code;
    if (candidateCode && !consolidationCodes.has(candidateCode.toUpperCase())) return false;
    const next = await timeline(candidate);
    if (next === 'empty') return next;
    const candidateRow = next.rows[next.anchorIndex];
    if (!candidateRow?.type.code || !consolidationCodes.has(candidateRow.type.code.toUpperCase()))
      throw unverified();

    const previousPath = previous.document.eli_path;
    const previousRows = next.rows.filter((row) => row.eli_path === previousPath);
    let previousCode =
      previous.document.type?.code ?? previousRows.find((row) => row.type.code)?.type.code;
    if (!previousCode) {
      const prior = await timeline(previous);
      if (prior === 'empty') throw unverified();
      previousCode = prior.rows[prior.anchorIndex]?.type.code;
      if (!previousCode) throw unverified();
    }
    if (!consolidationCodes.has(previousCode.toUpperCase())) {
      if (previousRows.length > 0) return previousRows.some((row) => row.is_main_law);
      throw unverified();
    }

    const prior = await timeline(previous);
    if (prior === 'empty') throw unverified();
    const priorPrincipals = prior.rows.filter((row) => row.is_main_law);
    const nextPrincipals = next.rows.filter((row) => row.is_main_law);
    if (priorPrincipals.length > 0 && nextPrincipals.length > 0) {
      return priorPrincipals.some((priorRow) =>
        nextPrincipals.some((nextRow) => nextRow.eli_path === priorRow.eli_path),
      );
    }
    if (
      previousRows.some((row) => consolidationCodes.has(row.type.code?.toUpperCase() ?? '')) &&
      candidate.relations.consolidates?.some((edge) => edge.eli_path === previousPath)
    )
      return true;
    throw unverified();
  };
}

function unverified() {
  return serviceUnavailable(
    'Retsinformation could not verify the linked consolidation’s lineage.',
    {
      reason: 'source_unavailable',
      retryable: false,
    },
  );
}
