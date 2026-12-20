/**
 * @fileoverview Page publications or recorded changes within a Danish calendar-date window.
 * @module mcp-server/tools/definitions/track-changes.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  changedItems,
  changeItemSchema,
  copenhagenNow,
  coverageSchema,
} from '../../../services/changes/change-feed.js';
import { publications } from '../../../services/changes/publications.js';
import { changeReasonSchema } from '../../../services/reference/change-reasons.js';
import {
  classificationSchema,
  resolveTypeFilters,
} from '../../../services/reference/document-types.js';
import { mediumSchema, mediumSearchId } from '../../../services/reference/media.js';
import { ministryFilterSchema, resolveMinistry } from '../../../services/reference/ministries.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

const filterFields = {
  from: z.iso.date().describe('First Copenhagen date, inclusive (YYYY-MM-DD).'),
  to: z.iso.date().describe('Last Copenhagen date, inclusive and no later than today.'),
  kind: z
    .enum(['published', 'changed'])
    .default('published')
    .describe(
      'Use published for new publications, changed for the latest event retained per document.',
    ),
  medium: mediumSchema
    .optional()
    .describe('ELI publication medium from dklaw_list_reference with topic media, such as lta.'),
  document_types: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .describe(
          'Result or routing code, Danish type name or alias, or BEK for ordinary, amending and commencement orders. Names tolerate dash, spacing and accent differences.',
        ),
    )
    .min(1)
    .optional()
    .describe('Filter publications by document type. See dklaw_list_reference.'),
  classification: classificationSchema
    .optional()
    .describe('Filter publications by category. Intersects with document_types.'),
  reasons: z
    .array(changeReasonSchema.describe('One Retsinformation change reason.'))
    .min(1)
    .optional()
    .describe('Filter changed documents. Default includes content changes and removals.'),
};

/** List publications or source-recorded changes within an inclusive Copenhagen date window. */
export const trackChangesTool = tool('dklaw_track_changes', {
  title: 'Track Danish legislation changes',
  description:
    'List Danish publications or changes in an inclusive date window. Filter publications by ministry, classification, or document type. Changed documents come from the Atom feed, which records only the latest change per document. Use the returned coverage to interpret incomplete windows and next_offset to continue.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    ...filterFields,
    ministry: ministryFilterSchema.describe(
      'Filter publications by ministry name or ID from dklaw_list_reference with topic ministries. Names tolerate dash, spacing and accent differences.',
    ),
    medium: z
      .preprocess(
        (value) => (typeof value === 'string' && !value.trim() ? undefined : value),
        filterFields.medium,
      )
      .describe(
        'ELI publication medium from topic media in dklaw_list_reference. Blank or omitted means all media.',
      ),
    offset: z
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe('Zero-based offset within the filtered window.'),
    limit: z
      .number()
      .int()
      .positive()
      .default(25)
      .describe('Requested rows per page, clamped to 100.'),
  }),
  output: z.object({
    items: z.array(changeItemSchema).describe('Matching rows, newest first.'),
    applied_filters: z
      .object({
        ...filterFields,
        ministry: z.string().optional().describe('Resolved Danish ministry or authority name.'),
        document_type_ids: z
          .array(z.int().positive())
          .optional()
          .describe(
            'Effective document type IDs when publication types or a classification are supplied.',
          ),
      })
      .describe('Effective date, mode and filters.'),
    coverage: coverageSchema,
    offset: z.number().describe('Applied offset.'),
    limit: z.number().describe('Applied page size.'),
    total: z.number().describe('Total matches in the covered source data.'),
    next_offset: z
      .number()
      .nullable()
      .describe('Offset of the next matching row, or null at the end.'),
    notices: z
      .array(z.string().describe('One result notice.'))
      .describe('Paging, filter and recovery guidance.'),
  }),
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Dates are reversed, in the future, or optional filters conflict with the requested mode.',
      recovery: 'Check the date range and choose filters for the selected kind.',
    },
    {
      reason: 'source_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      thrownBy: 'service',
      when: 'Retsinformation cannot return valid data for this window.',
      recovery: 'Retry later or narrow the date window and document types.',
    },
    {
      reason: 'source_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      thrownBy: 'service',
      when: 'Retsinformation is limiting requests.',
      recovery: 'Wait for the retry interval and repeat the request.',
    },
    {
      reason: 'window_changed',
      code: JsonRpcErrorCode.Conflict,
      thrownBy: 'service',
      when: 'The live publication window shifted during paging.',
      recovery: 'Restart at offset zero with the same date range.',
    },
  ],
  async handler({ offset, limit: requested, ministry: requestedMinistry, ...input }, ctx) {
    if (input.from > input.to || input.to > copenhagenNow().date)
      throw ctx.fail(
        'invalid_filter',
        'The date window must be ordered and end on or before today in Copenhagen.',
      );
    if (
      (input.kind === 'changed' &&
        (input.document_types ||
          input.classification ||
          (requestedMinistry !== undefined && requestedMinistry !== ''))) ||
      (input.kind === 'published' && input.reasons)
    )
      throw ctx.fail(
        'invalid_filter',
        'document_types, classification and ministry apply to publications. reasons applies to changes.',
      );
    const limit = Math.min(requested, 100);
    const notices: string[] = [];
    if (requested > limit) notices.push('The page size was clamped to 100 rows.');
    const request = requestContext(ctx.signal);
    if (input.kind === 'changed') {
      const reasons = input.reasons ?? [
        'DocumentContentChanged',
        'DocumentMetadataChangedAndDocumentContentChanged',
        'RemovedDocument',
      ];
      if (!input.reasons)
        notices.push(
          'Content changes and removals are included. Request other reasons explicitly.',
        );
      const result = await changedItems(input.from, input.to, input.medium, reasons, request);
      const total = result.items.length;
      if (!total) notices.push('Check the covered dates, widen the window, or remove filters.');
      return {
        items: result.items.slice(offset, offset + limit),
        applied_filters: { ...input, reasons },
        coverage: result.coverage,
        offset,
        limit,
        total,
        next_offset: offset + limit < total ? offset + limit : null,
        notices,
      };
    }
    const ministry =
      requestedMinistry === undefined || requestedMinistry === ''
        ? undefined
        : resolveMinistry(requestedMinistry);
    const typeIds = resolveTypeFilters(input.document_types, input.classification);
    const query = new URLSearchParams();
    if (input.medium) query.set('ppm', String(mediumSearchId(input.medium)));
    if (ministry) query.set('r', String(ministry.id));
    for (const id of typeIds ?? []) query.append('dt', String(id));
    const { items, total } =
      typeIds?.length === 0
        ? { items: [], total: 0 }
        : await publications(input.from, input.to, query, offset, limit, request);
    if (!total) notices.push('Widen the date window or remove publication filters.');
    return {
      items,
      applied_filters: {
        ...input,
        ministry: ministry?.name,
        ...(typeIds !== undefined && { document_type_ids: typeIds }),
      },
      coverage: {
        source: 'website_search' as const,
        completeness: 'exact' as const,
        date_basis: 'publication_date' as const,
        notes: [],
      },
      offset,
      limit,
      total,
      next_offset: offset + items.length < total ? offset + items.length : null,
      notices,
    };
  },
  format: (output) => [{ type: 'text', text: JSON.stringify(output, null, 2) }],
});
