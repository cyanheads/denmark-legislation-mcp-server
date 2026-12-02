/**
 * @fileoverview Read Danish provisions, annexes and selector-based document text.
 * @module mcp-server/tools/definitions/get-provisions.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdownImage, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import {
  documentIdentity,
  pendingAmendments,
} from '../../../services/document/document-metadata.js';
import {
  documentInput,
  documentVersion,
  getProvisionsResult,
} from '../../../services/document/document-result.js';
import { loadDocumentText } from '../../../services/document/load-document-text.js';
import {
  selectAddress,
  selectText,
  validateTextSelector,
} from '../../../services/document-text/document-text-service.js';
import { parseProvisionAddress } from '../../../services/document-text/provision-address.js';
import { resolve } from '../../../services/eli/resolve.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

/** Read exact source addresses or page a pinned text selection in Unicode code points. */
export const getProvisionsTool = tool('dklaw_get_provisions', {
  title: 'Read Danish legal provisions',
  description:
    'Read Danish provisions, chapters, annexes, or a body text page. Use Danish addresses such as § 1 a, stk. 2, nr. 1, litra a. To read an outline selector from dklaw_get_document, use the returned canonical ELI and version as_given. For the next page, also send next_offset as offset. Check the pending amendments and their commencement clauses separately.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    document: documentInput,
    version: documentVersion
      .default('current')
      .describe(
        'Follow verified consolidation links or retain the cited revision. Defaults to current.',
      ),
    provisions: z
      .array(z.string().describe('Danish § address, Kapitel number, or Bilag number.'))
      .min(1)
      .max(10)
      .optional()
      .describe(
        'One to ten ordered Danish addresses. Omit selector, offset, and limit when using addresses.',
      ),
    selector: z
      .string()
      .optional()
      .describe(
        'Versioned selector from dklaw_get_document or a previous page, or body for the first page. Defaults to body when addresses are omitted.',
      ),
    offset: z
      .int()
      .nonnegative()
      .optional()
      .describe(
        'Zero-based Unicode code point offset, default zero. Use a versioned selector for nonzero offsets.',
      ),
    limit: z
      .int()
      .positive()
      .optional()
      .describe('Maximum Unicode code points in a selector page, default 12000.'),
  }),
  output: getProvisionsResult,
  errors: [
    {
      reason: 'invalid_identifier',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'An explicit document identifier has invalid syntax.',
      recovery: 'Use dklaw_list_reference with topic identifiers to check the accepted forms.',
    },
    {
      reason: 'invalid_provision_request',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'Address mode was combined with selector or page arguments, or an address or selector was malformed.',
      recovery:
        'Use dklaw_list_reference with topic provisions or copy a selector from dklaw_get_document.',
    },
    {
      reason: 'selector_changed',
      code: JsonRpcErrorCode.Conflict,
      thrownBy: 'service',
      when: 'Document text or revision changed since the selector was issued.',
      recovery: 'Refresh the selectors with dklaw_get_document and retry dklaw_get_provisions.',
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
    const { provisions, offset, limit } = input;
    const selector = input.selector ?? 'body';
    if (provisions) {
      if (input.selector !== undefined || offset !== undefined || limit !== undefined) {
        throw ctx.fail(
          'invalid_provision_request',
          'Use either provisions or selector pagination.',
        );
      }
      if (provisions.some((address) => !parseProvisionAddress(address))) {
        throw ctx.fail(
          'invalid_provision_request',
          'One or more Danish provision addresses have invalid syntax.',
        );
      }
    } else {
      validateTextSelector(selector, offset ?? 0);
    }
    const request = requestContext(ctx.signal);
    const resolved = await resolve(input.document, input.version, request);
    if (!resolved.found) return resolved;
    const graph = resolved.metadata;
    const source = await loadDocumentText(graph, request, true);
    const identity = documentIdentity(resolved, source.parsed, source.website);
    identity.notices.push(...source.notices);
    const tree = source.tree;
    const results = !tree
      ? [
          {
            kind: 'unavailable' as const,
            guidance:
              'Retry later or open the canonical Retsinformation page and available source formats.',
          },
        ]
      : provisions && tree.kind === 'lex_dania'
        ? provisions.map((address) => selectAddress(tree, address))
        : [selectText(tree, selector, offset, limit)];
    return {
      ...identity,
      version: input.version,
      pending_amendments: await pendingAmendments(graph, source.parsed, request, identity.notices),
      links: graph.links,
      results,
      has_more: results.some(
        (result) =>
          result.kind === 'outline' || ('page' in result && result.page.next_offset !== null),
      ),
    };
  },
  format: (result) => [
    { type: 'text', text: JSON.stringify(result, null, 2) },
    ...(result.links ?? []).map((link) => ({
      type: 'text' as const,
      text: markdownLink(link.label, link.url),
    })),
    ...(result.results ?? []).flatMap((part) =>
      'attachments' in part
        ? part.attachments.map((item) => ({
            type: 'text' as const,
            text:
              item.kind === 'image'
                ? markdownImage(item.label ?? '', item.url)
                : markdownLink(item.label ?? item.url, item.url),
          }))
        : [],
    ),
  ],
});
