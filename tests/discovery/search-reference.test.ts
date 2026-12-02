/** @fileoverview Offline search and reference tool contracts. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { dklawListReference } from '@/mcp-server/tools/definitions/dklaw-list-reference.tool.js';
import { dklawSearchDocuments } from '@/mcp-server/tools/definitions/dklaw-search-documents.tool.js';
import {
  expectFailure,
  origin,
  rendered,
  searchResponse,
  searchRow,
  stubHttp,
} from './http-fixture.js';

it('passes repeated type keys, normalizes filters and exposes the second page', async () => {
  const calls = stubHttp((url) => {
    const page = url.searchParams.get('page');
    return page === '0'
      ? searchResponse(
          [
            {
              ...searchRow(1),
              title: 'Ændring af loven',
              documentTypeEliCode: 'lovh',
              isHistoryFlag: false,
              score: 0,
              offentliggoerelsesDato: '31/12/1999',
            },
            searchRow(2),
          ],
          3,
          2,
        )
      : searchResponse([searchRow(3)], 3, 2);
  });
  const input = {
    query: '  ældre  ',
    ministry: 'justitsministeriet',
    celex: 'celex: 32016r0679',
    published_from: '1999-12-31',
    document_types: ['lovh', 'lbk'],
    classification: 'rules' as const,
    order: 'newest' as const,
    status: 'all' as const,
    limit: 2,
  };
  const first = await runToolContract(dklawSearchDocuments, input);
  const second = await runToolContract(dklawSearchDocuments, { ...input, page: 1 });
  expect(calls.map((url) => url.pathname)).toEqual(['/api/documentsearch', '/api/documentsearch']);
  expect([...(calls[0]?.searchParams ?? [])]).toEqual([
    ['t', 'ældre'],
    ['dt', '10'],
    ['dt', '30'],
    ['r', '1'],
    ['ce', '32016R0679'],
    ['dl', '1999-12-31T00:00:00'],
    ['o', '80'],
    ['page', '0'],
    ['ps', '2'],
  ]);
  expect(first.structuredContent).toMatchObject({
    page: 0,
    total: 3,
    limit: 2,
    next_page: 1,
    has_more: true,
    applied_filters: {
      ministry: 'Justitsministeriet',
      ministry_id: 1,
      document_type_ids: [10, 30],
      query: 'ældre',
    },
    documents: [
      {
        eli_path: '/eli/lta/1999/1',
        title: 'Ændring af loven',
        type: { id: 10, code: 'lovh' },
        current_text: true,
        score: 0,
        published_on: '1999-12-31',
      },
      { eli_path: '/eli/lta/1999/2', eli_uri: `${origin}/eli/lta/1999/2` },
    ],
  });
  expect(rendered(first).join('\n')).toContain(
    `[${origin}/eli/lta/1999/1](<${origin}/eli/lta/1999/1>)`,
  );
  expect(rendered(first).join('\n')).toContain('"score": 0');
  expect(rendered(first).join('\n')).toContain('Justitsministeriet');
  expect(second.structuredContent).toMatchObject({
    page: 1,
    total: 3,
    next_page: null,
    has_more: false,
    documents: [{ eli_path: '/eli/lta/1999/3' }],
  });
  expect(rendered(second).join('\n')).toContain('"next_page": null');
});

it('distinguishes zero results and a page past the end, preserving the applied cap', async () => {
  const calls = stubHttp((url) => {
    const { searchParams } = url;
    if (searchParams.get('t') === 'lov nr. 502 af 23. maj 2018') return searchResponse([], 0, 100);
    if (searchParams.get('page') === '99')
      return Response.json({ isError: true, resultCount: 0, pageCount: 0, documents: [] });
    return searchResponse([searchRow(1)], 2, 1);
  });
  const zero = await runToolContract(dklawSearchDocuments, {
    query: 'lov nr. 502 af 23. maj 2018',
    limit: 200,
  });
  const past = await runToolContract(dklawSearchDocuments, { page: 99, limit: 100 });
  expect(calls.map((url) => [url.searchParams.get('page'), url.searchParams.get('ps')])).toEqual([
    ['0', '100'],
    ['99', '100'],
    ['0', '1'],
  ]);
  expect(zero.structuredContent).toMatchObject({
    documents: [],
    total: 0,
    limit: 100,
    next_page: null,
  });
  expect(rendered(zero).join('\n')).toContain('Resolve the citation directly');
  expect(rendered(zero).join('\n')).toContain('reduced to 100');
  expect(past.structuredContent).toMatchObject({
    documents: [],
    total: 2,
    page: 99,
    limit: 100,
    next_page: null,
    notices: [expect.stringContaining('past the last result')],
  });
  expect(rendered(past).join('\n')).toContain('Restart at page 0');
});

it('returns zero for an empty type intersection without a request', async () => {
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(dklawSearchDocuments, {
    document_types: ['lovh'],
    classification: 'decisions',
  });
  expect(result.structuredContent).toMatchObject({
    documents: [],
    total: 0,
    applied_filters: { document_type_ids: [] },
  });
  expect(rendered(result)).toContain('documents: []');
  expect(calls).toEqual([]);
});

it('returns all 100 rows when the requested page reaches the cap', async () => {
  const calls = stubHttp(() =>
    searchResponse(
      Array.from({ length: 100 }, (_, i) => searchRow(i + 1)),
      101,
      100,
    ),
  );
  const result = await runToolContract(dklawSearchDocuments, { limit: 100 });
  expect(result.structuredContent).toMatchObject({
    total: 101,
    limit: 100,
    next_page: 1,
    notices: [],
  });
  expect(dklawSearchDocuments.output.parse(result.structuredContent).documents).toHaveLength(100);
  expect(rendered(result).join('\n')).toContain(
    `[${origin}/eli/lta/1999/100](<${origin}/eli/lta/1999/100>)`,
  );
  expect(calls.map((url) => url.searchParams.get('ps'))).toEqual(['100']);
});

it.each([
  { query: 'law (amended)' },
  { ministry: 'unknown' },
  { celex: '123' },
  { year_from: 2025, year_to: 2024 },
  { published_from: '2023-02-29' },
  { document_types: ['unknown'] },
])('rejects invalid filters before fetching: %j', async (input) => {
  const calls = stubHttp(() => Response.error());
  expectFailure(
    await runToolContract(dklawSearchDocuments, input),
    JsonRpcErrorCode.ValidationError,
    'invalid_filter',
    'dklaw_list_reference',
  );
  expect(calls).toEqual([]);
});

it('reports pagination drift as source unavailability', async () => {
  stubHttp(() => searchResponse([], 1, 25));
  expectFailure(
    await runToolContract(dklawSearchDocuments, {}),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'Retry later',
  );
});

it('reports rate limiting after the configured retry', async () => {
  vi.useFakeTimers();
  const calls = stubHttp(
    () => new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
  );
  const result = runToolContract(dklawSearchDocuments, {});
  await vi.advanceTimersByTimeAsync(4000);
  expectFailure(
    await result,
    JsonRpcErrorCode.RateLimited,
    'source_rate_limited',
    'After the retry interval',
  );
  expect(calls).toHaveLength(2);
});

it.each([
  ['document_types', { id: 30, code: 'lbkh', aliases: ['lbk'] }],
  ['media', { code: 'ltb', search_id: 2 }],
  ['ministries', { id: 1, name: 'Justitsministeriet' }],
  [
    'identifiers',
    { form: 'canonical_eli', examples: expect.arrayContaining(['/eli/lta/2024/289']) },
  ],
  [
    'provisions',
    { form: 'section', examples: expect.arrayContaining(['§ 4, stk. 2, nr. 1, litra a']) },
  ],
  ['status', { status: 'sunset_clause', code: 70 }],
  ['change_reasons', { reason: 'RemovedDocument' }],
  ['coverage', { scope: 'lex_dania', meaning: expect.stringContaining('2007-09-24') }],
] as const)('lists %s offline with equivalent formatted rows', async (topic, expected) => {
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(dklawListReference, { topic });
  expect(result.structuredContent).toMatchObject({
    topic,
    entries: expect.arrayContaining([expect.objectContaining(expected)]),
  });
  const [data, source] = rendered(result);
  const { entries, source: sourceUrl } = dklawListReference.output.parse(result.structuredContent);
  const encoded = { topic, entries };
  expect(data).toBe(`\`\`\`json\n${JSON.stringify(encoded, null, 2)}\n\`\`\``);
  expect(source).toBe(`source: [${sourceUrl}](<${sourceUrl}>)`);
  expect(calls).toEqual([]);
});
