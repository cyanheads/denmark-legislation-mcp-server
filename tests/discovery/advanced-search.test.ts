/** @fileoverview Retsinformation advanced search request grammar and page contracts. */
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { searchDocumentsTool } from '@/mcp-server/tools/definitions/search-documents.tool.js';
import {
  expectFailure,
  origin,
  rendered,
  searchResponse,
  searchRow,
  stubHttp,
} from './http-fixture.js';

const endpoint = `${origin}/api/extremesearch`;
const rule = z.object({
  type: z.literal('rule'),
  properties: z.object({
    field: z.string(),
    operator: z.string(),
    value: z.tuple([z.union([z.number(), z.string()])]),
    valueType: z.tuple([z.string()]),
    valueSrc: z.tuple([z.literal('value')]),
  }),
});
const group = z.object({
  type: z.literal('group'),
  properties: z.object({ conjunction: z.literal('OR') }),
  children1: z.record(z.guid(), rule),
});
const request = z.object({
  pageNumber: z.int(),
  pageSize: z.int(),
  orderBy: z.int(),
  orderDirection: z.literal(20),
  tree: z.object({
    type: z.literal('group'),
    properties: z.object({ conjunction: z.literal('AND') }),
    children1: z.record(z.guid(), z.union([rule, group])),
  }),
});

function inspect(init?: RequestInit) {
  const body = request.parse(JSON.parse(String(init?.body)));
  const describeRule = ({ properties: p }: z.infer<typeof rule>) => [
    p.field,
    p.operator,
    p.value[0],
    p.valueType[0],
  ];
  const filters = Object.values(body.tree.children1).map((child) =>
    child.type === 'group' ? Object.values(child.children1).map(describeRule) : describeRule(child),
  );
  return { ...body, filters };
}

it('leaves normal query syntax on GET when advanced filters are absent', async () => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const query = 'persondata AND behandling';
  const result = await runToolContract(searchDocumentsTool, { query });
  expect(calls[0]?.pathname).toBe('/api/documentsearch');
  expect(calls[0]?.searchParams.get('t')).toBe(query);
  expect(result.structuredContent).toMatchObject({ source: `${origin}/api/documentsearch` });
  expect(rendered(result).join('\n')).toContain(query);
});

it('combines filters on a fixed POST and includes same-day publications', async () => {
  let requestInit: RequestInit | undefined;
  const calls = stubHttp((_url, init) => {
    requestInit = init;
    return searchResponse(
      [{ ...searchRow(1, '/eli/lta/2026/1436'), score: 0, offentliggoerelsesDato: '19/12/2026' }],
      3,
      1,
    );
  });
  const result = await runToolContract(searchDocumentsTool, {
    title: ' gebyr* ',
    query: 'Va\u030aben',
    popular_title: '»Va\u030aben«',
    document_types: ['BEK', 'lsfl'],
    classification: 'rules',
    ministry: 'Justítsministeriet',
    celex: 'celex: 32016r0679',
    published_from: '2026-12-19',
    year_from: 2026,
    year_to: 2026,
    order: 'newest',
    limit: 1,
    page: 1,
  });
  expect(calls.map(String)).toEqual([endpoint]);
  expect(requestInit).toMatchObject({ method: 'POST', redirect: 'manual' });
  expect(new Headers(requestInit?.headers).get('Content-Type')).toBe('application/json');
  const body = inspect(requestInit);
  expect(body).toMatchObject({ pageNumber: 1, pageSize: 1, orderBy: 80 });
  expect(body.filters).toHaveLength(10);
  expect(body.filters).toEqual(
    expect.arrayContaining([
      ['titel', 'like', 'gebyr*', 'text'],
      ['content', 'like', 'Våben', 'text'],
      ['populaerTitel', 'equal', '»Våben«', 'text'],
      ['ressortId', 'select_equals', '1', 'select'],
      ['dokumentCelex_celexNummer', 'equal', '32016R0679', 'text'],
      ['aar', 'greater', 2025, 'number'],
      ['aar', 'less', 2027, 'number'],
      ['erHistoriskFlag', 'select_equals', 'false', 'select'],
      [90, 60, 80].map((id) => [
        'dokumentTypeId',
        'select_equals',
        `SortIndicator_${id}`,
        'select',
      ]),
      ['equal', 'greater'].map((op) => [
        'offentliggoerelsesDato',
        op,
        '2026-12-19T00:00:00',
        'date',
      ]),
    ]),
  );
  expect(result.structuredContent).toMatchObject({
    documents: [{ eli_path: '/eli/lta/2026/1436', score: 0, published_on: '2026-12-19' }],
    source: endpoint,
    next_page: 2,
    total: 3,
    has_more: true,
    applied_filters: {
      title: 'gebyr*',
      query: 'Våben',
      popular_title: '»Våben«',
      document_type_ids: [90, 60, 80],
      ministry_id: 1,
      celex: '32016R0679',
      status: 'current',
    },
  });
  for (const part of [
    endpoint,
    'gebyr*',
    'Våben',
    '»Våben«',
    '32016R0679',
    '/eli/lta/2026/1436',
    '"score": 0',
    '"next_page": 2',
  ])
    expect(rendered(result).join('\n')).toContain(part);
});

