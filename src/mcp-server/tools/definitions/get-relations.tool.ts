/**
 * @fileoverview Page the explicit relationships of an exact Danish document.
 * @module mcp-server/tools/definitions/get-relations.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { graphPageInput, graphPageOutput } from '../../../services/graph/graph-page.js';
import { getDocumentRelations, relationFiltersSchema } from '../../../services/graph/relations.js';
import { relationRowSchema } from '../../../services/graph/website-references.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

/** Read categorized links and source provenance for a specific Danish document. */
export const getRelationsTool = tool('dklaw_get_relations', {
  title: 'Get Danish document relationships',
  description:
    'Read amendment, consolidation, legal basis, decision, Ombudsman statement and follow-up, commencement, shared EU implementation, shared EU document reference, and publication exemption links for the document as supplied. Groups follow the order of the relation choices. Use status all to include historical subordinate rules and unclassified basis links, and next_offset to continue.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    ...graphPageInput,
    ...relationFiltersSchema.shape,
    relation: z
      .preprocess(
        (value) => (typeof value === 'string' ? value.trim() || undefined : value),
        relationFiltersSchema.shape.relation,
      )
      .describe('Return only this relationship kind. Omit to see all relationship groups.'),
  }),
  output: z.object({
    ...graphPageOutput,
    relations: z
      .array(relationRowSchema)
      .optional()
      .describe('Page of matching relationships in source group order.'),
    applied_filters: relationFiltersSchema
      .optional()
      .describe('Relationship and status filters applied to the full source sequence.'),
  }),
  errors: [
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The document identifier syntax is malformed.',
      recovery: 'Use dklaw_list_reference with topic identifiers to check the accepted forms.',
      thrownBy: 'service',
    },
    {
      reason: 'source_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Retsinformation could not verify the document or its relationship graph.',
      recovery: 'Retry later or use dklaw_list_reference to check source coverage.',
      thrownBy: 'service',
    },
    {
      reason: 'source_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'Retsinformation returned HTTP 429 after a retry.',
      recovery: 'Wait for the retry interval and repeat the call.',
      thrownBy: 'service',
    },
  ],
  handler(input, ctx) {
    return getDocumentRelations(input, requestContext(ctx.signal));
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result, null, 2) }],
});
