/**
 * @fileoverview Identify changed, added and removed provisions between Danish consolidations.
 * @module mcp-server/tools/definitions/compare-versions.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { documentInput } from '../../../services/document/document-result.js';
import { compareVersions } from '../../../services/document-text/compare-versions.js';
import { documentSummarySchema } from '../../../services/eli/document-summary.js';
import { resolutionMissSchema, resolutionSuccessSchema } from '../../../services/eli/resolve.js';
import { graphPageInput } from '../../../services/graph/graph-page.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

const entry = z.object({
  address: z.string().describe('Section address or annex label in the compared revisions.'),
  change: z
    .enum(['changed', 'added', 'removed'])
    .describe('Difference relative to the earlier edition.'),
});

/** Compare cited editions as given, without advancing either to the current version. */
export const compareVersionsTool = tool('dklaw_compare_versions', {
  title: 'Compare Danish law revisions',
  description:
    'Compare a consolidated act with its previous consolidation or original act, or supply an earlier base from dklaw_list_versions. Both editions must have LexDania text. Compare main provisions and annexes by address, ignoring whitespace differences and historical commencement blocks. The first page indexes all differences. Follow next_offset for more texts. Use dklaw_get_relations to trace amending acts and check commencement separately.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    document: documentInput.describe(
      'Newer consolidation as cited. Use its canonical ELI from dklaw_list_versions to select an exact revision.',
    ),
    base: documentInput
      .optional()
      .describe(
        'Earlier consolidation or original act of the same law, read as given. Defaults to the verified predecessor.',
      ),
    offset: graphPageInput.offset,
    limit: z
      .int()
      .positive()
      .default(10)
      .describe('Differences per page, default 10 and capped at 100.'),
  }),
  output: z.object({
    ...resolutionSuccessSchema.partial().shape,
    ...resolutionMissSchema.partial().shape,
    found: z.boolean().describe('Whether both document identifiers resolved.'),
    base: documentSummarySchema.optional().describe('Earlier edition compared against document.'),
    counts: z
      .object({
        changed: z.int().nonnegative().describe('Addresses with different text.'),
        added: z.int().nonnegative().describe('Addresses in the newer edition only.'),
        removed: z.int().nonnegative().describe('Addresses in the earlier edition only.'),
      })
      .optional()
      .describe('Counts for the whole comparison.'),
    index: z
      .array(entry.describe('One differing address and its change.'))
      .optional()
      .describe('Complete difference index at offset zero, in page order.'),
    differences: z
      .array(
        entry
          .extend({
            before: z.string().optional().describe('Earlier text, absent for an added part.'),
            after: z.string().optional().describe('Newer text, absent for a removed part.'),
          })
          .describe('A main provision or annex with its published text.'),
      )
      .optional()
      .describe('Page in newer document order followed by removals in earlier document order.'),
    total: z.int().nonnegative().optional().describe('Total differing addresses.'),
    offset: z.int().nonnegative().optional().describe('Zero-based offset into the differences.'),
    limit: z.int().positive().optional().describe('Applied page size.'),
    next_offset: z
      .int()
      .nonnegative()
      .nullable()
      .optional()
      .describe('Next offset for this pair of revisions, or null at the end.'),
  }),
  errors: [
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'The document or base identifier is malformed.',
      recovery: 'Check both identifiers against dklaw_list_reference with topic identifiers.',
    },
    {
      reason: 'not_comparable',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'The revisions are incompatible or lack uniquely labelled LexDania parts.',
      recovery:
        'Choose a consolidation and an earlier edition from dklaw_list_versions. Read individual texts with dklaw_get_provisions when section comparison is unavailable.',
    },
    {
      reason: 'source_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      thrownBy: 'service',
      when: 'A source record, chronology or text cannot be verified.',
      recovery: 'Retry with the same ELIs or inspect the timeline with dklaw_list_versions.',
    },
    {
      reason: 'source_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      thrownBy: 'service',
      when: 'Retsinformation is limiting requests.',
      recovery: 'Wait for the retry interval and repeat the comparison.',
    },
  ],
  handler(input, ctx) {
    return compareVersions(input, requestContext(ctx.signal));
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result, null, 2) }],
});
