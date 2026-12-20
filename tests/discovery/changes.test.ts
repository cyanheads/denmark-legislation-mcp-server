/** @fileoverview Publication windows, change-feed coverage, and daily fallback. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { trackChangesTool } from '@/mcp-server/tools/definitions/track-changes.tool.js';
import {
  expectFailure,
  origin,
  rendered,
  searchResponse,
  searchRow,
  stubHttp,
} from './http-fixture.js';

const yearEnd = { from: '1999-12-31', to: '1999-12-31' };
const contentChanged = 'DocumentContentChanged';

function publication(row: number, date = '31/12/1999') {
  return { ...searchRow(row), offentliggoerelsesDato: date, title: `Dansk titel ${row}` };
}

function atomEntry(path: string, date: string, reason: string, title: string) {
  const uri = origin + path;
  return `<entry><id>${uri}</id><title type="text">${title}</title><link href="${uri}"/><reasonForChange>${reason}</reasonForChange><changeDate>${date}</changeDate></entry>`;
}

it.each([
  { label: 'document types', filters: {}, ministryId: null },
  {
    label: 'document types, classification and ministry name',
    filters: { ministry: 'justitsministeriet', classification: 'rules' as const },
    ministryId: '1',
  },
  {
    label: 'numeric ministry ID',
    filters: { ministry: 1 },
    ministryId: '1',
  },
])(
  'pages an old publication window using $label and preserves the count past the end',
  async ({ filters, ministryId }) => {
    const rows = [
      ...Array.from({ length: 101 }, (_, index) => publication(index + 1)),
      publication(202, '01/01/2000'),
    ];
    const calls = stubHttp(({ pathname, searchParams }) => {
      expect(pathname).toBe('/api/documentsearch');
      expect(searchParams.getAll('dt')).toEqual(['10', '30']);
      expect(searchParams.get('ppm')).toBe('1');
      expect(searchParams.get('r')).toBe(ministryId);
      const lower = searchParams.get('dl') === '1999-12-31T00:00:00';
      expect(searchParams.get('dl')).toBe(lower ? '1999-12-31T00:00:00' : '2000-01-01T00:00:00');
      const source = lower ? rows : rows.slice(-1);
      const size = Number(searchParams.get('ps'));
      const offset = Number(searchParams.get('page')) * size;
      return searchResponse(source.slice(offset, offset + size), source.length, size);
    });
    const input = {
      ...yearEnd,
      ...filters,
      document_types: ['lovh', 'lbk'],
      medium: 'lta' as const,
      limit: 2,
    };
    const first = await runToolContract(trackChangesTool, input);
    const after = await runToolContract(trackChangesTool, { ...input, offset: 2, limit: 108 });
    const past = await runToolContract(trackChangesTool, { ...input, offset: 101 });
    expect(first.structuredContent).toMatchObject({
      total: 101,
      limit: 2,
      offset: 0,
      next_offset: 2,
      coverage: { source: 'website_search', completeness: 'exact', date_basis: 'publication_date' },
      items: [
        {
          eli_path: '/eli/lta/1999/101',
          date: '1999-12-31',
          reason: 'published',
          title: 'Dansk titel 101',
        },
        { eli_path: '/eli/lta/1999/100', date: '1999-12-31' },
      ],
    });
    expect(after.structuredContent).toMatchObject({
      total: 101,
      limit: 100,
      next_offset: null,
      notices: [expect.stringContaining('clamped')],
    });
    expect(trackChangesTool.output.parse(after.structuredContent).items).toHaveLength(99);
    expect(past.structuredContent).toMatchObject({
      items: [],
      total: 101,
      offset: 101,
      next_offset: null,
    });
    for (const result of [first, after, past])
      expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
    if (ministryId) {
      expect(first.structuredContent).toMatchObject({
        applied_filters: {
          ministry: 'Justitsministeriet',
          ...(filters.classification && { classification: filters.classification }),
        },
      });
    }
    expect(
      calls
        .filter((url) => url.searchParams.get('ps') === '100')
        .map((url) => url.searchParams.get('page')),
    ).toEqual(['0', '1', '0']);
  },
);

it.each([false, true])('reconciles a drifting count once (persistent: %s)', async (persistent) => {
  let sliceReads = 0;
  const calls = stubHttp(({ searchParams }) => {
    const size = Number(searchParams.get('ps'));
    if (searchParams.get('dl') === '2000-01-01T00:00:00') return searchResponse([], 0, size);
    if (size === 1) return searchResponse([publication(1)], 1, size);
    if (++sliceReads === 1 || persistent)
      return searchResponse([publication(1), publication(2)], 2, size);
    return searchResponse([publication(1)], 1, size);
  });
  const result = await runToolContract(trackChangesTool, { ...yearEnd, medium: '  ' });
  expect(calls.every((url) => !url.searchParams.has('ppm'))).toBe(true);
  expect(calls).toHaveLength(6);
  if (persistent) {
    expectFailure(result, JsonRpcErrorCode.Conflict, 'window_changed', 'Restart at offset zero');
  } else {
    expect(result.structuredContent).toMatchObject({
      total: 1,
      items: [{ eli_path: '/eli/lta/1999/1' }],
    });
    expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  }
});

it('narrows an old publication window when the equivalent ascending index exceeds 10,000', async () => {
  const rows = [
    ...Array.from({ length: 10_000 }, (_, index) => publication(index + 1, '01/01/1999')),
    publication(10001, '30/12/1999'),
    publication(10002),
    publication(10003, '01/01/2000'),
  ];
  const calls = stubHttp(({ searchParams }) => {
    expect(searchParams.get('r')).toBe('1');
    const threshold = searchParams.get('dl')?.slice(0, 10) ?? '';
    const size = Number(searchParams.get('ps'));
    const offset = Number(searchParams.get('page')) * size;
    const start =
      threshold === '2000-01-01'
        ? 10_002
        : threshold === '1999-12-31'
          ? 10_001
          : threshold > '1999-01-01'
            ? 10_000
            : 0;
    const matching = rows.slice(start);
    return searchResponse(matching.slice(offset, offset + size), matching.length, size);
  });
  const result = await runToolContract(trackChangesTool, {
    from: '1999-01-01',
    to: '1999-12-31',
    ministry: 1,
    limit: 2,
  });
  expect(result.structuredContent).toMatchObject({
    total: 10_002,
    next_offset: 2,
    items: [
      { eli_path: '/eli/lta/1999/10002', date: '1999-12-31' },
      { eli_path: '/eli/lta/1999/10001', date: '1999-12-30' },
    ],
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  const slices = calls.filter((url) => url.searchParams.get('ps') === '100');
  expect(slices.map((url) => [url.searchParams.get('dl'), url.searchParams.get('page')])).toEqual([
    ['1999-12-30T00:00:00', '0'],
  ]);
});

it('uses canonical filters for both publication counts and the page', async () => {
  const calls = stubHttp(({ searchParams }) => {
    const rows = searchParams.get('dl') === '1999-12-31T00:00:00' ? [publication(1)] : [];
    return searchResponse(rows, rows.length, Number(searchParams.get('ps')));
  });
  const result = await runToolContract(trackChangesTool, {
    ...yearEnd,
    ministry: 'Justítsministeriet',
    document_types: ['Egen drift‑projekter', 'Opfølgning  til egen drift—projekter', 'Lov'],
    classification: 'ombudsman',
  });
  expect(result.structuredContent).toMatchObject({
    total: 1,
    applied_filters: { ministry: 'Justitsministeriet', document_type_ids: [340, 350] },
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls).toHaveLength(3);
  for (const { searchParams } of calls) {
    expect(searchParams.get('r')).toBe('1');
    expect(searchParams.getAll('dt')).toEqual(['340', '350']);
  }
});

it('expands BEK once and echoes the effective publication type IDs', async () => {
  const calls = stubHttp(() => searchResponse([], 0, 1));
  const result = await runToolContract(trackChangesTool, {
    ...yearEnd,
    document_types: ['BEK', 'bekh', 'bek', 'FOUC'],
  });
  expect(calls).toHaveLength(2);
  for (const url of calls) {
    expect(url.searchParams.getAll('dt').sort()).toEqual(['310', '60', '80', '90']);
  }
  expect(result.structuredContent).toMatchObject({
    applied_filters: { document_type_ids: expect.arrayContaining([60, 80, 90, 310]) },
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
});

it('expands a publication classification to repeated type IDs', async () => {
  const calls = stubHttp(({ searchParams }) => {
    expect(searchParams.getAll('dt')).toEqual(['230', '240', '250', '260', '980']);
    return searchResponse([], 0, 1);
  });
  const result = await runToolContract(trackChangesTool, {
    ...yearEnd,
    classification: 'decisions',
  });
  expect(result.structuredContent).toMatchObject({
    total: 0,
    applied_filters: { classification: 'decisions' },
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls).toHaveLength(2);
});

it('returns an exact empty publication window for a disjoint type and classification', async () => {
  const calls = stubHttp(() => Response.error());
  const result = await runToolContract(trackChangesTool, {
    ...yearEnd,
    document_types: ['lovh'],
    classification: 'decisions',
    ministry: '1',
    offset: 2,
    limit: 101,
  });
  expect(result.structuredContent).toMatchObject({
    items: [],
    total: 0,
    limit: 100,
    offset: 2,
    next_offset: null,
    coverage: { completeness: 'exact' },
    applied_filters: {
      ministry: 'Justitsministeriet',
      classification: 'decisions',
      document_types: ['lovh'],
      document_type_ids: [],
    },
    notices: [
      expect.stringContaining('clamped'),
      expect.stringContaining('remove publication filters'),
    ],
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls).toEqual([]);
});

it('returns a covered publication window with no rows and avoids a slice read', async () => {
  const calls = stubHttp(() => searchResponse([publication(202, '01/01/2000')], 1, 1));
  const result = await runToolContract(trackChangesTool, yearEnd);
  expect(result.structuredContent).toMatchObject({
    items: [],
    total: 0,
    next_offset: null,
    coverage: { completeness: 'exact', date_basis: 'publication_date' },
    notices: [expect.stringContaining('Widen the date window')],
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls.map((url) => url.searchParams.get('ps'))).toEqual(['1', '1']);
});

it('retains the sparse Atom record and reports coverage from entry dates', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-05-01T12:00:00Z'));
  const calls = stubHttp(({ pathname }) => {
    expect(pathname).toBe('/eli/eli-update-feed.atom');
    const entries = [
      atomEntry('/eli/lta/2024/11', '2024-02-01', contentChanged, 'Ældre'),
      atomEntry('/eli/lta/2024/12', '2024-02-03', 'RemovedDocument', 'Fjernet'),
      atomEntry('/eli/lta/2024/13', '2024-02-04', 'NewDocument', 'Ny'),
    ];
    return new Response(`<feed><updated>2024-12-12T00:00:00Z</updated>${entries.join('')}</feed>`, {
      headers: { 'Content-Type': 'application/atom+xml' },
    });
  });
  const input = { from: '2024-01-31', to: '2024-02-04', kind: 'changed' as const, limit: 1 };
  const first = await runToolContract(trackChangesTool, input);
  const second = await runToolContract(trackChangesTool, { ...input, offset: 1 });
  const empty = await runToolContract(trackChangesTool, { ...input, medium: 'ltb' });
  expect(first.structuredContent).toMatchObject({
    total: 2,
    next_offset: 1,
    coverage: {
      source: 'eli_atom',
      completeness: 'partial',
      date_basis: 'latest_change_date',
      available_from: '2024-02-01',
      available_to: '2024-02-04',
    },
  });
  expect(trackChangesTool.output.parse(first.structuredContent).items).toEqual([
    {
      eli_path: '/eli/lta/2024/12',
      eli_uri: `${origin}/eli/lta/2024/12`,
      medium: 'lta',
      title: 'Fjernet',
      reason: 'RemovedDocument',
      date: '2024-02-03',
    },
  ]);
  expect(second.structuredContent).toMatchObject({
    total: 2,
    next_offset: null,
    items: [{ title: 'Ældre' }],
  });
  expect(empty.structuredContent).toMatchObject({
    total: 0,
    items: [],
    notices: expect.arrayContaining([expect.stringContaining('covered dates')]),
  });
  for (const result of [first, second, empty])
    expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls).toHaveLength(1);
});

it('uses eligible daily data, deduplicates before filtering and accounts for unknown media', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2029-02-04T12:00:00Z'));
  const calls = stubHttp((url) => {
    if (url.pathname.endsWith('.atom')) return new Response(null, { status: 404 });
    expect(url.origin).toBe('https://api.retsinformation.dk');
    expect(url.pathname).toBe('/v1/Documents');
    const changeDate = url.searchParams.get('date');
    const older = changeDate === '2029-02-02';
    return Response.json([
      {
        changeDate,
        href: '/eli/lta/2029/11',
        accessionsnummer: 'A20290001129',
        reasonForChange: older ? contentChanged : 'NewDocument',
      },
      ...(older
        ? [
            {
              changeDate,
              href: '/eli/lta/2029/12',
              accessionsnummer: 'A20290001229',
              reasonForChange: contentChanged,
            },
            { changeDate, accessionsnummer: 'A20290001329', reasonForChange: contentChanged },
          ]
        : []),
    ]);
  });
  const pending = runToolContract(trackChangesTool, {
    from: '2029-02-02',
    to: '2029-02-03',
    kind: 'changed',
    medium: 'lta',
  });
  await vi.advanceTimersByTimeAsync(9999);
  expect(calls.map((url) => url.searchParams.get('date'))).toEqual([null, '2029-02-03']);
  await vi.advanceTimersByTimeAsync(1);
  const result = await pending;
  expect(result.structuredContent).toMatchObject({
    total: 1,
    next_offset: null,
    items: [{ eli_path: '/eli/lta/2029/12', date: '2029-02-02', reason: contentChanged }],
    coverage: {
      source: 'daily_harvest',
      completeness: 'partial',
      date_basis: 'harvest_window_end',
      covered_dates: ['2029-02-03', '2029-02-02'],
      notes: expect.arrayContaining([
        expect.stringContaining('1 documents had no verified publication medium'),
      ]),
    },
  });
  expect(rendered(result)).toEqual([JSON.stringify(result.structuredContent, null, 2)]);
  expect(calls.map((url) => url.searchParams.get('date'))).toEqual([
    null,
    '2029-02-03',
    '2029-02-02',
  ]);
});

it.each([
  { ...yearEnd, kind: 'changed' as const, document_types: ['lovh'] },
  { ...yearEnd, from: '2000-01-01' },
])('returns recovery for conflicting filters or dates', async (input) => {
  const calls = stubHttp(() => Response.error());
  expectFailure(
    await runToolContract(trackChangesTool, input),
    JsonRpcErrorCode.ValidationError,
    'invalid_filter',
    'Check the date range',
  );
  expect(calls).toEqual([]);
});

it.each([
  [{ kind: 'changed', ministry: 1 }, 'selected kind'],
  [{ kind: 'changed', classification: 'rules' }, 'selected kind'],
  [{ ministry: 'unknown' }, 'topic ministries'],
] as const)(
  'rejects unsupported publication filters before fetching: %j',
  async (filters, hint) => {
    const calls = stubHttp(() => Response.error());
    expectFailure(
      await runToolContract(trackChangesTool, { ...yearEnd, ...filters }),
      JsonRpcErrorCode.ValidationError,
      'invalid_filter',
      hint,
    );
    expect(calls).toEqual([]);
  },
);

it('retains the rate limit error when the requested fallback is too old', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2029-02-05T12:00:00Z'));
  const calls = stubHttp(() => new Response(null, { status: 429 }));
  const pending = runToolContract(trackChangesTool, { ...yearEnd, kind: 'changed' });
  await vi.advanceTimersByTimeAsync(4000);
  expectFailure(
    await pending,
    JsonRpcErrorCode.RateLimited,
    'source_rate_limited',
    'Wait for the retry interval',
  );
  expect(calls.map((url) => url.pathname)).toEqual([
    '/eli/eli-update-feed.atom',
    '/eli/eli-update-feed.atom',
  ]);
});

it('reports source failure before daily rollover when Atom XML is unrecognized', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2029-02-06T00:00:00Z'));
  const calls = stubHttp(
    () =>
      new Response('<feed><entry><id>broken</id></entry></feed>', {
        headers: { 'Content-Type': 'application/atom+xml' },
      }),
  );
  const result = await runToolContract(trackChangesTool, {
    from: '2029-02-05',
    to: '2029-02-05',
    kind: 'changed',
  });
  expectFailure(result, JsonRpcErrorCode.ServiceUnavailable, 'source_unavailable', 'Retry later');
  expect(calls.map((url) => url.pathname)).toEqual(['/eli/eli-update-feed.atom']);
});