it.each([
  ['pending', [60]],
  ['passed', [80]],
  ['rejected', [10, 50]],
  ['lapsed', [30]],
  ['withdrawn', [70]],
  ['split', [40]],
  ['report', [20]],
] as const)('searches all document versions for %s cases', async (bill_status, ids) => {
  let init: RequestInit | undefined;
  stubHttp((_url, options) => {
    init = options;
    return searchResponse([{ ...searchRow(2), score: 3.2, isHistoryFlag: true }], 1, 25);
  });
  const result = await runToolContract(searchDocumentsTool, { bill_status, status: 'all' });
  const choices = ids.map((id) => ['styreDokumentStatusId', 'select_equals', String(id), 'select']);
  expect(inspect(init)).toMatchObject({
    pageSize: 25,
    pageNumber: 0,
    orderBy: 60,
    filters: [ids.length === 1 ? choices[0] : choices],
  });
  expect(result.structuredContent).toMatchObject({
    documents: [{ score: 3.2, current_text: false }],
    applied_filters: { bill_status, status: 'all' },
  });
  for (const part of [bill_status, '"score": 3.2', '"current_text": false'])
    expect(rendered(result).join('\n')).toContain(part);
});

it('uses phrase operators for quoted title and content alongside case status', async () => {
  let init: RequestInit | undefined;
  stubHttp((_url, options) => {
    init = options;
    return searchResponse([], 0, 25);
  });
  const result = await runToolContract(searchDocumentsTool, {
    title: '»a\u030aben adgang«',
    query: '“behandling af persondata”',
    bill_status: 'pending',
    document_types: ['lsfl'],
  });
  expect(inspect(init).filters).toEqual(
    expect.arrayContaining([
      ['titel', 'starts_with', 'åben adgang', 'text'],
      ['content', 'starts_with', 'behandling af persondata', 'text'],
      ['styreDokumentStatusId', 'select_equals', '60', 'select'],
      [['dokumentTypeId', 'select_equals', 'SortIndicator_400', 'select']],
    ]),
  );
  expect(result.structuredContent).toMatchObject({
    documents: [],
    total: 0,
    applied_filters: {
      title: '"åben adgang"',
      query: '"behandling af persondata"',
      bill_status: 'pending',
    },
  });
  expect(rendered(result).join('\n')).toContain(JSON.stringify('"åben adgang"'));
});

it.each([
  { title: 'lov om' },
  { title: '"lov" "om"' },
  { title: '“lov' },
  { title: '""' },
  { title: '"  "' },
  { title: '*lov' },
  { title: 'ge*byr' },
  { title: 'lov**' },
  { title: '-lov' },
  { title: 'AND' },
  { title: 'lov', query: 'persondata AND behandling' },
  { title: 'lov', query: 'skat*' },
  { title: 'lov', query: 'lov~' },
  { title: 'lov', query: '"x" OR y' },
  { title: 'lov', query: '(abc)' },
  { bill_status: 'pending', query: 'lov skat' },
] as const)('rejects unsupported advanced syntax without fetching %j', async (input) => {
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(searchDocumentsTool, input);
  expectFailure(result, JsonRpcErrorCode.ValidationError, 'invalid_filter', 'quoted phrase');
  expect(rendered(result).join('\n')).toContain('bill_status');
  expect(calls).toEqual([]);
});

it('short-circuits an empty advanced type intersection', async () => {
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(searchDocumentsTool, {
    title: 'lov',
    document_types: ['lsfl'],
    classification: 'rules',
  });
  expect(result.structuredContent).toMatchObject({
    total: 0,
    documents: [],
    applied_filters: { document_type_ids: [] },
  });
  expect(rendered(result)).toContain('documents: []');
  expect(calls).toEqual([]);
});

