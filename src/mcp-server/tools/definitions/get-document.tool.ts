/**
 * @fileoverview Read canonical Danish document metadata and text selectors.
 * @module mcp-server/tools/definitions/get-document.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdownLink } from '@cyanheads/mcp-ts-core/utils';
import {
  additionalMetadata,
  documentIdentity,
  parliamentaryHistory,
  pendingAmendments,
  relationCounts,
} from '../../../services/document/document-metadata.js';
import {
  documentInput,
  documentVersion,
  getDocumentResult,
} from '../../../services/document/document-result.js';
import {
  loadDocumentText,
  readWebsiteDocument,
} from '../../../services/document/load-document-text.js';
import {
  getOutline,
  legacyTextGuidance,
} from '../../../services/document-text/document-text-service.js';
import { resolve } from '../../../services/eli/resolve.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

/** Get document metadata and the selectors needed to read its publisher text. */
export const getDocumentTool = tool('dklaw_get_document', {
  title: 'Get Danish legal document',
  description:
    'Read Retsinformation metadata, source links, pending amendments, and the outline of a Danish legal document. Read outline text with dklaw_get_provisions using the selected outline selector, the returned canonical ELI as document, and version as_given. Choose current to follow verified consolidation links and include bill_history to retrieve parliamentary steps when available.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    document: documentInput,
    version: documentVersion
      .default('as_given')
      .describe(
        'Keep the cited revision or follow verified consolidation links to the current consolidation. Defaults to as_given.',
      ),
    include: z
      .array(z.literal('bill_history'))
      .max(1)
      .optional()
      .describe('Include website parliamentary history and the historical cause if reported.'),
  }),
  output: getDocumentResult,
  errors: [
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'An explicit document identifier has invalid syntax.',
      recovery: 'Use dklaw_list_reference with topic identifiers to check the accepted forms.',
    },
    {
      reason: 'source_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      thrownBy: 'service',
      when: 'Retsinformation could not verify the document or a linked consolidation.',
      recovery:
        'Retry the same tool later or use dklaw_list_reference to check the source coverage.',
    },
    {
      reason: 'source_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      thrownBy: 'service',
      when: 'Retsinformation returned HTTP 429 after its retry policy.',
      recovery:
        'After the retry interval, repeat the call or use dklaw_list_reference for source coverage.',
    },
  ],
  async handler(input, ctx) {
    const request = requestContext(ctx.signal);
    const resolved = await resolve(input.document, input.version, request);
    if (!resolved.found) return resolved;
    const graph = resolved.metadata;
    const includeHistory = Boolean(input.include?.includes('bill_history'));
    const [source, website] = await Promise.all([
      loadDocumentText(graph, request, false),
      includeHistory ? readWebsiteDocument(graph, request) : null,
    ]);
    const identity = documentIdentity(resolved, source.parsed, website ?? undefined);
    identity.notices.push(...source.notices);
    const outline =
      source.tree && source.parsed?.kind === 'lex_dania'
        ? getOutline(source.tree)
        : source.parsed?.kind === 'legacy_text'
          ? { kind: 'legacy_text' as const, guidance: legacyTextGuidance }
          : {
              kind: 'unavailable' as const,
              guidance:
                'Retry the outline later or use dklaw_get_provisions to check for readable website text.',
            };
    const amendments = await pendingAmendments(graph, source.parsed, request, identity.notices);
    const parliamentary = source.parsed?.metadata.parliamentary;
    return {
      ...identity,
      version: input.version,
      metadata: additionalMetadata(graph, source.parsed, website ?? undefined),
      outline,
      pending_amendments: amendments,
      relation_counts: relationCounts(graph),
      links: graph.links,
      ...(includeHistory && parliamentaryHistory(website, identity.notices)),
      ...(parliamentary && { parliamentary_metadata: parliamentary }),
    };
  },
  format: (result) => [
    { type: 'text', text: JSON.stringify(result, null, 2) },
    ...(result.links ?? []).map((link) => ({
      type: 'text' as const,
      text: markdownLink(link.label, link.url),
    })),
  ],
});
