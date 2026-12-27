/** @fileoverview Citation batch contract and ELI successor traversal. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocumentTool } from '@/mcp-server/tools/definitions/get-document.tool.js';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { lookupCitationTool } from '@/mcp-server/tools/definitions/lookup-citation.tool.js';
import { searchDocumentsTool } from '@/mcp-server/tools/definitions/search-documents.tool.js';
import { parseEli, parseIdentifier } from '@/services/eli/identifier.js';
import { parseCitation } from '@/services/eli/resolve.js';
import { invalidateSource } from '@/services/retsinformation-http/source.js';
import { eli, output, publisher, websiteDocument } from '../document-graph/publisher-fixture.js';
import {
  expectFailure,
  origin,
  rendered,
  searchResponse,
  searchRow,
  stubHttp,
} from './http-fixture.js';

const ontology = 'http://data.europa.eu/eli/ontology#';

beforeEach(invalidateSource);

function timelineRow(href: string, documentTypeId: number, supplied: Record<string, unknown> = {}) {
  return {
    href,
    documentTypeId,
    documentType: 'LOV',
    shortName: 'Lov',
    isHistoric: true,
    isMainLaw: false,
    isCurrentDocument: false,
    isOutOfOrder: false,
    errorsBeforeItem: [],
    errorsAfterItem: [],
    ...supplied,
  };
}

function chainTimeline(anchor: string, principal: string, predecessor?: string) {
  return Response.json([
    timelineRow(principal, 10, { isMainLaw: true }),
    ...(predecessor ? [timelineRow(predecessor, 30)] : []),
    timelineRow(anchor, 30, { isCurrentDocument: true }),
  ]);
}

it('ignores foreign consolidations that also list the original law in consolidates', async () => {
  const original = '/eli/lta/2000/429';
  const foreign = '/eli/lta/2006/158';
  const foreignPrincipal = '/eli/lta/1927/40';
  const accession = 'A20060015829';
  publisher({
    [`${original}.json`]: eli(original, 'LOVH', { consolidated_by: [foreign] }),
    [`${foreign}.json`]: eli(
      foreign,
      'LBKH',
      { consolidates: [foreignPrincipal, original] },
      accession,
    ),
    [`/api/document${foreign}`]: websiteDocument(accession),
    '/api/document/241483/timeline': Response.json([
      timelineRow(foreignPrincipal, 10, { isMainLaw: true }),
      timelineRow(original, 10),
      timelineRow(foreign, 30, { isCurrentDocument: true }),
    ]),
  });
  const result = lookupCitationTool.output.parse(
    output(await runToolContract(lookupCitationTool, { citations: [original] })),
  );
  expect(result.results[0]).toMatchObject({
    found: true,
    document: { eli_path: original },
    resolved_from: { consolidation_hops: [] },
  });
  expect(result.results[0]).not.toHaveProperty('current_consolidation');
});

it('preserves valid peers and per-item context after an independent source failure', async () => {
  const healthy = '/eli/lta/2024/777';
  const unreadable = '/eli/lta/2025/888';
  const duplicate = `${unreadable} § 6`;
  const calls = stubHttp((url) => {
    if (url.pathname === `${healthy}.json`) return graph(healthy);
    expect(url.pathname).toBe(`${unreadable}.json`);
    return new Response(null, { status: 403 });
  });
  const result = output(
    await runToolContract(lookupCitationTool, { citations: [unreadable, healthy, duplicate] }),
  );
  expect(result).toMatchObject({
    results: [
      { found: false, citation: unreadable, reason: 'source_unavailable', retryable: false },
      { found: true, citation: healthy },
      {
        found: false,
        citation: duplicate,
        provision: '§ 6',
        reason: 'source_unavailable',
        retryable: false,
      },
    ],
  });
  expect(calls.filter((url) => url.pathname === `${unreadable}.json`)).toHaveLength(1);
});

it('retains retry guidance after a transient source failure exhausts its attempts', async () => {
  vi.useFakeTimers();
  const citation = '/eli/lta/2025/889';
  const calls = stubHttp(() => new Response(null, { status: 503 }));
  const result = runToolContract(lookupCitationTool, { citations: [citation] });
  await vi.advanceTimersByTimeAsync(4000);
  expect(output(await result)).toMatchObject({
    results: [
      {
        citation,
        found: false,
        reason: 'source_unavailable',
        retryable: true,
        guidance: expect.stringContaining('Repeat dklaw_lookup_citation later'),
      },
    ],
  });
  expect(calls).toHaveLength(2);
});

it('preserves in-flight caller cancellation instead of returning a source error row', async () => {
  const controller = new AbortController();
  const cancelled = new DOMException('Cancelled lookup', 'AbortError');
  const calls = stubHttp((_url, init) => {
    controller.abort(cancelled);
    init?.signal?.throwIfAborted();
    return new Response(null, { status: 503 });
  });
  const input = { citations: ['/eli/lta/2025/890'] };
  const context = createMockContext({
    signal: controller.signal,
    errors: lookupCitationTool.errors,
  });
  await expect(lookupCitationTool.handler(input, context)).rejects.toBe(cancelled);
  expect(calls).toHaveLength(1);
});

it('distinguishes an unreadable timeline from a verified foreign consolidation', async () => {
  const root = '/eli/lta/2010/800';
  const candidate = '/eli/lta/2015/801';
  const calls = publisher({
    [`${root}.json`]: eli(root, 'LOVH', { consolidated_by: [candidate] }),
    [`${candidate}.json`]: eli(candidate, 'LBKH', { consolidates: [root] }),
    [`/api/document${candidate}`]: websiteDocument('A20150080129', { id: 932 }),
    '/api/document/932/timeline': new Response(null, { status: 403 }),
  });
  expect(output(await runToolContract(lookupCitationTool, { citations: [root] }))).toMatchObject({
    results: [{ citation: root, found: false, reason: 'source_unavailable' }],
  });
  expect(calls).toHaveLength(4);
});

it.each(['reciprocal', 'missing reverse edge', 'empty only', 'malformed', 'missing anchor'])(
  'requires verified convergence to continue past an empty timeline (%s)',
  async (evidence) => {
    const root = '/eli/lta/1985/571';
    const older = '/eli/retsinfo/1991/11006';
    const verified = '/eli/lta/2007/1365';
    const terminal = '/eli/lta/2014/433';
    const routes = {
      [`${root}.json`]: eli(root, 'LOVH', {
        consolidated_by: evidence === 'empty only' ? [older] : [older, verified],
      }),
      [`${older}.json`]: eli(older, 'DSKH', { consolidated_by: [verified] }),
      [`${verified}.json`]: eli(verified, 'LBKH', {
        consolidated_by: [terminal],
        consolidates: evidence === 'missing reverse edge' ? [root] : [root, older],
      }),
      [`${terminal}.json`]: eli(terminal, 'LBKH', { consolidates: [verified] }),
      [`/api/document${older}`]: websiteDocument('A19910110030', { id: 59053 }),
      [`/api/document${verified}`]: websiteDocument('A20070136529', { id: 105127 }),
      [`/api/document${terminal}`]: websiteDocument('A20140043329', { id: 161411 }),
      '/api/document/59053/timeline': Response.json(
        evidence === 'malformed'
          ? {}
          : evidence === 'missing anchor'
            ? [timelineRow(root, 10, { isMainLaw: true })]
            : [],
      ),
      '/api/document/105127/timeline': chainTimeline(verified, root),
      '/api/document/161411/timeline': chainTimeline(terminal, root, verified),
    };
    publisher(routes);
    const result = await runToolContract(lookupCitationTool, { citations: [root] });
    expect(output(result)).toMatchObject({
      results: [
        evidence === 'reciprocal'
          ? {
              found: true,
              document: { eli_path: root },
              current_consolidation: { eli_path: terminal },
              resolved_from: {
                consolidation_hops: [{ eli_path: verified }, { eli_path: terminal }],
              },
            }
          : { found: false, reason: 'source_unavailable', retryable: false },
      ],
    });
    expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  },
);

it('preserves padded Ombudsman ELIs without conflating a differently numbered URL', async () => {
  const padded = '/eli/fob/2019/0501';
  const unpadded = '/eli/fob/2019/501';
  const calls = publisher({
    [`${padded}.json`]: eli(padded, 'FOUC'),
    [`${unpadded}.json`]: new Response(null, { status: 404 }),
  });
  const result = await runToolContract(lookupCitationTool, {
    citations: [
      padded,
      `${origin}${padded}/dan/xml`,
      unpadded,
      '/eli/fob/2019/0000',
      '/eli/lta/2019/0501',
    ],
  });
  expect(output(result)).toMatchObject({
    results: [
      {
        found: true,
        document: { eli_path: padded },
        resolved_from: { matched: { eli_path: padded } },
      },
      {
        found: true,
        document: { eli_path: padded },
        resolved_from: { matched: { eli_path: padded } },
      },
      { found: false, reason: 'not_found' },
      { found: false, reason: 'invalid_identifier' },
      { found: false, reason: 'invalid_identifier' },
    ],
  });
  expect(calls.map((url) => url.pathname)).toEqual([`${padded}.json`, `${unpadded}.json`]);
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
});

it('keeps a current exact title and does not broaden a failed current search', async () => {
  const current = '/eli/lta/2014/433';
  const calls = stubHttp((url) => {
    if (url.pathname === `${current}.json`) return eli(current, 'LBKH');
    expect(url.pathname).toBe('/api/documentsearch');
    expect(url.searchParams.get('h')).toBe('false');
    if (url.searchParams.get('pttl') === 'Kildeloven') return new Response(null, { status: 403 });
    return searchResponse([{ ...searchRow(161411, current), isHistoryFlag: false }], 1, 25);
  });
  const result = await runToolContract(lookupCitationTool, {
    citations: ['Forvaltningsloven', 'Kildeloven'],
  });
  expect(output(result)).toMatchObject({
    results: [
      { found: true, document: { eli_path: current, current_text: true } },
      { found: false, reason: 'source_unavailable', retryable: false },
    ],
  });
  expect(calls.filter((url) => url.pathname === '/api/documentsearch')).toHaveLength(2);
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
});

it('uses historical exact-title results only after zero current matches', async () => {
  const historical = '/eli/lta/2000/429';
  const calls = stubHttp((url) => {
    if (url.pathname === `${historical}.json`) return eli(historical, 'LOVH');
    expect(url.pathname).toBe('/api/documentsearch');
    const title = url.searchParams.get('pttl');
    if (url.searchParams.get('h') === 'false') return searchResponse([], 0, 25);
    if (title === 'Persondataloven')
      return searchResponse([{ ...searchRow(429, historical), isHistoryFlag: true }], 1, 25);
    if (title === 'Aktieselskabsloven')
      return searchResponse(
        Array.from({ length: 5 }, (_, index) => ({ ...searchRow(index + 1), isHistoryFlag: true })),
        5,
        25,
      );
    return searchResponse([], 0, 25);
  });
  const result = await runToolContract(lookupCitationTool, {
    citations: ['Persondataloven', 'Aktieselskabsloven', 'Ukendtloven', 'Persondataloven § 6'],
  });
  const structured = output(result);
  expect(structured).toMatchObject({
    results: [
      { found: true, document: { eli_path: historical, current_text: false } },
      {
        found: false,
        reason: 'ambiguous',
        candidate_total: 5,
        candidates: Array.from({ length: 5 }, () => ({ current_text: false })),
        guidance: expect.stringContaining('status: "all"'),
      },
      {
        found: false,
        reason: 'not_found',
        guidance: expect.stringMatching(/query.*dklaw_search_documents.*dklaw_list_reference/u),
      },
      { found: true, provision: '§ 6', document: { eli_path: historical } },
    ],
  });
  expect(calls.filter((url) => url.pathname === '/api/documentsearch')).toHaveLength(6);
  expect(calls.filter((url) => url.pathname === `${historical}.json`)).toHaveLength(1);
  expect(structured).toMatchObject({
    results: expect.arrayContaining([
      {
        citation: 'Ukendtloven',
        found: false,
        reason: 'not_found',
        guidance: expect.not.stringMatching(/exact popular title|status: "all"/u),
      },
    ]),
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
});

it('offers full-text search after an exact popular-title search misses', async () => {
  const calls = stubHttp((url) => searchResponse([], 0, Number(url.searchParams.get('ps'))));
  const result = await runToolContract(searchDocumentsTool, {
    popular_title: 'Ukendtloven',
    status: 'all',
  });
  const wire = rendered(result).join('\n');
  expect(result.structuredContent).toMatchObject({
    documents: [],
    total: 0,
    notices: [expect.stringMatching(/query.*Danish/u)],
  });
  expect(wire).toMatch(/query.*Danish/u);
  expect(wire).not.toContain('try an exact popular title');
  expect(calls.map((url) => url.searchParams.get('pttl'))).toEqual(['Ukendtloven']);
});

it('requires rooted paths in publisher records and preserves a real leap day in citations', () => {
  expect(parseEli('eli/lta/2018/502')).toBeNull();
  expect(parseEli('/eli/lta/2018/502')).toEqual({
    eli_path: '/eli/lta/2018/502',
    eli_uri: `${origin}/eli/lta/2018/502`,
  });
  expect(parseIdentifier('BEK nr 77 af 29.2.2024')).toMatchObject({
    kind: 'dated',
    path: '/eli/regel/bek/2024/02/29/77',
  });
});

it('normalizes new citation spellings before verifying the published identity', async () => {
  const path = '/eli/lta/2018/502';
  const alias = '/eli/regel/lov/2018/05/23/502';
  const wrongNumber = '/eli/regel/lov/2018/05/23/503';
  const calls = stubHttp((url) => {
    if (url.pathname === `${path}.json`) return eli(path, 'LOVH');
    expect([`${alias}.json`, `${wrongNumber}.json`]).toContain(url.pathname);
    return Response.json([
      {
        '@id': origin + path,
        '@type': [`${ontology}LegalResource`],
        [`${ontology}type_document`]: [
          { '@id': `${origin}/eli/resource/authority/type_document#LOVH` },
        ],
        [`${ontology}date_document`]: [{ '@value': '23-05-2018 00:00:00' }],
        [`${ontology}number`]: [{ '@value': '502' }],
      },
    ]);
  });
  const accepted = [
    'lov nr. 502 af 23/5/2018 § 4 a, stk. 2',
    'lov nr. 502 af 23/05/2018',
    'lov nr. 502 af 2018-05-23',
    'lov nr. 502 af 23-5-2018',
    'lov nr. 502 af 23-05-2018',
    'eli/lta/2018/502',
    ' ELI/LTA/2018/502/dan/xml ',
    'eli/regel/lov/2018/5/23/502',
    'retsinformation.dk/eli/lta/2018/502',
    'WWW.RETSINFORMATION.DK/eli/lta/2018/502/dan/xml',
  ];
  const rejected = [
    'lov nr. 502 af 2018-05-3',
    'lov nr. 502 af 29/2/2018',
    'lov nr. 502 af 23/5.2018',
    'lov nr. 502 af 23-5/2018',
    'lov nr. 502 af 23.5-2018',
    'lov nr. 502 af 29-2-2018',
    'retsinformation.dk.example.org/eli/lta/2018/502',
    'elsewhere.dk/eli/lta/2018/502',
    'www.retsinformation.dk:443/eli/lta/2018/502',
    'www.retsinformation.dk@elsewhere.dk/eli/lta/2018/502',
    'www.retsinformation.dk/eli/lta/2018/502?format=xml',
    'www.retsinformation.dk/eli/lta/2018/502#P1',
  ];
  const badAlias = 'lov nr. 503 af 2018-05-23';
  const result = await runToolContract(lookupCitationTool, {
    citations: [...accepted, ...rejected, badAlias],
  });
  expect(output(result)).toMatchObject({
    results: [
      ...accepted.map((citation, index) => ({
        citation,
        found: true,
        document: { eli_path: path },
        ...(index === 0 && { provision: '§ 4 a, stk. 2' }),
      })),
      ...rejected.map((citation) => ({
        citation,
        found: false,
        reason: 'invalid_identifier',
        guidance: expect.stringContaining('identifiers'),
      })),
      { citation: badAlias, found: false, reason: 'not_found' },
    ],
  });
  expect(calls.map(({ pathname }) => pathname).sort()).toEqual(
    [alias, path, wrongNumber].map((value) => `${value}.json`).sort(),
  );
  const reference = await runToolContract(listReferenceTool, { topic: 'identifiers' });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(reference.structuredContent).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({
        form: 'canonical_eli',
        grammar: expect.stringContaining('scheme'),
      }),
      expect.objectContaining({
        form: 'danish_citation',
        grammar: expect.stringContaining('YYYY-MM-DD'),
      }),
    ]),
  });
  expect(rendered(reference).join('\n')).toContain('YYYY-MM-DD');
  expect(rendered(reference).join('\n')).toContain('D-M-YYYY');
  expect(rendered(reference).join('\n')).toContain('eli/lta/2018/502');
});

it.each([
  ['eli/fob/2019/0501', { kind: 'canonical', path: '/eli/fob/2019/0501' }],
  ['eli/ft/202312l00079', { kind: 'canonical', path: '/eli/ft/202312L00079' }],
  ['eli/accn/a20240028929', { kind: 'accession', path: '/eli/accn/A20240028929' }],
  ['LBK nr 289 af 8-3-2024', { kind: 'dated', path: '/eli/regel/lbk/2024/03/08/289' }],
  ['LBK nr 289 af 08-3-2024', { kind: 'dated', path: '/eli/regel/lbk/2024/03/08/289' }],
  ['LBK nr 289 af 8-03-2024', { kind: 'dated', path: '/eli/regel/lbk/2024/03/08/289' }],
] as const)('parses %s as an explicit identifier', (input, expected) => {
  expect(parseIdentifier(input)).toMatchObject(expected);
});

it('rejects malformed bare ELI paths without a title search', async () => {
  const citations = [
    'eli/',
    'eli//lta/2018/502',
    'eli/lta/2018/502?format=xml',
    'eli/lta/2018/502/unknown',
  ];
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(lookupCitationTool, { citations });
  expect(output(result)).toMatchObject({
    results: citations.map((citation) => ({
      citation,
      found: false,
      reason: 'invalid_identifier',
    })),
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls).toEqual([]);
});

it.each(['eli/lta/2018/502', 'LBK nr 289 af 08-03-2024'])(
  'offers direct lookup for %s without rewriting the full-text query',
  async (query) => {
    const calls = stubHttp(() => searchResponse([], 0, 25));
    const result = await runToolContract(searchDocumentsTool, { query });
    expect(calls.map((url) => url.searchParams.get('t'))).toEqual([query]);
    expect(result.structuredContent).toMatchObject({
      notices: expect.arrayContaining([expect.stringContaining('dklaw_lookup_citation')]),
    });
    expect(rendered(result).join('\n')).toContain('dklaw_lookup_citation');
  },
);

it('returns out-of-range ELI misses without requesting the publisher shell', async () => {
  vi.useFakeTimers();
  const future = '/eli/lta/2205/289';
  const citations = [
    future,
    '/eli/lta/0001/289',
    '/eli/lta/1000/289',
    '/eli/lta/1599/289',
    '/eli/fob/2200/0501',
    '/eli/regel/lov/2205/01/01/289',
    'eli/lta/2205/289',
    'LBK nr 289 af 1-1-2205',
  ];
  const calls = stubHttp(
    () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
  );
  const documents = runToolContract(getDocumentTool, { document: future });
  const lookups = runToolContract(lookupCitationTool, { citations });
  await vi.advanceTimersByTimeAsync(4000);
  const document = await documents;
  expect(document.structuredContent).toMatchObject({ found: false, reason: 'not_found' });
  expect(rendered(document).join('\n')).toContain('not_found');
  expect(output(await lookups)).toMatchObject({
    results: citations.map((citation) => ({ citation, found: false, reason: 'not_found' })),
  });
  expect(calls).toEqual([]);
});

it('resolves an act with mixed JSON-LD commencement references', async () => {
  const act = '/eli/lta/2025/1765';
  const order = '/eli/lta/2026/990';
  const uri = origin + act;
  publisher({
    [`${act}.json`]: Response.json([
      {
        '@id': uri,
        '@type': [`${ontology}LegalResource`],
        [`${ontology}commenced_by`]: [{ '@id': origin + order }, { '@value': origin + order }],
      },
    ]),
  });
  expect(output(await runToolContract(lookupCitationTool, { citations: [act] }))).toMatchObject({
    results: [{ found: true, document: { eli_path: act } }],
  });
});

function graph(path: string, successors: string[] = []) {
  const url = origin + path;
  return Response.json([
    {
      '@id': url,
      '@type': [`${ontology}LegalResource`],
      [`${ontology}is_realized_by`]: [{ '@value': `${url}/dan` }],
      [`${ontology}consolidated_by`]: successors.map((successor) => ({
        '@value': origin + successor,
      })),
    },
    {
      '@id': `${url}/dan`,
      '@type': [`${ontology}LegalExpression`],
      [`${ontology}title`]: [{ '@value': `Titel ${path}` }],
    },
  ]);
}

it('recognizes a predecessor consolidation by its timeline when its ELI omits the type', async () => {
  const previous = '/eli/lta/2013/177';
  const current = '/eli/lta/2014/178';
  const principal = '/eli/lta/2010/176';
  publisher({
    [`${previous}.json`]: graph(previous, [current]),
    [`${current}.json`]: eli(current, 'LBKH', { consolidates: [previous] }),
    [`/api/document${previous}`]: websiteDocument('A20130017729', { id: 177 }),
    [`/api/document${current}`]: websiteDocument('A20140017829', { id: 178 }),
    '/api/document/177/timeline': chainTimeline(previous, principal),
    '/api/document/178/timeline': chainTimeline(current, principal, previous),
  });
  const result = await runToolContract(lookupCitationTool, { citations: [previous] });
  expect(output(result)).toMatchObject({
    results: [{ found: true, current_consolidation: { eli_path: current } }],
  });
});

it('preserves mixed citation order, a nested provision, ambiguity and multi-hop consolidation', async () => {
  const first = '/eli/lta/2018/502';
  const middle = '/eli/lta/2021/202';
  const terminal = '/eli/lta/2024/289';
  const missing = '/eli/lta/2018/999';
  const calls = stubHttp((url) => {
    if (url.pathname === `${first}.json`)
      return eli(first, 'LOVH', { consolidated_by: [middle, middle], changes: [middle] });
    if (url.pathname === `${middle}.json`)
      return eli(middle, 'LBKH', { consolidated_by: [terminal] }, 'A20210020229');
    if (url.pathname === `${terminal}.json`) return eli(terminal, 'LBKH', {}, 'A20240028929');
    if (url.pathname === `/api/document${middle}`)
      return websiteDocument('A20210020229', { id: 11 });
    if (url.pathname === `/api/document${terminal}`)
      return websiteDocument('A20240028929', { id: 12 });
    if (url.pathname === '/api/document/11/timeline') return chainTimeline(middle, first);
    if (url.pathname === '/api/document/12/timeline') return chainTimeline(terminal, first, middle);
    if (url.pathname === `${missing}.json`) return new Response(null, { status: 404 });
    expect(url.pathname).toBe('/api/documentsearch');
    expect(url.searchParams.get('pttl')).toBe('Fællesloven');
    expect(url.searchParams.get('h')).toBe('false');
    return searchResponse(
      Array.from({ length: 25 }, (_, i) => searchRow(i + 1)),
      26,
      25,
    );
  });
  const citations = [
    `${first} § 4 a, stk. 2, nr. 1, litra b`,
    missing,
    'Fællesloven',
    `${origin + first}/dan/xml`,
    'https://example.com/eli/lta/2018/502',
  ];
  const result = await runToolContract(lookupCitationTool, { citations });
  expect(result.structuredContent).toMatchObject({
    results: [
      {
        found: true,
        citation: citations[0],
        provision: '§ 4 a, stk. 2, nr. 1, litra b',
        document: { eli_path: first },
        current_consolidation: { eli_path: terminal },
        resolved_from: {
          input: citations[0],
          matched: { eli_path: first },
          consolidation_hops: [{ eli_path: middle }, { eli_path: terminal }],
        },
      },
      {
        found: false,
        citation: missing,
        reason: 'not_found',
        guidance: expect.stringContaining('dklaw_search_documents'),
      },
      {
        found: false,
        citation: 'Fællesloven',
        reason: 'ambiguous',
        candidate_total: 26,
        candidates: expect.arrayContaining([
          { eli_path: '/eli/lta/1999/25', eli_uri: `${origin}/eli/lta/1999/25` },
        ]),
        guidance: expect.stringContaining('popular_title'),
      },
      {
        found: true,
        citation: citations[3],
        resolved_from: { input: citations[3] },
        document: { eli_path: first },
      },
      {
        found: false,
        citation: citations[4],
        reason: 'invalid_identifier',
        guidance: expect.stringContaining('identifiers'),
      },
    ],
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls.map((url) => url.pathname).sort()).toEqual(
    [
      '/api/documentsearch',
      `${first}.json`,
      `${missing}.json`,
      `${middle}.json`,
      `${terminal}.json`,
      `/api/document${middle}`,
      `/api/document${terminal}`,
      '/api/document/11/timeline',
      '/api/document/12/timeline',
    ].sort(),
  );
});

it('exposes competing consolidations as an item-local ambiguity', async () => {
  const root = '/eli/lta/2017/14';
  const branches = ['/eli/lta/2018/15', '/eli/lta/2019/16'];
  publisher({
    [`${root}.json`]: eli(root, 'LOVH', { consolidated_by: branches }),
    ...Object.fromEntries(
      branches.flatMap((branch, index) => [
        [`${branch}.json`, eli(branch, 'LBKH')],
        [`/api/document${branch}`, websiteDocument('A20170001429', { id: 20 + index })],
        [`/api/document/${20 + index}/timeline`, chainTimeline(branch, root)],
      ]),
    ),
  });
  const result = await runToolContract(lookupCitationTool, { citations: [root] });
  expect(result.structuredContent).toMatchObject({
    results: [
      {
        found: false,
        citation: root,
        reason: 'ambiguous',
        candidates: branches.map((eli_path) => ({ eli_path })),
        guidance: expect.stringContaining('canonical ELI'),
      },
    ],
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
});

it('reports a successor cycle as a typed source failure', async () => {
  const root = '/eli/lta/2007/90';
  const second = '/eli/lta/2008/91';
  const principal = '/eli/lta/2005/89';
  publisher({
    [`${root}.json`]: eli(root, 'LBKH', { consolidated_by: [second] }),
    [`${second}.json`]: eli(second, 'LBKH', { consolidated_by: [root] }),
    [`/api/document${root}`]: websiteDocument('A20070009029', { id: 31 }),
    [`/api/document${second}`]: websiteDocument('A20080009129', { id: 32 }),
    '/api/document/31/timeline': chainTimeline(root, principal, second),
    '/api/document/32/timeline': chainTimeline(second, principal, root),
  });
  expect(output(await runToolContract(lookupCitationTool, { citations: [root] }))).toMatchObject({
    results: [{ citation: root, found: false, reason: 'source_unavailable', retryable: false }],
  });
});

it('continues a historical consolidation without a principal marker using reciprocal source evidence', async () => {
  const initial = '/eli/lta/2006/159';
  const successor = '/eli/lta/2014/1076';
  publisher({
    [`${initial}.json`]: eli(initial, 'LBKH', { consolidated_by: [successor] }),
    [`${successor}.json`]: eli(successor, 'LBKH', { consolidates: [initial] }),
    [`/api/document${initial}`]: websiteDocument('A20060015929', { id: 34 }),
    [`/api/document${successor}`]: websiteDocument('A20140107629', { id: 35 }),
    '/api/document/34/timeline': Response.json([
      timelineRow(initial, 30, { isCurrentDocument: true }),
    ]),
    '/api/document/35/timeline': Response.json([
      timelineRow(initial, 30),
      timelineRow(successor, 30, { isCurrentDocument: true }),
    ]),
  });
  expect(output(await runToolContract(lookupCitationTool, { citations: [initial] }))).toMatchObject(
    {
      results: [{ found: true, current_consolidation: { eli_path: successor } }],
    },
  );
});

it('returns rate limiting after retrying a metadata lookup', async () => {
  vi.useFakeTimers();
  const calls = stubHttp(() => new Response(null, { status: 429 }));
  const pending = runToolContract(lookupCitationTool, { citations: ['/eli/lta/2001/11'] });
  await vi.advanceTimersByTimeAsync(4000);
  expectFailure(
    await pending,
    JsonRpcErrorCode.RateLimited,
    'source_rate_limited',
    'After the retry interval',
  );
  expect(calls).toHaveLength(2);
});

it('reports a successful null metadata body as malformed, not an authoritative 404', async () => {
  const calls = stubHttp(() => Response.json(null));
  const result = await runToolContract(lookupCitationTool, { citations: ['/eli/lta/2002/12'] });
  expect(output(result)).toMatchObject({
    results: [{ found: false, reason: 'source_unavailable', retryable: false }],
  });
  expect(calls).toHaveLength(1);
});

it('still reads routed boundary years and accession paths, and retries unexpected HTML', async () => {
  vi.useFakeTimers();
  const first = '/eli/lta/1600/1';
  const last = '/eli/lta/2199/1';
  const future = '/eli/lta/2028/289';
  const accession = '/eli/accn/A22050028905';
  const parliament = '/eli/ft/220512L00289';
  const html = '/eli/lta/2024/889';
  const calls = stubHttp((url) => {
    if (url.pathname === `${first}.json`) return eli(first, 'LOVH');
    if (url.pathname === `${last}.json`) return eli(last, 'LOVH');
    if (url.pathname === `${html}.json`)
      return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
    return new Response(null, { status: 404 });
  });
  const pending = runToolContract(lookupCitationTool, {
    citations: [first, last, future, accession, parliament, html],
  });
  await vi.advanceTimersByTimeAsync(4000);
  expect(output(await pending)).toMatchObject({
    results: [
      { citation: first, found: true, document: { eli_path: first } },
      { citation: last, found: true, document: { eli_path: last } },
      { citation: future, found: false, reason: 'not_found' },
      { citation: accession, found: false, reason: 'not_found' },
      { citation: parliament, found: false, reason: 'not_found' },
      { citation: html, found: false, reason: 'source_unavailable', retryable: true },
    ],
  });
  expect(calls.map(({ pathname }) => pathname).sort()).toEqual(
    [first, last, future, accession, parliament, html, html].map((path) => `${path}.json`).sort(),
  );
});

it('returns the first 25 citations and preserves the exact remaining inputs', async () => {
  const found = '/eli/lta/2024/780';
  const missing = '/eli/lta/2024/781';
  const calls = stubHttp((url) =>
    url.pathname === `${found}.json` ? graph(found) : new Response(null, { status: 404 }),
  );
  const accepted = [found, missing, ...Array.from({ length: 23 }, () => found)];
  const remaining = ['  /eli/lta/2024/290  ', '§ "1"'];
  const result = await runToolContract(lookupCitationTool, {
    citations: [...accepted, ...remaining],
  });
  const partial = lookupCitationTool.output.parse(result.structuredContent);
  expect(partial).toMatchObject({
    results: accepted.map((citation) => ({ citation, found: citation === found })),
    remaining_citations: remaining,
    batch_guidance: expect.stringContaining('dklaw_lookup_citation'),
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls.map((url) => url.pathname)).toEqual([`${found}.json`, `${missing}.json`]);
  const exact = await runToolContract(lookupCitationTool, { citations: accepted });
  expect(exact.structuredContent).toEqual({ results: partial.results });
});

it.each([{ citations: [] }, { citations: ['  '] }])(
  'rejects a malformed batch',
  async ({ citations }) => {
    const calls = stubHttp(() => Response.error());
    const result = await runToolContract(lookupCitationTool, { citations });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(rendered(result).join('\n')).toContain('dklaw_lookup_citation');
    expect(calls).toEqual([]);
  },
);

describe('rule, decision, and Ombudsman short-name citations', () => {
  /** Alias response carrying the identity fields a dated citation is verified against. */
  function aliasGraph(path: string, code: string, number: string, signed: string) {
    return Response.json([
      {
        '@id': origin + path,
        '@type': [`${ontology}LegalResource`],
        [`${ontology}type_document`]: [
          { '@id': `${origin}/eli/resource/authority/type_document#${code}` },
        ],
        [`${ontology}date_document`]: [{ '@value': `${signed} 00:00:00` }],
        [`${ontology}number`]: [{ '@value': number }],
      },
    ]);
  }
  const missing = () => new Response(null, { status: 404 });
  const dated = (path: string, typeCodes: string[]) => ({ kind: 'dated', path, typeCodes });
  const ombudsman = (path: string, typeCodes: string[]) => ({ kind: 'ombudsman', path, typeCodes });
  const opinion = ['FOUH', 'FOUC'];

  it.each([
    'Vejledning til lægerne om medicinsk cannabis',
    'Vejledning om forsyning med teknisk vand',
    'Vejledning om genopretningsplaner for pengeinstitutter,',
    'Skrivelse om bortfald af vejledning',
    'Finansloven',
    'Dom',
  ])('keeps the popular title %s on the title path', (title) => {
    expect(parseIdentifier(title)).toEqual({ kind: 'title', title });
  });

  it.each([
    [
      'lov nr. 502 af 23. maj 2018',
      dated('/eli/regel/lov/2018/05/23/502', ['LOVH', 'LOVC', 'LBKH']),
    ],
    ['LBK nr 289 af 8.3.2024', dated('/eli/regel/lbk/2024/03/08/289', ['LBKH'])],
    [
      'bekendtgørelse nr. 1 af 2. januar 2020',
      dated('/eli/regel/bek/2020/01/02/1', ['BEKH', 'BEKI', 'BEKC']),
    ],
    [
      'cirkulære nr. 9 af 1/1/2020',
      dated('/eli/regel/cir/2020/01/01/9', ['CIR1H', 'CIRH', 'CIR1C', 'CIRC']),
    ],
    [
      'anordning nr. 1027 af 24/09/2014',
      dated('/eli/regel/and/2014/09/24/1027', ['ANDH', 'ANDC', 'ANDI']),
    ],
    ['/eli/regel/lbk/2024/03/08/289', dated('/eli/regel/lbk/2024/03/08/289', ['LBKH'])],
    [
      'CIR nr 9090 af 12/02/2016',
      dated('/eli/regel/cir/2016/02/12/9090', ['CIR1H', 'CIRH', 'CIR1C', 'CIRC']),
    ],
  ])('keeps the existing dated form %s', (input, expected) => {
    expect(parseIdentifier(input)).toMatchObject(expected);
  });

  it.each([
    ['FOU nr 2026.2', ombudsman('/eli/fob/2026/2', opinion)],
    ['FOU nr 2019.0501', ombudsman('/eli/fob/2019/0501', opinion)],
    ['fou nr. 2019.501', ombudsman('/eli/fob/2019/501', opinion)],
    ['FOU 2026.2', ombudsman('/eli/fob/2026/2', opinion)],
    ['ISP nr 2012.0330', ombudsman('/eli/fob/2012/0330', ['ISPH', 'ISPC'])],
    ['EDP nr 2008.507', ombudsman('/eli/fob/2008/507', ['EDPH', 'EDPC'])],
    ['VEJ nr 9538 af 02/07/2018', dated('/eli/regel/vej/2018/07/02/9538', ['VEJ'])],
    ['vejledning nr. 9538 af 2. juli 2018', dated('/eli/regel/vej/2018/07/02/9538', ['VEJ'])],
    ['SKR nr 10320 af 20/11/2026', dated('/eli/regel/skr/2026/11/20/10320', ['SKR'])],
    ['Skrivelse nr 10320 af 20.11.2026', dated('/eli/regel/skr/2026/11/20/10320', ['SKR'])],
    ['CIS nr 10315 af 23/11/2026', dated('/eli/regel/cis/2026/11/23/10315', ['CIS'])],
    [
      'cirkulæreskrivelse nr. 10315 af 23. november 2026',
      dated('/eli/regel/cis/2026/11/23/10315', ['CIS']),
    ],
    ['CIR1H nr 10368 af 08/12/2026', dated('/eli/regel/cir1h/2026/12/08/10368', ['CIR1H'])],
    ['CIR1Æ nr 9898 af 01/09/2026', dated('/eli/regel/cir1c/2026/09/01/9898', ['CIR1C'])],
    ['ABK nr 286 af 16/02/2026', dated('/eli/regel/abk/2026/02/16/286', ['ABK'])],
    [
      'anordningsbekendtgørelse nr. 286 af 16. februar 2026',
      dated('/eli/regel/abk/2026/02/16/286', ['ABK']),
    ],
    ['ÅBR nr 337 af 26/02/2026', dated('/eli/regel/abr/2026/02/26/337', ['ABR'])],
    ['A\u030ABR nr 337 af 26/02/2026', dated('/eli/regel/abr/2026/02/26/337', ['ABR'])],
    ['ANG nr 920 af 27/10/2026', dated('/eli/regel/angi/2026/10/27/920', ['ANGI'])],
    ['BKI nr 3 af 25/06/2026', dated('/eli/regel/bki/2026/06/25/3', ['BKI'])],
    ['FIN nr 10249 af 16/12/2025', dated('/eli/regel/fin/2025/12/16/10249', ['FIN'])],
    ['LTB nr 1 af 25/06/2026', dated('/eli/regel/ltb/2026/06/25/1', ['LTB'])],
    ['DSK nr 9338 af 19/06/2003', dated('/eli/regel/dskh/2003/06/19/9338', ['DSKH'])],
    ['KEN nr 10354 af 17/11/2026', dated('/eli/afgoerelse/ken/2026/11/17/10354', ['KEN'])],
    ['AFG nr 10314 af 22/09/2026', dated('/eli/afgoerelse/afg/2026/09/22/10314', ['AFG'])],
    ['UDT nr 9885 af 29/08/2025', dated('/eli/afgoerelse/udt/2025/08/29/9885', ['UDT'])],
    ['DOM nr 11253 af 31/10/2006', dated('/eli/afgoerelse/dom/2006/10/31/11253', ['DOM'])],
    ['/eli/regel/lovh/2015/5/4/573', dated('/eli/regel/lovh/2015/05/04/573', ['LOVH'])],
    [
      '/eli/regel/lov/2015/5/4/573',
      dated('/eli/regel/lov/2015/05/04/573', ['LOVH', 'LOVC', 'LBKH']),
    ],
    ['/eli/regel/beki/2013/1/9/7', dated('/eli/regel/beki/2013/01/09/7', ['BEKI'])],
    ['/eli/regel/cir1h/2020/1/1/9', dated('/eli/regel/cir1h/2020/01/01/9', ['CIR1H'])],
    ['/ELI/REGEL/VEJ/2018/7/2/9538', dated('/eli/regel/vej/2018/07/02/9538', ['VEJ'])],
    [
      '/eli/afgoerelse/ken/2026/11/17/10354',
      dated('/eli/afgoerelse/ken/2026/11/17/10354', ['KEN']),
    ],
    [
      'https://www.retsinformation.dk/eli/afgoerelse/ken/2013/12/20/9929/dan/xml',
      dated('/eli/afgoerelse/ken/2013/12/20/9929', ['KEN']),
    ],
  ])('parses %s to its route and expected type codes', (input, expected) => {
    expect(parseIdentifier(input)).toMatchObject(expected);
  });

  it.each([
    '/eli/regel/ken/2026/11/17/10354',
    '/eli/afgoerelse/vej/2018/07/02/9538',
    '/eli/afgoerelse/lov/2018/05/23/502',
    '/eli/regel/stv/2000/01/01/20154',
    'STV nr 20154 af 01/01/2000',
    'KEN nr 10347',
    'VEJ nr 9538 af 30/02/2018',
    '/eli/regel/vej/2018/007/02/9538',
    '/eli/regel/vej/2018/0/02/9538',
    'FOU nr 2026.0',
    'FOU nr 26.2',
    'FOU nr 2026.2.1',
    'ISP nr 2012',
  ])('rejects the malformed or unrouted form %s', (input) => {
    expect(parseIdentifier(input)).toBeNull();
  });

  it('verifies Ombudsman prefixes separately when they share one read', async () => {
    const inspection = '/eli/fob/2012/0330';
    const opinionPath = '/eli/fob/2026/2';
    const unpadded = '/eli/fob/2019/501';
    const inquiry = '/eli/fob/2008/507';
    const calls = publisher({
      [`${inspection}.json`]: eli(inspection, 'ISPH'),
      [`${opinionPath}.json`]: eli(opinionPath, 'FOUH'),
      [`${unpadded}.json`]: missing(),
      [`${inquiry}.json`]: eli(inquiry, 'EDPH'),
    });
    const citations = [
      'FOU nr 2012.0330',
      'ISP nr 2012.0330',
      inspection,
      'FOU nr 2026.2',
      'FOU nr 2019.501',
      'EDP nr 2008.507 § 3',
    ];
    const result = await runToolContract(lookupCitationTool, { citations });
    expect(output(result)).toMatchObject({
      results: [
        { citation: 'FOU nr 2012.0330', found: false, reason: 'not_found' },
        {
          citation: 'ISP nr 2012.0330',
          found: true,
          document: { eli_path: inspection, type: { code: 'ISPH' } },
          resolved_from: { input: 'ISP nr 2012.0330', matched: { eli_path: inspection } },
        },
        { citation: inspection, found: true, document: { eli_path: inspection } },
        { found: true, document: { eli_path: opinionPath, type: { code: 'FOUH' } } },
        { found: false, reason: 'not_found' },
        { found: true, provision: '§ 3', document: { eli_path: inquiry } },
      ],
    });
    expect(calls.map(({ pathname }) => pathname).sort()).toEqual(
      [inquiry, inspection, unpadded, opinionPath].map((path) => `${path}.json`).sort(),
    );
  });

  it('resolves dated rule and decision citations through their alias routes', async () => {
    const guidance = '/eli/retsinfo/2018/9538';
    const decision = '/eli/retsinfo/2026/10354';
    const act = '/eli/lta/2015/573';
    const consolidation = '/eli/retsinfo/2003/9338';
    const routes: Record<string, Response> = {
      '/eli/regel/vej/2018/07/02/9538': aliasGraph(guidance, 'VEJ', '9538', '02-07-2018'),
      '/eli/regel/cis/2018/07/02/9538': missing(),
      '/eli/regel/vej/2018/07/02/99999': missing(),
      '/eli/afgoerelse/ken/2026/11/17/10354': aliasGraph(decision, 'KEN', '10354', '17-11-2026'),
      '/eli/regel/lovh/2015/05/04/573': aliasGraph(act, 'LOVH', '573', '04-05-2015'),
      '/eli/regel/dskh/2003/06/19/9338': aliasGraph(consolidation, 'DSKH', '9338', '19-06-2003'),
      '/eli/regel/bki/2026/06/25/3': aliasGraph('/eli/ltc/2026/3', 'BEKH', '3', '25-06-2026'),
      '/eli/regel/ltb/2026/06/25/1': aliasGraph('/eli/ltb/2026/1', 'LTB', '2', '25-06-2026'),
    };
    const calls = publisher(
      Object.fromEntries(Object.entries(routes).map(([path, body]) => [`${path}.json`, body])),
    );
    const result = await runToolContract(lookupCitationTool, {
      citations: [
        'VEJ nr 9538 af 02/07/2018',
        'CIS nr 9538 af 02/07/2018',
        'VEJ nr 99999 af 02/07/2018',
        'KEN nr 10354 af 17/11/2026',
        '/eli/afgoerelse/ken/2026/11/17/10354',
        'KEN nr 10354 af 17-11-2026 § 2',
        'eli/afgoerelse/ken/2026/11/17/10354',
        '/eli/regel/lovh/2015/5/4/573',
        'DSK nr 9338 af 19/06/2003 § 2',
        'BKI nr 3 af 25/06/2026',
        'LTB nr 1 af 25/06/2026',
      ],
    });
    expect(output(result)).toMatchObject({
      results: [
        { found: true, document: { eli_path: guidance, type: { code: 'VEJ' } } },
        { found: false, reason: 'not_found' },
        { found: false, reason: 'not_found' },
        { found: true, document: { eli_path: decision, type: { code: 'KEN' } } },
        { found: true, document: { eli_path: decision } },
        { found: true, provision: '§ 2', document: { eli_path: decision } },
        { found: true, document: { eli_path: decision } },
        { found: true, document: { eli_path: act, signed_on: '2015-05-04' } },
        { found: true, provision: '§ 2', document: { eli_path: consolidation } },
        { found: false, reason: 'not_found' },
        { found: false, reason: 'not_found' },
      ],
    });
    expect(calls.map(({ pathname }) => pathname).sort()).toEqual(
      Object.keys(routes)
        .map((path) => `${path}.json`)
        .sort(),
    );
  });

  it('answers out-of-window and unsupported forms without a source request', async () => {
    const calls = stubHttp(() => Response.error());
    const outOfWindow = [
      'VEJ nr 1 af 01/01/2200',
      'KEN nr 1 af 31/12/1599',
      'FOU nr 2200.1',
      '/eli/afgoerelse/ken/2200/1/1/1',
    ];
    const invalid = [
      '/eli/regel/ken/2026/11/17/10354',
      '/eli/afgoerelse/vej/2018/07/02/9538',
      'STV nr 20154 af 01/01/2000',
      'KEN nr 10347',
      'FOU nr 2026.0',
    ];
    const result = await runToolContract(lookupCitationTool, {
      citations: [...outOfWindow, ...invalid],
    });
    expect(output(result)).toMatchObject({
      results: [
        ...outOfWindow.map((citation) => ({ citation, found: false, reason: 'not_found' })),
        ...invalid.map((citation) => ({
          citation,
          found: false,
          reason: 'invalid_identifier',
          guidance: expect.stringContaining('topic identifiers'),
        })),
      ],
    });
    expect(calls).toEqual([]);
  });

  it('verifies an Ombudsman citation’s type when it names a document', async () => {
    const inspection = '/eli/fob/2012/0330';
    const calls = publisher({
      [`${inspection}.json`]: eli(inspection, 'ISPH'),
      [`${inspection}/xml`]: missing(),
      [`/api/document${inspection}`]: missing(),
    });
    const wrong = await runToolContract(getDocumentTool, { document: 'FOU nr 2012.0330' });
    expect(wrong.structuredContent).toMatchObject({ found: false, reason: 'not_found' });
    expect(rendered(wrong).join('\n')).toContain('not_found');
    expect(calls.map(({ pathname }) => pathname)).toEqual([`${inspection}.json`]);
    const right = await runToolContract(getDocumentTool, { document: 'ISP nr 2012.0330' });
    expect(output(right)).toMatchObject({
      found: true,
      document: { eli_path: inspection, type: { code: 'ISPH' } },
    });
  });

  it('lists the rule, decision, and Ombudsman forms in the identifiers reference', async () => {
    const result = await runToolContract(listReferenceTool, { topic: 'identifiers' });
    expect(result.structuredContent).toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({
          form: 'exact_date_eli',
          grammar: expect.stringContaining('/eli/afgoerelse/'),
          examples: expect.arrayContaining([
            '/eli/regel/lovh/2015/5/4/573',
            '/eli/afgoerelse/ken/2026/11/17/10354',
          ]),
        }),
        expect.objectContaining({
          form: 'danish_citation',
          grammar: expect.stringMatching(
            /CIR1H, CIR1Æ.*VEJ or vejledning.*KEN, AFG, UDT, and DOM/u,
          ),
          examples: expect.arrayContaining(['VEJ nr 9538 af 02/07/2018']),
        }),
        expect.objectContaining({
          form: 'ombudsman_citation',
          examples: ['FOU nr 2026.2', 'ISP nr 2012.0330', 'EDP nr 2008.507'],
        }),
      ]),
    });
    const wire = rendered(result).join('\n');
    expect(wire).toContain('ombudsman_citation');
    expect(wire).toContain('ISP nr 2012.0330');
    expect(wire).toContain('/eli/afgoerelse/');
    const { entries } = listReferenceTool.output.parse(result.structuredContent);
    for (const entry of entries) {
      if (!('examples' in entry) || entry.form === 'popular_title') continue;
      for (const example of entry.examples)
        expect(parseCitation(example).identifier, example).toMatchObject({
          kind: expect.not.stringMatching(/^title$/u),
        });
    }
  });

  describe('parser cost on caller-sized input', () => {
    const base = 5_000;
    const largest = 320_000;
    const fill = (unit: string, size: number) =>
      unit.repeat(Math.ceil(size / unit.length)).slice(0, size);

    /** Thread CPU milliseconds for `work`; parallel test files cannot inflate it. */
    function cpuMs(work: () => void): number {
      const start = process.threadCpuUsage();
      work();
      const { user, system } = process.threadCpuUsage(start);
      return (user + system) / 1000;
    }

    /**
     * Each sample parses 320k characters in all (many calls at small sizes, so a 5k call reads
     * above the clock) and keeps the least of five, since a collection pause only adds time. A
     * sample over the bound fails before the next size runs. The 5k baseline is re-timed beside
     * each larger size and growth is read against the slowest baseline: linear is 64, quadratic
     * 4,096.
     */
    function expectLinear(make: (size: number) => string, boundMs = 500): void {
      const perCall = (text: string) => {
        const calls = Math.max(1, Math.round(largest / text.length));
        const parse = text.startsWith('§') ? parseCitation : parseIdentifier;
        parse(text);
        const least = Math.min(
          ...Array.from({ length: 5 }, () =>
            cpuMs(() => {
              for (let call = 0; call < calls; call++) parse(text);
            }),
          ),
        );
        expect(least, `${calls} × ${text.length} characters`).toBeLessThan(boundMs);
        return least / calls;
      };
      const baseline = make(base);
      const baselines: number[] = [];
      let last = 0;
      for (let size = base * 2; size <= largest; size *= 2) {
        baselines.push(perCall(baseline));
        last = perCall(make(size));
      }
      expect(last / Math.max(...baselines)).toBeLessThan(256);
    }

    it.each([
      ['rule route code', (size: number) => `/eli/regel/${fill('a', size)}`],
      ['decision number', (size: number) => `/eli/afgoerelse/ken/2026/11/17/${fill('1', size)}x`],
      ['alias suffix', (size: number) => `/eli/regel/vej/2018/07/02/9538.${fill('x', size)}`],
      ['type word', (size: number) => fill('a', size)],
      ['type word and period', (size: number) => `${fill('a', size)}.x`],
      ['type word with digits', (size: number) => `${fill('a1', size)}.x`],
      ['dated number gap', (size: number) => `VEJ nr 1${fill(' ', size)}x`],
      ['dated nr gap', (size: number) => `KEN nr${fill(' ', size)}x`],
      ['dated gap before a broken line', (size: number) => `LOV 1 af ${fill(' ', size)}x\ny`],
      ['numbered gap', (size: number) => `LOV 1${fill('  \r\n', size)}fra 2024`],
      ['numbered digits', (size: number) => `LOV ${fill('1', size)}/2024`],
      ['bill number', (size: number) => `L ${fill('1', size)}x`],
      ['bill session', (size: number) => `2022/${fill('1', size)} LSF 2`],
      ['bill gap', (size: number) => `L 1${fill(' ', size)}x`],
      ['bill openers', (size: number) => `L 1 ${fill('(', size)}\ny`],
      ['section separator', (size: number) => `§ 1, litra i ${fill('i ', size)}Lov`],
      ['section gap', (size: number) => `§ 1${fill('  \r\n', size)}i Lov`],
      ['section line', (size: number) => `§ 1 i ${fill('x', size)}\ny`],
      ['dated date line', (size: number) => `VEJ nr 1 af ${fill('§1 x', size)}\ny`],
      ['dated line breaks', (size: number) => `VEJ nr 1${fill('  \r\n', size)}af x`],
      ['Ombudsman nr gap', (size: number) => `FOU nr${fill(' ', size)}x`],
      ['Ombudsman number', (size: number) => `FOU nr 2026.${fill('1', size)}x`],
      ['Ombudsman zeros', (size: number) => `FOU nr 2026.${fill('0', size)}`],
      ['Ombudsman line breaks', (size: number) => `FOU nr${fill('  \r\n', size)}2026.1x`],
      ['Ombudsman line', (size: number) => `ISP nr 2026.${fill('§1 x', size)}\ny`],
    ])('parses a long %s in linear time', (_shape, make) => expectLinear(make), 0);
  });
});
