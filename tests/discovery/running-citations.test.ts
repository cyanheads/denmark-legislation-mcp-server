/** @fileoverview Number, session and running-text citations at the publisher boundary. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it } from 'vitest';
import { getDocumentTool } from '@/mcp-server/tools/definitions/get-document.tool.js';
import { lookupCitationTool } from '@/mcp-server/tools/definitions/lookup-citation.tool.js';
import { searchDocumentsTool } from '@/mcp-server/tools/definitions/search-documents.tool.js';
import { parseIdentifier } from '@/services/eli/identifier.js';
import { parseCitation } from '@/services/eli/resolve.js';
import { invalidateSource } from '@/services/retsinformation-http/source.js';
import { origin, rendered, searchResponse, searchRow, stubHttp } from './http-fixture.js';

beforeEach(invalidateSource);

async function lookup(citations: string[]) {
  const reply = await runToolContract(lookupCitationTool, { citations });
  expect(rendered(reply)).toEqual([JSON.stringify(reply.structuredContent, null, 2)]);
  return lookupCitationTool.output.parse(reply.structuredContent).results;
}

it('keeps an unqualified title ending in s exact and rejects a standalone address', async () => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  expect(await lookup(['Lovens', '§ 5, litra i'])).toMatchObject([
    { reason: 'not_found' },
    { reason: 'invalid_identifier', provision: '§ 5, litra i' },
  ]);
  expect(calls.map(({ searchParams }) => searchParams.get('pttl'))).toEqual(['Lovens', 'Lovens']);
});

function record(path: string, type: string, number: string, shortName: string) {
  const o = 'http://data.europa.eu/eli/ontology#';
  return Response.json([
    {
      '@id': origin + path,
      '@type': [o + 'LegalResource'],
      [o + 'type_document']: [{ '@id': '#' + type }],
      [o + 'number']: [{ '@value': number }],
      [o + 'is_realized_by']: [{ '@value': origin + path + '/dan' }],
    },
    {
      '@id': origin + path + '/dan',
      '@type': [o + 'LegalExpression'],
      [o + 'title_short']: [{ '@value': shortName }],
    },
  ]);
}

it('resolves historical acts, verifies type families and preserves the input', async () => {
  const path = '/eli/lta/2018/502';
  const calls = stubHttp(({ pathname, searchParams }) => {
    if (pathname === path + '.json') return record(path, 'LOVH', '502', 'LOV nr 502 af 23/05/2018');
    expect(searchParams.get('dnr')).toBe('502');
    expect(searchParams.get('yl')).toBe('2018');
    expect(searchParams.get('yh')).toBe('2018');
    expect(searchParams.has('h')).toBe(false);
    if (searchParams.get('dt') === '30') return searchResponse([], 0, 100);
    expect(searchParams.getAll('dt')).toEqual(['10', '20']);
    return searchResponse(
      [{ ...searchRow(1, path), documentTypeEliCode: 'LOVH', isHistoryFlag: true }],
      1,
      100,
    );
  });
  const forms = ['LOV 502/2018', 'lov nr. 502 af 2018', 'LOV nr 502 fra 2018'] as const;
  const match = { found: true, document: { eli_path: path, current_text: false } };
  expect(await lookup([...forms, 'LBK 502/2018', 'LOV 502/2018 § 2'])).toMatchObject([
    ...forms.map((input) => ({ ...match, resolved_from: { input } })),
    { reason: 'not_found' },
    { ...match, provision: '§ 2' },
  ]);
  expect(calls).toHaveLength(3);
  const result = await runToolContract(getDocumentTool, {
    document: forms[0],
    version: 'as_given',
  });
  expect(result.structuredContent).toMatchObject(match);
  expect(rendered(result).join('')).toContain(path);
});

it('distinguishes a session span from a specific session and verifies the metadata', async () => {
  const first = '/eli/ft/202212L00030';
  const second = '/eli/ft/202222L00030';
  stubHttp(({ pathname, searchParams }) => {
    if (pathname === first + '.json') return record(first, 'LSFL', '30', '2022/1 LSF 30');
    if (pathname === second + '.json') return record(second, 'LSFL', '30', '2022/2 LSF 30');
    expect(searchParams.getAll('dt')).toEqual(['400']);
    expect(searchParams.get('dnr')).toBe('30');
    expect(searchParams.get('yl')).toBe('2022');
    return searchResponse(
      [first, second].map((path, i) => ({
        ...searchRow(i + 1, path),
        documentTypeEliCode: 'LSFL',
        shortName: '2022/' + (i + 1) + ' LSF 30',
      })),
      2,
      100,
    );
  });
  const candidates = [{ eli_path: first }, { eli_path: second }];
  expect(
    await lookup(['2022/2 LSF 30', 'L 30 (2022-23)', '2022/1 LSF 30', '2022/3 LSF 30']),
  ).toMatchObject([
    { document: candidates[1] },
    { reason: 'ambiguous', candidate_total: 2, candidates },
    { document: candidates[0] },
    { reason: 'not_found' },
  ]);
});

it('keeps split bills distinct from the original by short name', async () => {
  const path = '/eli/ft/199512KA0267';
  stubHttp(({ pathname, searchParams }) => {
    if (pathname === path + '.json') return record(path, 'LSFL', '267 A', '1995/1 LSF 267 A');
    expect(searchParams.get('dnr')).toBe('267');
    return searchResponse(
      [
        { ...searchRow(1, path), documentTypeEliCode: 'LSFL', shortName: '1995/1 LSF 267 A' },
        {
          ...searchRow(2, '/eli/ft/199512K00267'),
          documentTypeEliCode: 'LSFL',
          shortName: '1995/1 LSF 267',
        },
      ],
      2,
      100,
    );
  });
  expect(await lookup(['1995/1 LSF 267 A', 'L 267A (1995–96)'])).toMatchObject([
    { document: { eli_path: path } },
    { document: { eli_path: path } },
  ]);
});

it('checks all pages for a matching session and ignores passed bills', async () => {
  const path = '/eli/ft/202222L00030';
  const calls = stubHttp(({ pathname, searchParams }) => {
    if (pathname === path + '.json') return record(path, 'LSFL', '30', '2022/2 LSF 30');
    if (searchParams.get('page') === '0')
      return searchResponse(
        Array.from({ length: 100 }, (_, index) => ({
          ...searchRow(index + 1, '/eli/ft/202223L00030'),
          documentTypeEliCode: 'LSVL',
          shortName: '2022/2 LSV 30',
        })),
        101,
        100,
      );
    return searchResponse(
      [{ ...searchRow(101, path), documentTypeEliCode: 'LSFL', shortName: '2022/2 LSF 30' }],
      101,
      100,
    );
  });
  expect(await lookup(['2022/2 LSF 30'])).toMatchObject([{ document: { eli_path: path } }]);
  expect(calls.map((url) => url.searchParams.get('page'))).toEqual(['0', '1', null]);
});

it('treats unverifiable metadata as unavailable without affecting unrelated citations', async () => {
  const path = '/eli/retsinfo/2026/10469';
  stubHttp(({ pathname, searchParams }) => {
    if (pathname === path + '.json') return record(path, 'AFG', '10468', 'AFG nr 10468');
    if (searchParams.get('dnr') === '10469')
      return searchResponse([{ ...searchRow(1, path), documentTypeEliCode: 'AFG' }], 1, 100);
    if (searchParams.get('dnr') === '10468') return searchResponse([searchRow(2, path)], 1, 100);
    return searchResponse([], 0, 100);
  });
  expect(await lookup(['AFG 10469/2026', 'AFG 10468/2026', 'AFG 9999999/2026'])).toMatchObject([
    { reason: 'source_unavailable', retryable: false },
    { reason: 'source_unavailable' },
    { reason: 'not_found' },
  ]);
});

it('never removes s on an exact historical hit, ambiguity, source failure or section-first title', async () => {
  const path = '/eli/lta/2000/429';
  const calls = stubHttp(({ pathname, searchParams }) => {
    if (pathname === path + '.json') return record(path, 'LOVH', '429', 'LOV nr 429 af 31/05/2000');
    const title = searchParams.get('pttl');
    if (title === 'Fejls') return new Response(null, { status: 403 });
    if (title === 'Flers') return searchResponse([searchRow(1), searchRow(2)], 2, 25);
    if (title === 'Lovs' && !searchParams.has('h'))
      return searchResponse([searchRow(3, path)], 1, 25);
    return searchResponse([], 0, 25);
  });
  expect(
    await lookup(['Lovs § 5', 'Flers § 5', 'Fejls § 5', '§ 5 i IngenS', 'Ukendtss § 5']),
  ).toMatchObject([
    { document: { eli_path: path } },
    { reason: 'ambiguous' },
    { reason: 'source_unavailable' },
    { reason: 'not_found' },
    { reason: 'not_found' },
  ]);
  expect(calls.flatMap((url) => url.searchParams.getAll('pttl')).sort()).toEqual(
    [
      'Lovs',
      'Lovs',
      'Flers',
      'Fejls',
      'IngenS',
      'IngenS',
      'Ukendtss',
      'Ukendtss',
      'Ukendts',
      'Ukendts',
    ].sort(),
  );
});

it('rejects incomplete numbers and inconsistent spans without a title search', async () => {
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const invalid = [
    'L 30',
    'LSF 30',
    'L (2022-23)',
    'L 30 (2022-24)',
    '2022/1 LSF',
    'LOV 502',
    'LBK 1/23',
  ];
  expect(await lookup([...invalid, 'L 1 (1599-00)', 'AFG 1/2200'])).toMatchObject([
    ...invalid.map(() => ({ reason: 'invalid_identifier' })),
    { reason: 'not_found' },
    { reason: 'not_found' },
  ]);
  expect(calls).toEqual([]);
});

it.each(['LBK 289/2024', '2024/1 LSF 141'])('suggests direct lookup of %s', async (query) => {
  stubHttp(() => searchResponse([], 0, 25));
  const reply = await runToolContract(searchDocumentsTool, { query });
  expect(reply.structuredContent).toMatchObject({
    notices: expect.arrayContaining([expect.stringContaining('dklaw_lookup_citation')]),
  });
  expect(rendered(reply).join('')).toContain('dklaw_lookup_citation');
});

it.each([{ query: 'L 141 (2024-25)' }, { title: 'L 141 (2024-25)' }])(
  'routes unsupported bill punctuation to citation lookup',
  async (input) => {
    const calls = stubHttp(() => Response.error());
    const reply = await runToolContract(searchDocumentsTool, input);
    expect(reply.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'invalid_filter',
          recovery: { hint: expect.stringContaining('dklaw_lookup_citation') },
        },
      },
    });
    expect(rendered(reply).join('')).toContain('dklaw_lookup_citation');
    expect(calls).toEqual([]);
  },
);

it.each([true, false])(
  'keeps genitive retry isolated from exact misses (bare first %s)',
  async (bareFirst) => {
    const path = '/eli/lta/2000/429';
    const calls = stubHttp(({ pathname, searchParams }) => {
      if (pathname === path + '.json')
        return record(path, 'LOVH', '429', 'LOV nr 429 af 31/05/2000');
      if (searchParams.get('pttl') === 'Persondataloven' && !searchParams.has('h'))
        return searchResponse([{ ...searchRow(1, path), isHistoryFlag: true }], 1, 25);
      return searchResponse([], 0, 25);
    });
    const citations = ['Persondatalovens', 'Persondatalovens § 6'];
    const rows = await lookup(bareFirst ? citations : citations.reverse());
    expect(bareFirst ? rows : rows.reverse()).toMatchObject([
      { reason: 'not_found' },
      {
        citation: 'Persondatalovens § 6',
        provision: '§ 6',
        document: { eli_path: path, current_text: false },
      },
    ]);
    expect(calls.map(({ searchParams }) => searchParams.get('pttl'))).toEqual([
      'Persondatalovens',
      'Persondatalovens',
      'Persondataloven',
      'Persondataloven',
      null,
    ]);
  },
);

it('recognizes the section separator without swallowing letters or title words', () => {
  expect(parseCitation('§ 5, litra i, i Lov om noget i Danmark')).toMatchObject({
    identifier: { kind: 'title', title: 'Lov om noget i Danmark' },
    provision: '§ 5, litra i',
  });
  expect(parseCitation('§ 5, stk. 2, i lov nr. 502 af 23/05/2018')).toMatchObject({
    identifier: { kind: 'dated', path: '/eli/regel/lov/2018/05/23/502' },
    provision: '§ 5, stk. 2',
  });
  expect(parseCitation('§ 5 A\u030A, 1. pkt. i A\u030ABR 337/2026')).toMatchObject({
    identifier: { typeCodes: ['ABR'] },
    provision: '§ 5 å, 1. pkt.',
  });
  for (const text of ['§ x i Lov', '§ 5 i', '§ 5, litra i', '§ 5 i LOV 502', '§ 5 i § 6'])
    expect(parseCitation(text).identifier).toBeNull();
});

it.each([
  ['CIR1Æ', 'CIR1C'],
  ['CIR1H', 'CIR1H'],
  ['anordningsbekendtgørelse', 'ABK'],
  ['DSK', 'DSKH'],
  ['ÅBR', 'ABR'],
  ['ANG', 'ANGI'],
  ['AFG', 'AFG'],
  ['KEN', 'KEN'],
  ['VEJ', 'VEJ'],
  ['SKR', 'SKR'],
  ['BKI', 'BKI'],
  ['FIN', 'FIN'],
  ['LTB', 'LTB'],
  ['UDT', 'UDT'],
  ['DOM', 'DOM'],
  ['CIS', 'CIS'],
  ['cirkulære', 'CIRC'],
  ['anordning', 'ANDI'],
  ['bekendtgørelse', 'BEKI'],
  ['lovbekendtgørelse', 'LBKH'],
])('routes the number/year prefix %s', (word, code) => {
  expect(parseIdentifier(word + ' nr 1/2024')).toMatchObject({
    number: '1',
    year: '2024',
    typeCodes: expect.arrayContaining([code]),
  });
});
