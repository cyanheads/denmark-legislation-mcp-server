/**
 * @fileoverview Read Retsinformation's timeline and preserve its original placement notes.
 * @module services/graph/website-timeline
 */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { parseDanishDate } from '../eli/calendar.js';
import { documentSummarySchema, eliSchema } from '../eli/document-summary.js';
import { parseEli } from '../eli/identifier.js';
import { documentTypeById } from '../reference/document-types.js';
import { type RequestContext, readValidatedJson } from '../retsinformation-http/source.js';

/** The ELI types Retsinformation uses for consolidated texts. */
export const consolidationCodes = new Set(['LBKH', 'DSKH', 'ABK']);

/** One timeline record with flags and original source placement notes. */
export const versionRowSchema = documentSummarySchema
  .extend({
    is_current_consolidation: z
      .boolean()
      .optional()
      .describe(
        'The website marked this as the current nonhistorical consolidation for the chain.',
      ),
    is_pending_amendment: z
      .boolean()
      .optional()
      .describe('The record is linked as a later amendment to the selected version.'),
    is_main_law: z
      .boolean()
      .optional()
      .describe('The website marked this timeline entry as the main act.'),
    out_of_order: z
      .boolean()
      .optional()
      .describe('The website explicitly placed this entry out of chronological order.'),
    coverage_before: z
      .array(z.string())
      .optional()
      .describe('Website timeline notes placed before this item in the source sequence.'),
    coverage_after: z
      .array(z.string())
      .optional()
      .describe('Website timeline notes placed after this item in the source sequence.'),
    linked_from: z
      .array(
        eliSchema
          .extend({
            relation: z
              .enum(['consolidates', 'changed_by'])
              .describe('Direct predicate connecting the referring document to this row.'),
          })
          .describe('Canonical referring document and its direct predicate.'),
      )
      .optional()
      .describe('Direct source links found during fallback graph traversal.'),
  })
  .describe('One source-backed version or amendment in the chain.');
export type VersionRow = z.infer<typeof versionRowSchema>;

const timelineSchema = z.array(
  z.object({
    href: z.string(),
    shortName: z.string(),
    title: z.string().nullish(),
    documentType: z.string(),
    documentTypeId: z.int().positive(),
    signatureDate: z.string().nullish(),
    ressort: z.string().nullish(),
    isHistoric: z.boolean(),
    isMainLaw: z.boolean(),
    isCurrentDocument: z.boolean(),
    isOutOfOrder: z.boolean(),
    errorsBeforeItem: z.array(z.string()),
    errorsAfterItem: z.array(z.string()),
  }),
);

/** Read a verified timeline oldest first, or report a successful empty response. */
export function websiteTimeline(id: number, anchor: string, request: RequestContext) {
  return readValidatedJson(`/api/document/${id}/timeline`, request, (raw) =>
    normalizeTimeline(raw, anchor),
  );
}

function normalizeTimeline(raw: unknown, anchor: string) {
  const result = timelineSchema.safeParse(raw);
  if (!result.success) throw invalidTimeline();
  if (result.data.length === 0) return 'empty' as const;
  const rows = result.data.map((item) => {
    const eli = parseEli(item.href);
    const signedOn = item.signatureDate ? parseDanishDate(item.signatureDate, 'search') : undefined;
    if (!eli || signedOn === null) throw invalidTimeline();
    const type = documentTypeById(item.documentTypeId);
    return {
      ...eli,
      short_name: item.shortName,
      ...(item.title && { title: item.title }),
      ...(item.ressort && { ministry: item.ressort }),
      ...(signedOn && { signed_on: signedOn }),
      type: {
        id: item.documentTypeId,
        name: type?.name ?? item.documentType,
        ...(type?.code && { code: type.code }),
      },
      ...(type && { classification: type.classification }),
      current_text: !item.isHistoric,
      is_current_consolidation:
        item.isCurrentDocument &&
        !item.isHistoric &&
        consolidationCodes.has(type?.code?.toUpperCase() ?? ''),
      is_main_law: item.isMainLaw,
      out_of_order: item.isOutOfOrder,
      coverage_before: item.errorsBeforeItem,
      coverage_after: item.errorsAfterItem,
      is_anchor: item.isCurrentDocument,
    };
  });
  const anchorIndex = rows.findIndex((row) => row.eli_path === anchor && row.is_anchor);
  if (anchorIndex < 0) throw invalidTimeline();
  return { rows, anchorIndex };
}

function invalidTimeline() {
  return serviceUnavailable('Retsinformation returned an invalid timeline response.', {
    reason: 'source_unavailable',
    retryable: false,
  });
}
