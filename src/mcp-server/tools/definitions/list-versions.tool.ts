/**
 * @fileoverview Page Danish consolidations and amending acts.
 * @module mcp-server/tools/definitions/list-versions.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { graphPageInput, graphPageOutput } from '../../../services/graph/graph-page.js';
import { listDocumentVersions } from '../../../services/graph/versions.js';
import { versionRowSchema } from '../../../services/graph/website-timeline.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

/** List the consolidations and amendments for a Danish law or executive order. */
export const listVersionsTool = tool('dklaw_list_versions', {
  title: 'List Danish law versions',
  description:
    'Trace a Danish law to its terminal consolidation and list the source timeline newest first, or list direct amendments to an executive order. Pending amendments are direct later links; read their commencement clauses before interpreting effective dates. Use next_offset to continue within the stated coverage.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object(graphPageInput),
  output: z.object({
    ...graphPageOutput,
    versions: z
      .array(versionRowSchema)
      .optional()
      .describe('Page of source-backed versions and amendments.'),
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
      when: 'Retsinformation is unavailable or fallback version discovery is still in progress.',
      recovery: 'Retry dklaw_list_versions with the same document to resume discovery.',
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
    return listDocumentVersions(input, requestContext(ctx.signal));
  },
  format: (result) => [{ type: 'text', text: JSON.stringify(result, null, 2) }],
});
