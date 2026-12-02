/** @fileoverview Citation batch contract and ELI successor traversal. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { lookupCitationTool } from '@/mcp-server/tools/definitions/lookup-citation.tool.js';
import {
  expectFailure,
  origin,
  rendered,
  searchResponse,
  searchRow,
  stubHttp,
} from './http-fixture.js';

const ontology = 'http://data.europa.eu/eli/ontology#';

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

it('preserves mixed citation order, a nested provision, ambiguity and multi-hop consolidation', async () => {
  const first = '/eli/lta/2018/502';
  const middle = '/eli/lta/2021/202';
  const terminal = '/eli/lta/2024/289';
  const missing = '/eli/lta/2018/999';
  const calls = stubHttp((url) => {
    if (url.pathname === `${first}.json`) return graph(first, [middle, middle]);
    if (url.pathname === `${middle}.json`) return graph(middle, [terminal]);
    if (url.pathname === `${terminal}.json`) return graph(terminal);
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
    ].sort(),
  );
});

it('exposes competing consolidations as an item-local ambiguity', async () => {
  const root = '/eli/lta/2017/14';
  const branches = ['/eli/lta/2018/15', '/eli/lta/2019/16'];
  stubHttp((url) =>
    url.pathname === `${root}.json` ? graph(root, branches) : graph(url.pathname.slice(0, -5)),
  );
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
  stubHttp((url) =>
    url.pathname === `${root}.json` ? graph(root, [second]) : graph(second, [root]),
  );
  expectFailure(
    await runToolContract(lookupCitationTool, { citations: [root] }),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'Retry the same tool later',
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
  expectFailure(
    result,
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'Retry the same tool later',
  );
  expect(calls).toHaveLength(1);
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
