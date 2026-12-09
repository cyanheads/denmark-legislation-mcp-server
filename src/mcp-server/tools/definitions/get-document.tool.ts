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
  optionalSuccessor,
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
  parseVersionedSelector,
} from '../../../services/document-text/document-text-service.js';
import { resolve } from '../../../services/eli/resolve.js';
import { requestContext } from '../../../services/retsinformation-http/source.js';

const argumentList = new Intl.ListFormat('en', { type: 'conjunction' });

/** Get document metadata and the selectors needed to read its publisher text. */
export const getDocumentTool = tool('dklaw_get_document', {
  title: 'Get Danish legal document',
  description:
    'Read Retsinformation metadata, source links, pending amendments, and section selectors. Request outline provisions for a page of exact provision selectors, or outline none to omit the outline. Use the returned canonical ELI as document and version as_given to continue paging or read text with dklaw_get_provisions. Choose current to follow verified consolidation links and include bill_history to retrieve parliamentary steps when available.',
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
    outline: z
      .enum(['sections', 'provisions', 'none'])
      .default('sections')
      .describe(
        'Show section selectors by default, page exact provision selectors with provisions, or omit the outline with none. Provision mode includes sections only on the unscoped first page.',
      ),
    section_selector: z
      .string()
      .trim()
      .optional()
      .describe(
        'Provision mode only. Limit results to descendants of this revision’s section selector.',
      ),
    offset: z
      .int()
      .nonnegative()
      .optional()
      .describe('Provision mode only. Zero-based provision row offset, default zero.'),
    limit: z
      .int()
      .positive()
      .optional()
      .describe('Provision mode only. Provision rows per page, default 25 and capped at 100.'),
  }),
  output: getDocumentResult,
  errors: [
    {
      reason: 'invalid_outline_request',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Provision paging arguments require provision mode, and a scope selector must identify a section of the resolved outline.',
      recovery:
        'Use outline provisions with offset, limit, or a selector from outline.sections. Omit those arguments for the default outline.',
    },
    {
      reason: 'selector_changed',
      code: JsonRpcErrorCode.Conflict,
      thrownBy: 'service',
      when: 'The section selector does not match the text or revision resolved by this call.',
      recovery:
        'Refresh the section selector, then retry with the returned canonical ELI and version as_given.',
    },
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
    const { offset, limit, section_selector: sectionSelector } = input;
    const supplied = [
      ...(sectionSelector ? ['section_selector'] : []),
      ...(offset !== undefined ? ['offset'] : []),
      ...(limit !== undefined ? ['limit'] : []),
    ];
    if (input.outline !== 'provisions' && supplied.length > 0) {
      const names = argumentList.format(supplied);
      throw ctx.fail(
        'invalid_outline_request',
        `Only outline: "provisions" accepts ${names}; this call requested outline: "${input.outline}".`,
        {
          recovery: {
            hint: `Send outline: "provisions" to page provision rows with ${names}, or remove ${names} to keep outline: "${input.outline}".`,
          },
        },
      );
    }
    const section = sectionSelector ? parseVersionedSelector(sectionSelector) : null;
    if (sectionSelector && !section) {
      throw ctx.fail(
        'invalid_outline_request',
        'Use a versioned section selector from this document’s outline.',
      );
    }
    const request = requestContext(ctx.signal);
    const resolved = await resolve(input.document, input.version, request);
    if (!resolved.found) return resolved;
    const graph = resolved.metadata;
    const includeHistory = Boolean(input.include?.includes('bill_history'));
    const [source, website, successor] = await Promise.all([
      loadDocumentText(graph, request, false),
      includeHistory ? readWebsiteDocument(graph, request) : null,
      input.version === 'as_given' ? optionalSuccessor(graph, request) : undefined,
    ]);
    const identity = documentIdentity(resolved, source.parsed, website ?? undefined);
    identity.notices.push(...source.notices);
    if (successor === 'unverified') {
      identity.notices.push(
        'Retsinformation lists a consolidation link, but the server could not verify whether it supersedes this document. Call dklaw_get_relations on this document with relation consolidated_by to inspect the source link.',
      );
    }
    const lexDania =
      input.outline !== 'none' && source.tree && source.parsed?.kind === 'lex_dania'
        ? getOutline(
            source.tree,
            input.outline === 'provisions'
              ? {
                  mode: 'provisions',
                  offset: offset ?? 0,
                  limit: limit ?? 25,
                  ...(section && { section }),
                }
              : { mode: 'sections' },
          )
        : undefined;
    if (source.parsed?.kind === 'legacy_text' && section) {
      throw ctx.fail(
        'invalid_outline_request',
        'The section_selector argument does not apply to legacy text, which has no sections.',
        {
          recovery: {
            hint: 'Remove section_selector, and read the legacy text with dklaw_get_provisions and selector: "body".',
          },
        },
      );
    }
    if (lexDania) identity.notices.push(...lexDania.notices);
    const outline =
      input.outline === 'none'
        ? {
            kind: 'none' as const,
            guidance:
              'Request outline: "sections" for section selectors or outline: "provisions" for provision rows.',
          }
        : (lexDania?.outline ??
          (source.parsed?.kind === 'legacy_text'
            ? { kind: 'legacy_text' as const, guidance: legacyTextGuidance }
            : {
                kind: 'unavailable' as const,
                guidance:
                  'Retry the outline later or use dklaw_get_provisions to check for readable website text.',
              }));
    const xmlId = source.parsed?.metadata.website_id;
    const [amendments, counts] = await Promise.all([
      pendingAmendments(graph, source.parsed, request, identity.notices),
      relationCounts(graph, xmlId && xmlId > 0 ? xmlId : website?.id, request),
    ]);
    identity.notices.push(...counts.notices);
    const parliamentary = source.parsed?.metadata.parliamentary;
    return {
      ...identity,
      version: input.version,
      metadata: additionalMetadata(
        graph,
        source.parsed,
        website ?? undefined,
        successor === 'unverified' ? undefined : successor,
      ),
      outline,
      ...lexDania?.page,
      pending_amendments: amendments,
      relation_counts: counts.relation_counts,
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
