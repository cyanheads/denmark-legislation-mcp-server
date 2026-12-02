/**
 * @fileoverview Resolve Danish citations and document identifiers in input order.
 * @module mcp-server/tools/definitions/lookup-citation.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

import { citationLookupSchema, lookupCitations } from '../../../services/eli/resolve.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

const citationBatchSize = 25;

/** Resolve up to 25 citations to verified Retsinformation documents. */
export const lookupCitationTool = tool('dklaw_lookup_citation', {
  title: 'Look up Danish legal citations',
  description:
    'Resolve Danish legal citations, ELI paths or URLs, accession numbers, and exact popular titles. Results preserve the cited version and supply any linked terminal consolidation. To read a returned provision address in the cited revision, call dklaw_get_provisions with the canonical ELI as document, version as_given, and the address in provisions.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    citations: z
      .array(
        z
          .string()
          .refine((citation) => citation.trim().length > 0, 'Citation must not be blank.')
          .describe(
            'ELI link, accession, Danish dated citation or exact popular title, optionally followed by a § address.',
          ),
      )
      .min(1)
      .describe('Ordered citation strings. Resolves the first 25 per call.'),
  }),
  output: z.object({
    results: z
      .array(citationLookupSchema)
      .describe('One resolution per processed citation, in input order.'),
    remaining_citations: z
      .array(z.string().describe('Original citation string.'))
      .optional()
      .describe('Unprocessed citations in input order, present when the batch exceeds 25.'),
    batch_guidance: z.string().optional().describe('How to resolve the remaining citations.'),
  }),
  errors: [
    {
      reason: 'source_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Retsinformation could not verify the document or a linked consolidation.',
      recovery:
        'Retry the same tool later or use dklaw_list_reference to check the source coverage.',
      thrownBy: 'service',
    },
    {
      reason: 'source_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'Retsinformation returned HTTP 429 after a retry.',
      recovery:
        'After the retry interval, repeat the call or use dklaw_list_reference for source coverage.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const results = await lookupCitations(
      input.citations.slice(0, citationBatchSize),
      requestContext(ctx.signal),
    );
    if (input.citations.length <= citationBatchSize) return { results };
    return {
      results,
      remaining_citations: input.citations.slice(citationBatchSize),
      batch_guidance: 'Call dklaw_lookup_citation again with remaining_citations as citations.',
    };
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result, null, 2) }],
});
