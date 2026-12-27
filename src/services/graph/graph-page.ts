/**
 * @fileoverview Shared graph pagination, coverage and resolution contracts.
 * @module services/graph/graph-page
 */
import { z } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { DocumentSummary } from '../eli/document-summary.js';
import { metadata } from '../eli/metadata.js';
import {
  type ResolvedDocument,
  resolutionMissSchema,
  resolutionSuccessSchema,
} from '../eli/resolve.js';
import type { RequestContext } from '../retsinformation-http/source.js';

/** Common document identifier and offset pagination inputs. */
export const graphPageInput = {
  document: z
    .string()
    .describe(
      'Canonical ELI path or URL, accession number, dated or number/year Danish citation, bill session reference, Ombudsman citation, or exact popular title.',
    ),
  offset: z
    .int()
    .nonnegative()
    .default(0)
    .describe('Zero-based offset in the full filtered sequence.'),
  limit: z.int().positive().default(25).describe('Requested rows per page, capped at 100.'),
};

/** Graph provenance and scope of the returned total. */
export const graphCoverageSchema = z.object({
  source: z
    .enum(['website_timeline', 'website_references', 'website_references_and_eli', 'eli_json_ld'])
    .describe('Retsinformation source used for membership and ordering.'),
  completeness: z
    .enum(['exact', 'partial'])
    .describe('Whether the selected source covers the requested sequence.'),
  notes: z.array(z.string()).describe('Source gaps and limits on interpreting this result.'),
});
export type GraphCoverage = z.infer<typeof graphCoverageSchema>;

/** Flat public fields for either a resolution miss or a resolved graph page. */
export const graphPageOutput = {
  ...resolutionSuccessSchema.partial().shape,
  ...resolutionMissSchema.partial().shape,
  found: z.boolean().describe('Whether the requested document resolved for this operation.'),
  coverage: graphCoverageSchema.optional().describe('Source coverage of the resolved graph.'),
  offset: z.int().nonnegative().optional().describe('Applied offset.'),
  limit: z.int().positive().optional().describe('Applied page size.'),
  total: z
    .int()
    .nonnegative()
    .optional()
    .describe('Total matching rows within the stated source coverage.'),
  next_offset: z
    .int()
    .nonnegative()
    .nullable()
    .optional()
    .describe('Next offset, or null at the end.'),
};

/** Apply a page to a fully established graph sequence. */
export function graphPage<T>(items: readonly T[], offset: number, requestedLimit: number) {
  const limit = Math.min(requestedLimit, 100);
  const rows = items.slice(offset, offset + limit);
  const total = items.length;
  return {
    rows,
    page: {
      offset,
      limit,
      total,
      next_offset: offset + rows.length < total ? offset + rows.length : null,
    },
    notices: requestedLimit > limit ? ['The requested page size was capped at 100.'] : [],
  };
}

/** Strip internal graph metadata from a successful resolution. */
export function publicResolution({
  metadata: _,
  ...resolution
}: Extract<ResolvedDocument, { found: true }>) {
  return resolution;
}

/** Use an alternate source only for recoverable source failures and preserve cancellation. */
export async function available<T>(
  read: () => Promise<T>,
  request: RequestContext,
): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    request.signal.throwIfAborted();
    if (!(error instanceof McpError) || error.data?.reason !== 'source_unavailable') throw error;
    return null;
  }
}

/** Report an invalid website payload as a source failure. */
export function invalidWebsite(kind: string) {
  return serviceUnavailable(`Retsinformation returned an invalid ${kind} response.`, {
    reason: 'source_unavailable',
    retryable: false,
  });
}

/** Add source display fields to the selected rows without changing their identity or membership. */
export async function enrichGraphRows<T extends DocumentSummary>(
  rows: T[],
  request: RequestContext,
  notes: string[],
): Promise<T[]> {
  const records = new Map<string, DocumentSummary | null>();
  const pending = new Map(rows.filter((row) => !row.type).map((row) => [row.eli_path, row]));
  let incomplete = false;
  const targets = [...pending.values()];
  for (let offset = 0; offset < targets.length; offset += 2) {
    request.signal.throwIfAborted();
    if (request.deadlineAtMs - Date.now() < 17_000) {
      incomplete = true;
      break;
    }
    await Promise.all(
      targets.slice(offset, offset + 2).map(async (row) => {
        const graph = await available(() => metadata(row, request), request);
        records.set(row.eli_path, graph?.document ?? null);
        if (!graph) incomplete = true;
      }),
    );
  }
  if (incomplete)
    notes.push('Additional ELI display metadata was unavailable for some rows on this page.');
  return rows.map((row) => {
    const document = records.get(row.eli_path);
    return document ? { ...document, ...row } : row;
  });
}
