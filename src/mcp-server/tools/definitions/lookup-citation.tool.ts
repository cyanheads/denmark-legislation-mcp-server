/**
 * @fileoverview Resolve Danish citations and document identifiers in input order.
 * @module mcp-server/tools/definitions/lookup-citation.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

import { citationLookupSchema, lookupCitations } from '../../../services/eli/resolve.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

/** Resolve up to 25 citations to verified Retsinformation documents. */
export const lookupCitationTool = tool('dklaw_lookup_citation', {
  title: 'Look up Danish legal citations',
  description:
    'Resolve Danish legal citations, ELI paths or URLs, accession numbers, and exact popular titles. Preserves the cited version and supplies any terminal consolidation. Pass the canonical ELI and returned provision address to dklaw_get_provisions.',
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
      .max(25)
      .describe('One to 25 citation strings in the order to resolve them.'),
  }),
  output: z.object({
    results: z.array(citationLookupSchema).describe('One resolution per citation, in input order.'),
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
    return { results: await lookupCitations(input.citations, requestContext(ctx.signal)) };
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result, null, 2) }],
});
