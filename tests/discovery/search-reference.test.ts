/** @fileoverview Offline search and reference tool contracts. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { searchDocumentsTool } from '@/mcp-server/tools/definitions/search-documents.tool.js';
import { matchNames } from '@/services/reference/match-names.js';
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
  const first = await runToolContract(searchDocumentsTool, input);
  const second = await runToolContract(searchDocumentsTool, { ...input, page: 1 });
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

it.each([
  'not and or',
  'a NOT"b"',
  '"a"NOT b',
  'a NOT*',
  'a\uFEFFNOT\uFEFFb',
  'a && b',
  'a || -b',
  'a||b',
  'a -- b',
  'a AND +"x"',
  'NOTAT AND AND-ord',
  'a-',
  'a - b',
  'a +- b',
  'a+-b',
  'a -b',
  'a AND -b',
  'a OR +b',
  'a*',
  'a~',
  '~a',
  'a ~ b',
  '~"lov"',
  'a OR ~"b"',
  '"a" AND ~"b"',
  'a AND ~"b',
  'a ~ ~"b"',
  'a ~ ~b',
  'a ~ ~1',
  'lov~ ~skat',
  'lov ~ ~+ b',
  'lov ~ ~- b',
  'lov ~ ~++ b',
  'lov ~ ~+""',
  'lov ~ ~+"skat',
  'lov ~ ~AND skat',
  'lov ~ ~|',
  'lov ~ ~~skat',
  'lov~ ~~~+skat',
  'lov ~ ~-skat',
  'lov ~ ~+skat',
  'lov ~ ~"skat',
  'lov ~ ~"skat"',
  'lov ~ ~""',
  'lov~ ~""',
  'lov~ skat',
  'lov ~ skat',
  'lov~1 ~',
  'lov~ ~*',
  'lov ~"',
  '"lov~ ~ skat"',
  '"a ~ ~ b"',
  'a +~"b"',
  '-~"skat"',
  'a +~b',
  'a -~1',
  'a + ~ b',
  'a ~',
  'a ~1',
  '"x NOT y" OR "AND"',
  '"a OR',
  '"---"',
  "‘Lov’ 'om' EU's",
])('forwards supported search syntax unchanged: %s', async (query) => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const result = await runToolContract(searchDocumentsTool, { query });
  expect(calls.map((url) => url.searchParams.get('t'))).toEqual([query]);
  expect(result.structuredContent).toMatchObject({ total: 0, applied_filters: { query } });
  expect(rendered(result).join('\n')).toContain(JSON.stringify(query));
});

it.each(['NFC', 'NFD'])('composes %s text and keeps popular-title quotes literal', async (form) => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const input = {
    query: '“våbenloven”'.normalize(form),
    popular_title: '»Våbenloven«'.normalize(form),
  };
  const result = await runToolContract(searchDocumentsTool, input);
  expect(calls[0]?.searchParams.get('t')).toBe('"våbenloven"');
  expect(calls[0]?.searchParams.get('pttl')).toBe('»Våbenloven«');
  expect(result.structuredContent).toMatchObject({
    applied_filters: { query: '"våbenloven"', popular_title: '»Våbenloven«' },
  });
  expect(rendered(result).join('\n')).toContain(JSON.stringify('"våbenloven"'));
  expect(rendered(result).join('\n')).toContain('»Våbenloven«');
});

it('keeps unexplained search failures retryable by the caller', async () => {
  const calls = stubHttp(() =>
    Response.json({ isError: true, resultCount: 0, pageCount: 0, documents: [] }),
  );
  const result = await runToolContract(searchDocumentsTool, { query: 'lov AND skat', page: 1 });
  expectFailure(result, JsonRpcErrorCode.ServiceUnavailable, 'source_unavailable', 'Retry later');
  expect(calls.map((url) => url.searchParams.get('page'))).toEqual(['1', '0']);
});

it.each(['“”', '„“', '””', '‟”', '»«', '«»'])('normalizes %s before validation', async (marks) => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const query = `${marks[0]}x NOT y${marks[1]} AND »behandling af persondata«`;
  const normalized = '"x NOT y" AND "behandling af persondata"';
  const result = await runToolContract(searchDocumentsTool, { query, popular_title: '»Lov«' });
  expect(calls.map((url) => url.searchParams.get('t'))).toEqual([normalized]);
  expect(calls[0]?.searchParams.get('pttl')).toBe('»Lov«');
  expect(result.structuredContent).toMatchObject({ applied_filters: { query: normalized } });
  expect(rendered(result).join('\n')).toContain(JSON.stringify(normalized));
});

it.each([
  'persondata NOT behandling',
  'NOT a',
  'a NOT',
  'a\tNOT\nb',
  'a +NOT',
  'a\u0085NOT\u0085b',
  'a +AND b',
  'a -OR b',
  'a --- b',
  '&& a',
  'a ||',
  'a AND || b',
  'a && OR b',
  'AND a',
  'OR a',
  'databeskyttelse AND',
  'a OR',
  'a AND AND b',
  'a AND OR b',
  'a OR AND b',
  'a OR OR b',
  'AND OR',
  '»AND« OR',
  'a AND\u00a0OR b',
  '+-term',
  '-+term',
  '++term',
  '--term',
  'a --"b c"',
  'a -',
  'a +',
  'a --',
  '---',
  '+',
  '-',
  '+ -',
  'NOT',
  'AND',
  'OR',
  '~',
  'a + ~',
  'a -~',
  'a ~ ~',
  '~ "lov"',
  'a ~ ~ b',
  'lov~ ~ skat',
  'lov~ ~',
  'lov~\u00a0~ skat',
  'lov~\u0085~ skat',
  'lov ~ ~+',
  'lov ~ ~-',
  'lov ~ ~"',
  'lov~ ~“',
  'lov~ ~+',
  'lov~ ~-',
  'lov ~ ~--',
  'lov ~ ~--skat',
  'lov ~ ~++"skat"',
  'lov ~ ~+-skat',
  'lov ~ ~-+skat',
  'lov ~ ~+"',
  'lov ~ ~-"',
  'lov ~ ~&&',
  'lov ~ ~||',
  'lov~ ~+AND skat',
  'lov~ ~NOT skat',
  'lov ~ ~AND',
  'lov ~ ~OR',
  'lov ~ ~NOT',
  'lov ~ ~+AND',
  'lov ~ ~~',
  'lov ~ ~~+',
  'lov ~ ~~~',
  'lov ~+',
  'a ~ ~ "b"',
  'a +~ b',
  'a -~ b',
  'a AND ~ b',
])('rejects malformed operators before fetching: %s', async (query) => {
  const calls = stubHttp(() =>
    Response.json({ isError: true, resultCount: 0, pageCount: 0, documents: [] }),
  );
  const result = await runToolContract(searchDocumentsTool, { query });
  expectFailure(result, JsonRpcErrorCode.ValidationError, 'invalid_filter', 'search_syntax');
  expect(rendered(result).join('\n')).toContain('dklaw_list_reference');
  if (query.includes('NOT')) expect(rendered(result).join('\n')).toContain('-term');
  if (query.includes('~')) expect(rendered(result).join('\n')).toContain('stray tilde');
  expect(calls).toEqual([]);
});

it.each(['‐', '‑', '–', '—', '−'])('resolves pasted names with %s in search', async (dash) => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const result = await runToolContract(searchDocumentsTool, {
    ministry: `Udlændinge${dash}  og Integrationsministeriet`,
    document_types: [
      `Egen drift${dash}projekter`,
      `Opfølgning til egen drift${dash}projekter`,
      'Abent brev',
      'Stór  vejledning',
    ],
  });
  expect(calls[0]?.searchParams.get('r')).toBe('168');
  expect(calls[0]?.searchParams.getAll('dt')).toEqual(['340', '350', '130', '1490']);
  expect(result.structuredContent).toMatchObject({
    applied_filters: {
      ministry: 'Udlændinge- og Integrationsministeriet',
      ministry_id: 168,
      document_type_ids: [340, 350, 130, 1490],
    },
  });
  expect(rendered(result).join('\n')).toContain('Udlændinge- og Integrationsministeriet');
});

it('shows phrase delimiters and exclusion syntax in the search reference', async () => {
  const result = await runToolContract(listReferenceTool, { topic: 'search_syntax' });
  const text = rendered(result).join('\n');
  for (const example of ['»behandling af persondata«', 'NOT', '-term']) {
    expect(text).toContain(example);
    expect(JSON.stringify(result.structuredContent)).toContain(example);
  }
});

it.each([
  { ministry: 'Udlændinge-  og Integrationsministeriet', id: 168 },
  { ministry: 'Justi\u0301tsministeriet', id: 1 },
])('matches unambiguous ministry spellings: $ministry', async ({ ministry, id }) => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const result = await runToolContract(searchDocumentsTool, { ministry });
  expect(calls[0]?.searchParams.get('r')).toBe(String(id));
  expect(result.structuredContent).toMatchObject({ applied_filters: { ministry_id: id } });
});

it.each([
  { ministry: 'Udlandinge- og Integrationsministeriet' },
  { document_types: ['Afgorelse'] },
])('keeps distinct Danish letters in names: %j', async (input) => {
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(searchDocumentsTool, input);
  expectFailure(result, JsonRpcErrorCode.ValidationError, 'invalid_filter', 'dklaw_list_reference');
  expect(calls).toEqual([]);
});

it('prefers exact spellings and keeps ambiguous folded matches distinct', () => {
  const entries = [{ name: 'Åbent', aliases: ['Åbent'] }, { name: 'Abent' }];
  expect(matchNames(entries, 'A\u030abent')).toEqual([{ name: 'Åbent', aliases: ['Åbent'] }]);
  expect(matchNames(entries, 'Ábent')).toHaveLength(2);
});

it('keeps Lov case-insensitive and distinct from amending acts', async () => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const result = await runToolContract(searchDocumentsTool, {
    document_types: ['LOV', 'Lov', 'lov'],
  });
  expect(result.structuredContent).toMatchObject({ applied_filters: { document_type_ids: [10] } });
  expect(calls[0]?.searchParams.getAll('dt')).toEqual(['10']);
});

it.each([
  ['FOUC', 'fouæ', 310],
  ['ISPC', 'ispæ', 330],
  ['EDPC', 'edpæ', 350],
  ['CF2L', 'æf2l', 450],
  ['CF3L', 'æf3l', 460],
  ['CF2B', 'æf2b', 520],
] as const)(
  'round-trips result code %s and routing code %s through search',
  async (code, routing, id) => {
    const calls = stubHttp(() =>
      searchResponse([{ ...searchRow(1), documentTypeEliCode: code }], 1, 25),
    );
    const result = await runToolContract(searchDocumentsTool, { document_types: [routing, code] });
    expect(calls[0]?.searchParams.getAll('dt')).toEqual([String(id)]);
    expect(result.structuredContent).toMatchObject({
      documents: [{ type: { id, code } }],
      applied_filters: { document_type_ids: [id] },
    });
    expect(rendered(result).join('\n')).toContain(`"id": ${id}`);
    expect(rendered(result).join('\n')).toContain(`"code": "${code}"`);
  },
);

it('keeps padded and ordinary Ombudsman identifiers on a search page', async () => {
  stubHttp(() =>
    searchResponse([searchRow(1, '/eli/fob/2019/0501'), searchRow(2, '/eli/fob/2026/10')], 2, 25),
  );
  const result = await runToolContract(searchDocumentsTool, {});
  const paths = ['/eli/fob/2019/0501', '/eli/fob/2026/10'];
  expect(result.structuredContent).toMatchObject({
    documents: paths.map((eli_path) => ({ eli_path })),
    total: 2,
  });
  for (const path of paths) expect(rendered(result).join('\n')).toContain(origin + path);
});

it('distinguishes zero results and a page past the end, preserving the applied cap', async () => {
  const calls = stubHttp((url) => {
    const { searchParams } = url;
    if (searchParams.get('t') === 'lov nr. 502 af 23. maj 2018') return searchResponse([], 0, 100);
    if (searchParams.get('page') === '99')
      return Response.json({ isError: true, resultCount: 0, pageCount: 0, documents: [] });
    return searchResponse([searchRow(1)], 2, 1);
  });
  const zero = await runToolContract(searchDocumentsTool, {
    query: 'lov nr. 502 af 23. maj 2018',
    limit: 200,
  });
  const past = await runToolContract(searchDocumentsTool, { page: 99, limit: 100 });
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
  const result = await runToolContract(searchDocumentsTool, {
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

it.each([
  ['lov nr 502 af 23. maj 2018', true],
  ['lov nr 502 af 23. maj 2018 § 1', true],
  ['/eli/lta/2018/502', true],
  ['A20180050229', true],
  ['persondata behandling', false],
  ['persondata § 1', false],
  ['+persondata -behandling', false],
] as const)('forwards %s and offers lookup for explicit citations', async (query, citation) => {
  const calls = stubHttp(() => searchResponse([searchRow(1)], 1, 25));
  const result = await runToolContract(searchDocumentsTool, { query });
  const guidance = 'Resolve the citation directly with dklaw_lookup_citation.';
  expect(result.structuredContent).toMatchObject({
    total: 1,
    notices: citation ? [guidance] : [],
  });
  expect(rendered(result).join('\n').includes(guidance)).toBe(citation);
  expect(calls.map((url) => url.searchParams.get('t'))).toEqual([query]);
});

it.each([
  { page: 99, limit: 150, first: 9901, count: 100 },
  { page: 333, limit: 30, first: 9991, count: 10 },
])(
  'serves the reachable end of the result window for $limit rows per page',
  async ({ page, limit, first, count }) => {
    const calls = stubHttp((url) => {
      const size = Number(url.searchParams.get('ps'));
      const start = Number(url.searchParams.get('page')) * size;
      if (start + size > 10_000)
        return Response.json({ isError: true, resultCount: 0, pageCount: 0, documents: [] });
      return searchResponse(
        Array.from({ length: size }, (_, i) => searchRow(start + i + 1)),
        12_345,
        size,
      );
    });
    const result = await runToolContract(searchDocumentsTool, { query: 'lov', limit, page });
    expect(result.structuredContent).toMatchObject({
      total: 12_345,
      page,
      limit: Math.min(limit, 100),
      next_page: null,
      has_more: false,
      notices: expect.arrayContaining([expect.stringContaining('10,000')]),
    });
    const documents = searchDocumentsTool.output.parse(result.structuredContent).documents;
    expect(documents.map((row) => row.eli_path)).toEqual(
      Array.from({ length: count }, (_, i) => `/eli/lta/1999/${first + i}`),
    );
    expect(rendered(result).join('\n')).toContain('10,000');
    expect(rendered(result).join('\n')).toContain('"next_page": null');
    expect(calls).toHaveLength(1);
  },
);

it('rejects an unreachable page before fetching', async () => {
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(searchDocumentsTool, {
    query: 'lov',
    page: 1000,
    limit: 10,
  });
  expectFailure(result, JsonRpcErrorCode.ValidationError, 'invalid_filter', 'narrow');
  expect(rendered(result).join('\n')).toContain('10,000');
  expect(calls).toHaveLength(0);
});

it.each([
  [9990, 0],
  [9995, 5],
  [10_000, 10],
])('keeps the true last page when all %i matches fit inside the window', async (total, count) => {
  stubHttp(() =>
    searchResponse(
      Array.from({ length: total - 9900 }, (_, index) => searchRow(9901 + index)),
      total,
      100,
    ),
  );
  const result = await runToolContract(searchDocumentsTool, { page: 333, limit: 30 });
  expect(result.structuredContent).toMatchObject({ total, next_page: null, has_more: false });
  expect(searchDocumentsTool.output.parse(result.structuredContent).documents).toHaveLength(count);
  expect(rendered(result).join('\n')).not.toContain('Only the first 10,000');
});

it('returns all 100 rows when the requested page reaches the cap', async () => {
  const calls = stubHttp(() =>
    searchResponse(
      Array.from({ length: 100 }, (_, i) => searchRow(i + 1)),
      101,
      100,
    ),
  );
  const result = await runToolContract(searchDocumentsTool, { limit: 100 });
  expect(result.structuredContent).toMatchObject({
    total: 101,
    limit: 100,
    next_page: 1,
    notices: [],
  });
  expect(searchDocumentsTool.output.parse(result.structuredContent).documents).toHaveLength(100);
  expect(rendered(result).join('\n')).toContain(
    `[${origin}/eli/lta/1999/100](<${origin}/eli/lta/1999/100>)`,
  );
  expect(calls.map((url) => url.searchParams.get('ps'))).toEqual(['100']);
});

it.each([
  { input: { query: 'law (amended)' }, hint: 'unsupported punctuation' },
  { input: { ministry: 'unknown' }, hint: 'topic ministries' },
  { input: { celex: '123' }, hint: '32016R0679' },
  { input: { year_from: 23 }, hint: 'four-digit' },
  { input: { year_from: 2025, year_to: 2024 }, hint: 'year_from' },
  { input: { published_from: '2023-02-29' }, hint: 'YYYY-MM-DD' },
  { input: { document_types: ['unknown'] }, hint: 'topic document_types' },
])('rejects invalid filters before fetching: $input', async ({ input, hint }) => {
  const calls = stubHttp(() => Response.error());
  expectFailure(
    await runToolContract(searchDocumentsTool, input),
    JsonRpcErrorCode.ValidationError,
    'invalid_filter',
    hint,
  );
  expect(calls).toEqual([]);
});

it('reports pagination drift as source unavailability', async () => {
  stubHttp(() => searchResponse([], 1, 25));
  expectFailure(
    await runToolContract(searchDocumentsTool, {}),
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
  const result = runToolContract(searchDocumentsTool, {});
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
  ['document_types', { id: 310, code: 'fouæ', aliases: ['FOUC'] }],
  ['media', { code: 'ltb', search_id: 2 }],
  ['ministries', { id: 1, name: 'Justitsministeriet' }],
  [
    'identifiers',
    {
      form: 'canonical_eli',
      examples: expect.arrayContaining(['/eli/lta/2024/289', '/eli/fob/2019/0501']),
    },
  ],
  [
    'provisions',
    { form: 'section', examples: expect.arrayContaining(['§ 4, stk. 2, nr. 1, litra a']) },
  ],
  ['status', { status: 'sunset_clause', code: 70 }],
  [
    'search_syntax',
    { form: 'boolean', examples: expect.arrayContaining(['persondata AND behandling']) },
  ],
  ['change_reasons', { reason: 'RemovedDocument' }],
  ['coverage', { scope: 'lex_dania', meaning: expect.stringContaining('2007-09-24') }],
] as const)('lists %s offline with equivalent formatted rows', async (topic, expected) => {
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(listReferenceTool, { topic });
  expect(result.structuredContent).toMatchObject({
    topic,
    entries: expect.arrayContaining([expect.objectContaining(expected)]),
  });
  const [data, source] = rendered(result);
  const { entries, source: sourceUrl } = listReferenceTool.output.parse(result.structuredContent);
  const encoded = { topic, entries };
  expect(data).toBe(`\`\`\`json\n${JSON.stringify(encoded, null, 2)}\n\`\`\``);
  expect(source).toBe(`source: [${sourceUrl}](<${sourceUrl}>)`);
  expect(calls).toEqual([]);
});
