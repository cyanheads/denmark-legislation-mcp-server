/**
 * @fileoverview Search Retsinformation for Danish legislation and related public documents.
 * @module mcp-server/tools/definitions/search-documents.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { parseCitation } from '../../../services/eli/resolve.js';
import {
  classificationSchema,
  resolveTypeFilters,
} from '../../../services/reference/document-types.js';
import { ministryFilterSchema, resolveMinistry } from '../../../services/reference/ministries.js';
import {
  advancedSearchUrl,
  requestContext,
} from '../../../services/retsinformation-http/source.js';
import { advancedSearch, validAdvancedTerm } from '../../../services/website/advanced-search.js';
import {
  maxSearchPageSize,
  search,
  searchDocumentSchema,
  searchWindowSize,
} from '../../../services/website/search.js';
import {
  appliedFiltersSchema,
  billStatusSchema,
  orderSchema,
  ordinarySearch,
  statusSchema,
} from '../../../services/website/search-filters.js';
import { hasInvalidSearchOperators } from '../../../services/website/search-operators.js';

const ordinarySearchUrl = 'https://www.retsinformation.dk/api/documentsearch';
const defaultLimit = 25;
const isoDateSchema = z.iso.date();
const unsupportedSearchCharacters = /[(){}!:^[\]\\]/u;
const citationHint = 'Resolve the citation directly with dklaw_lookup_citation.';
const celexPattern =
  /^(?:[CE]\d{4}[A-Z][A-Z0-9/()_-]*|C\/\d{4}\/\d{5}|[0-9]\d{4}[A-Z]{1,3}(?:\d[A-Z0-9/()_-]*)?)$/u;

function normalizeTerm(value?: string) {
  return value?.normalize('NFC').replace(/[“”„‟»«]/gu, '"') || undefined;
}

/** Search Danish legislation and related records and return a page of canonical ELI links. */
export const searchDocumentsTool = tool('dklaw_search_documents', {
  title: 'Search Danish legislation',
  description:
    'Search Retsinformation by Danish text, title, parliamentary case status, exact popular title, document type, ministry, CELEX or dates. Pass a result ELI to dklaw_get_document or use find in dklaw_get_provisions to locate a full-text match. Use dklaw_list_reference for types and ministries or dklaw_lookup_citation for a known citation.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    query: z
      .string()
      .trim()
      .optional()
      .describe(
        'Danish full text. With title or bill_status, use one word or one quoted phrase. Otherwise spaces match any term, AND requires both terms (persondata AND behandling) and -term excludes a word. Use straight or typographic double quotes or guillemets. See dklaw_list_reference with topic search_syntax. Parentheses, braces, brackets, exclamation marks, colons, carets, and backslashes are unsupported.',
      ),
    title: z
      .string()
      .trim()
      .optional()
      .describe(
        'One Danish title word or one quoted phrase. A trailing * on a word passes through, but prefix expansion is unreliable. Activates advanced search.',
      ),
    bill_status: billStatusSchema
      .optional()
      .describe(
        'Parliamentary case status. Combine with document_types ["lsfl"] for introduced bills. Other parliamentary documents can match too. Activates advanced search.',
      ),
    popular_title: z
      .string()
      .trim()
      .optional()
      .describe('Exact Danish popular title, for example Databeskyttelsesloven.'),
    document_types: z
      .array(
        z
          .string()
          .trim()
          .describe(
            'Danish name, alias or row/routing code from dklaw_list_reference with topic document_types, or BEK for the executive-order family. Names tolerate dash, spacing and accent differences.',
          ),
      )
      .min(1)
      .optional()
      .describe('One or more document types. Intersects with classification when supplied.'),
    classification: z
      .preprocess((value) => (value === '' ? undefined : value), classificationSchema.optional())
      .describe('Filter to one document category. Intersects with document_types.'),
    ministry: ministryFilterSchema.describe(
      'Limit results by ministry name or ID from dklaw_list_reference with topic ministries. Names tolerate dash, spacing and accent differences.',
    ),
    celex: z
      .string()
      .trim()
      .optional()
      .describe(
        'EU document CELEX identifier, for example 32016R0679. A CELEX: prefix is accepted.',
      ),
    year_from: z
      .int()
      .optional()
      .describe('First signing or parliamentary session year, inclusive (four digits).'),
    year_to: z
      .int()
      .optional()
      .describe('Last signing or parliamentary session year, inclusive (four digits).'),
    published_from: z
      .string()
      .trim()
      .optional()
      .describe('First publication date, inclusive, as YYYY-MM-DD in Copenhagen.'),
    status: z
      .preprocess((value) => (value === '' ? undefined : value), statusSchema.default('current'))
      .describe(
        'Use current for published current text only or all to include historical versions. Defaults to current.',
      ),
    order: z
      .preprocess((value) => (value === '' ? undefined : value), orderSchema.default('relevance'))
      .describe('Order by relevance or newest publication date. Defaults to relevance.'),
    page: z
      .int()
      .nonnegative()
      .default(0)
      .describe(
        'Zero-based page within the first 10,000 matches. Start at 0 and follow next_page.',
      ),
    limit: z
      .int()
      .positive()
      .default(defaultLimit)
      .describe('Rows per page. Defaults to 25. Values above 100 are reduced to 100.'),
  }),
  output: z.object({
    documents: z
      .array(searchDocumentSchema.describe('Document summary from website search.'))
      .describe('Documents on the requested page in source order.'),
    page: z.int().nonnegative().describe('Applied zero-based result page.'),
    limit: z.int().positive().describe('Applied page size.'),
    next_page: z
      .int()
      .nonnegative()
      .nullable()
      .describe('Next zero-based page, or null when no page follows.'),
    has_more: z.boolean().describe('Whether another page is reachable with these filters.'),
    source: z.string().describe('Retsinformation search endpoint.'),
  }),
  enrichment: {
    total: z.int().nonnegative().describe('Total document matches across all pages.'),
    applied_filters: appliedFiltersSchema,
    notices: z
      .array(z.string().describe('Search guidance or pagination notice.'))
      .describe('Notices about the search and applied limit.'),
  },
  enrichmentTrailer: {
    applied_filters: { render: (value) => JSON.stringify(value) },
    notices: { render: (value) => JSON.stringify(value) },
  },
  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The search term contains unsupported punctuation or malformed operators, a filter is unknown, malformed or reversed, or the page starts beyond the result window.',
      recovery: 'Correct the filter identified in the error and repeat the search.',
      retryable: false,
    },
    {
      reason: 'source_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Retsinformation could not return a consistent search page.',
      recovery:
        'Retry later, narrow a query with many pages, or use dklaw_lookup_citation with an exact citation or ELI.',
      thrownBy: 'service',
    },
    {
      reason: 'source_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'Retsinformation still rate limits the read after retries.',
      recovery:
        'After the retry interval, repeat the call or use dklaw_list_reference for source coverage.',
      retryable: true,
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const query = normalizeTerm(input.query);
    const title = normalizeTerm(input.title);
    const advanced = Boolean(title || input.bill_status);
    const popularTitle = input.popular_title?.normalize('NFC') || undefined;
    const celex = input.celex?.replace(/^CELEX:\s*/iu, '').toUpperCase() || undefined;
    const { year_from: yearFrom, year_to: yearTo, classification, status, order, page } = input;
    const publishedFrom = input.published_from || undefined;
    const limit = Math.min(input.limit, maxSearchPageSize);
    if (page * limit >= searchWindowSize) {
      throw ctx.fail(
        'invalid_filter',
        'The requested page starts outside the first 10,000 matches.',
        {
          recovery: {
            hint: 'For a search beyond 10,000 matches, narrow the year, document type, ministry, or published_from and restart at page 0.',
          },
        },
      );
    }

    if (advanced) {
      for (const [field, value] of [
        ['title', title],
        ['query', query],
      ] as const) {
        if (
          value &&
          (unsupportedSearchCharacters.test(value) || !validAdvancedTerm(value, field))
        ) {
          throw ctx.fail(
            'invalid_filter',
            `Advanced search does not support this ${field} syntax.`,
            {
              recovery: {
                hint:
                  parseCitation(value).identifier?.kind === 'bill'
                    ? citationHint
                    : 'Use one word or one quoted phrase in each field, or remove title and bill_status for ordinary query syntax. See dklaw_list_reference with topic search_syntax.',
              },
            },
          );
        }
      }
    } else if (query && unsupportedSearchCharacters.test(query)) {
      throw ctx.fail(
        'invalid_filter',
        'The search query contains punctuation Retsinformation does not support.',
        {
          recovery: {
            hint:
              parseCitation(query).identifier?.kind === 'bill'
                ? citationHint
                : 'Remove unsupported punctuation and check the search_syntax topic in dklaw_list_reference.',
          },
        },
      );
    } else if (query && hasInvalidSearchOperators(query)) {
      throw ctx.fail('invalid_filter', 'The search query contains a misplaced operator.', {
        recovery: {
          hint: 'Put AND or OR between terms, attach a single + or - to a term, and use -term instead of NOT. Remove a stray tilde (~) or finish its term. See dklaw_list_reference with topic search_syntax.',
        },
      });
    }
    if (input.celex && (!celex || !celexPattern.test(celex))) {
      throw ctx.fail('invalid_filter', 'The CELEX identifier is malformed.', {
        recovery: { hint: 'Supply a CELEX identifier such as 32016R0679.' },
      });
    }
    if (
      (yearFrom !== undefined && (yearFrom < 1000 || yearFrom > 9999)) ||
      (yearTo !== undefined && (yearTo < 1000 || yearTo > 9999))
    ) {
      throw ctx.fail('invalid_filter', 'A signing or session year is out of range.', {
        recovery: { hint: 'Use four-digit integers for year_from and year_to.' },
      });
    }
    if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
      throw ctx.fail('invalid_filter', 'The signing or session year range is reversed.', {
        recovery: { hint: 'Set year_from to a year no later than year_to.' },
      });
    }
    if (publishedFrom && !isoDateSchema.safeParse(publishedFrom).success) {
      throw ctx.fail('invalid_filter', 'The publication date is malformed.', {
        recovery: { hint: 'Set published_from to a valid YYYY-MM-DD calendar date.' },
      });
    }

    const documentTypeIds = resolveTypeFilters(input.document_types, classification);
    const ministry =
      input.ministry === undefined || input.ministry === ''
        ? undefined
        : resolveMinistry(input.ministry);
    const appliedFilters = {
      query,
      title,
      bill_status: input.bill_status,
      popular_title: popularTitle,
      document_types: input.document_types,
      document_type_ids: documentTypeIds,
      classification,
      ministry: ministry?.name,
      ministry_id: ministry?.id,
      celex,
      year_from: yearFrom,
      year_to: yearTo,
      published_from: publishedFrom,
      status,
      order,
    };

    const params = advanced ? advancedSearch(appliedFilters) : ordinarySearch(appliedFilters);

    const result =
      documentTypeIds?.length === 0
        ? { documents: [], total: 0, pageCount: 0 }
        : await search(params, page, limit, requestContext(ctx.signal));
    const notices: string[] = [];
    if (input.limit > limit) notices.push('The requested limit was reduced to 100 rows.');
    if (page > 0 && page >= result.pageCount) {
      notices.push(
        'This page is past the last result. Restart at page 0 in dklaw_search_documents.',
      );
    } else if (result.total === 0) {
      notices.push(
        popularTitle
          ? 'Use query with Danish terms in place of popular_title in dklaw_search_documents.'
          : 'Search with Danish terms or try an exact popular title in dklaw_search_documents.',
      );
      if (status === 'current' || documentTypeIds !== undefined) {
        notices.push(
          'Try status all or relax the document type filters in dklaw_search_documents.',
        );
      }
    }
    const citation = query ? parseCitation(query).identifier : null;
    if (citation && citation.kind !== 'title') {
      notices.push(citationHint);
    }
    const atWindowEnd = (page + 1) * limit >= searchWindowSize;
    if (atWindowEnd && result.total > searchWindowSize) {
      notices.push(
        'Only the first 10,000 matches are reachable. Narrow the year, document type, ministry, or published_from and restart at page 0.',
      );
    }
    ctx.enrich({ total: result.total, applied_filters: appliedFilters, notices });
    const hasMore = !atWindowEnd && page + 1 < result.pageCount;
    return {
      documents: result.documents,
      page,
      limit,
      next_page: hasMore ? page + 1 : null,
      has_more: hasMore,
      source: advanced ? advancedSearchUrl : ordinarySearchUrl,
    };
  },
  format: ({ documents, source, ...pagination }) => [
    { type: 'text', text: documents.length ? 'documents' : 'documents: []' },
    ...documents.map(({ eli_uri, ...document }) => ({
      type: 'text' as const,
      text: `\`\`\`json\n${JSON.stringify(document, null, 2)}\n\`\`\`\neli_uri: ${markdownLink(eli_uri, eli_uri)}`,
    })),
    { type: 'text', text: JSON.stringify(pagination, null, 2) },
    { type: 'text', text: `source: ${markdownLink(source, source)}` },
  ],
});
