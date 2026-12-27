/**
 * @fileoverview Read Danish provisions, annexes and selector-based document text.
 * @module mcp-server/tools/definitions/get-provisions.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdownImage, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { documentContext } from '../../../services/document/document-metadata.js';
import {
  documentInput,
  documentVersion,
  getProvisionsResult,
} from '../../../services/document/document-result.js';
import { loadDocumentText } from '../../../services/document/load-document-text.js';
import {
  readDocumentParts,
  validateTextSelector,
} from '../../../services/document-text/document-text-service.js';
import { findText, normalizePhrase } from '../../../services/document-text/find-text.js';
import { resolve } from '../../../services/eli/resolve.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

const provisionBatchSize = 10;
const argumentList = new Intl.ListFormat('en', { type: 'conjunction' });

/** Read exact source addresses or page a pinned text selection in Unicode code points. */
export const getProvisionsTool = tool('dklaw_get_provisions', {
  title: 'Read Danish legal provisions',
  description:
    'Read Danish provisions, chapters, annexes, or a body text page, or find a phrase in one revision. Use Danish addresses such as § 1 a, stk. 2, nr. 1, litra a. For any returned selector, send it with the result’s canonical ELI as document and version as_given. Send next_offset as offset to continue in the same mode. Check pending amendments and their commencement clauses separately.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    document: documentInput,
    version: documentVersion
      .default('current')
      .describe(
        'Follow verified consolidation links or retain the cited revision. Defaults to current.',
      ),
    provisions: z
      .array(
        z
          .string()
          .describe(
            'Danish § address, range or pair (§§ 15 c og 15 d), Kapitel number, or Bilag number or letter. Copy labels from dklaw_get_document outlines. A terminal sentence qualifier such as 2. pkt. selects the whole containing unit without checking whether that sentence exists.',
          ),
      )
      .min(1)
      .optional()
      .describe(
        'Ordered Danish addresses. Reads the first ten per call. Omit selector, offset, and limit when using addresses.',
      ),
    find: z
      .string()
      .optional()
      .describe(
        'Literal substring in this document, including inside compounds. Ignores case, Unicode composition, whitespace and dash variants. Omit selector and provisions.',
      ),
    selector: z
      .string()
      .trim()
      .optional()
      .describe(
        'Versioned selector from dklaw_get_document or dklaw_get_provisions. Without find or addresses, a blank or omitted selector reads the first page of the body.',
      ),
    offset: z
      .int()
      .nonnegative()
      .optional()
      .describe(
        'Selector or find mode only. Zero-based offset in matching parts for find, or Unicode code points for a text page. Defaults to zero. Text continuation requires a versioned selector.',
      ),
    limit: z
      .int()
      .positive()
      .optional()
      .describe(
        'Selector or find mode only. Matching parts per find page (default 25, maximum 100) or Unicode code points per text page (default 12000).',
      ),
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
      when: 'A find phrase is empty, selection modes conflict, addresses include paging arguments, or a selector is malformed or unpinned for continuation.',
      recovery:
        'Use dklaw_list_reference with topic provisions or copy a selector from dklaw_get_document. Use outline provisions there to page exact provision selectors.',
    },
    {
      reason: 'selector_changed',
      code: JsonRpcErrorCode.Conflict,
      thrownBy: 'service',
      when: 'Document text or revision changed since the selector was issued.',
      recovery:
        'Refresh the selectors with dklaw_get_document (outline provisions for provision selectors), or restart a body read at offset 0. Use the returned canonical ELI and version as_given for a versioned selector.',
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
    const { offset, limit, selector } = input;
    const provisions = input.provisions?.slice(0, provisionBatchSize);
    const remaining = input.provisions?.slice(provisionBatchSize);
    const phrase = input.find === undefined ? undefined : normalizePhrase(input.find);
    if (phrase !== undefined) {
      if (!phrase || provisions || selector)
        throw ctx.fail(
          'invalid_provision_request',
          'Use a nonblank find phrase without provisions or selector.',
          {
            recovery: {
              hint: 'Send find with the phrase alone, or omit find to read provisions or a selector.',
            },
          },
        );
    } else if (provisions) {
      const supplied = [
        ...(selector ? ['selector'] : []),
        ...(offset !== undefined ? ['offset'] : []),
        ...(limit !== undefined ? ['limit'] : []),
      ];
      if (supplied.length > 0) {
        const names = argumentList.format(supplied);
        throw ctx.fail(
          'invalid_provision_request',
          `The provisions argument cannot be combined with ${names}.`,
          {
            recovery: {
              hint: `Remove ${names} to read the addresses in provisions, or omit provisions to read a selector page.`,
            },
          },
        );
      }
    } else {
      validateTextSelector(selector || 'body', offset ?? 0);
    }
    const request = requestContext(ctx.signal);
    const resolved = await resolve(input.document, input.version, request);
    if (!resolved.found) return resolved;
    const graph = resolved.metadata;
    const source = await loadDocumentText(graph, request, 'text');
    const { common } = await documentContext(
      resolved,
      source,
      input.version,
      'provisions',
      request,
    );
    if (phrase && source.tree) {
      const matches = findText(source.tree, phrase, offset, limit, graph.document.eli_path);
      return { ...common, ...matches, notices: [...common.notices, ...matches.notices] };
    }
    const results = readDocumentParts(
      source.tree,
      provisions,
      selector || 'body',
      offset,
      limit,
      common.notices,
    );
    return {
      ...common,
      results,
      ...(remaining?.length && {
        remaining_provisions: remaining,
        batch_guidance:
          'Call dklaw_get_provisions again with the same document and version and use remaining_provisions as provisions.',
      }),
      has_more:
        Boolean(remaining?.length) ||
        results.some(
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