it('isolates different bodies while sharing the same search across reader cancellation', async () => {
  const fetched = Promise.withResolvers<AbortSignal | null | undefined>();
  const reply = Promise.withResolvers<Response>();
  const calls = stubHttp((_url, init) => {
    if (String(init?.body).includes('gebyr')) {
      fetched.resolve(init?.signal);
      return reply.promise;
    }
    return searchResponse([searchRow(2)], 1, 25);
  });
  const controller = new AbortController();
  const first = runToolContract(
    searchDocumentsTool,
    { title: 'gebyr' },
    { context: { signal: controller.signal } },
  );
  const shared = runToolContract(searchDocumentsTool, { title: 'gebyr' });
  const other = runToolContract(searchDocumentsTool, { title: 'skat' });
  const upstream = await fetched.promise;
  controller.abort();
  expect((await first).structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(upstream?.aborted).toBe(false);
  reply.resolve(searchResponse([searchRow(1)], 1, 25));
  expect((await shared).structuredContent).toMatchObject({
    documents: [{ eli_path: '/eli/lta/1999/1' }],
  });
  expect((await other).structuredContent).toMatchObject({
    documents: [{ eli_path: '/eli/lta/1999/2' }],
  });
  expect(calls).toHaveLength(2);
});

it('keeps all advanced rules for a count retry on an out-of-range page', async () => {
  const requests: ReturnType<typeof inspect>[] = [];
  stubHttp((_url, init) => {
    const body = inspect(init);
    requests.push(body);
    return body.pageNumber === 0
      ? searchResponse([searchRow(1)], 2, 1)
      : Response.json({ isError: true, resultCount: 0, pageCount: 0, documents: [] });
  });
  const result = await runToolContract(searchDocumentsTool, {
    title: 'lov',
    bill_status: 'pending',
    page: 99,
    limit: 101,
  });
  expect(requests.map((r) => [r.pageNumber, r.pageSize])).toEqual([
    [99, 100],
    [0, 1],
  ]);
  expect(requests[0]?.tree).toEqual(requests[1]?.tree);
  expect(result.structuredContent).toMatchObject({
    total: 2,
    documents: [],
    next_page: null,
    limit: 100,
  });
  expect(rendered(result).join('\n')).toContain('past the last result');
  expect(rendered(result).join('\n')).toContain('reduced to 100');
});

it('reslices the last advanced page at the window boundary', async () => {
  let init: RequestInit | undefined;
  stubHttp((_url, options) => {
    init = options;
    return searchResponse(
      Array.from({ length: 100 }, (_, i) => searchRow(9901 + i)),
      26955,
      100,
    );
  });
  const result = await runToolContract(searchDocumentsTool, {
    bill_status: 'passed',
    page: 333,
    limit: 30,
  });
  expect(inspect(init)).toMatchObject({ pageNumber: 99, pageSize: 100 });
  expect(result.structuredContent).toMatchObject({
    total: 26955,
    has_more: false,
    next_page: null,
  });
  expect(searchDocumentsTool.output.parse(result.structuredContent).documents).toHaveLength(10);
  const text = rendered(result).join('\n');
  expect(text).toContain('/eli/lta/1999/9991');
  expect(text).toContain('/eli/lta/1999/10000');
  expect(text).toContain('10,000');
});

it('reports a refused advanced page without retrying it as an ordinary search', async () => {
  const calls = stubHttp(() =>
    Response.json({ isError: true, resultCount: 0, pageCount: 0, documents: [] }),
  );
  const result = await runToolContract(searchDocumentsTool, { title: 'lov' });
  expectFailure(result, JsonRpcErrorCode.ServiceUnavailable, 'source_unavailable', 'Retry later');
  expect(calls.map(String)).toEqual([endpoint]);
});

it('retries a rate-limited POST with the same body and reports a persistent limit', async () => {
  vi.useFakeTimers();
  const bodies: string[] = [];
  stubHttp((_url, init) => {
    bodies.push(String(init?.body));
    return new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
  });
  const pending = runToolContract(searchDocumentsTool, { title: 'lov' });
  await vi.advanceTimersByTimeAsync(4000);
  expectFailure(
    await pending,
    JsonRpcErrorCode.RateLimited,
    'source_rate_limited',
    'After the retry interval',
  );
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toEqual(bodies[1]);
});
