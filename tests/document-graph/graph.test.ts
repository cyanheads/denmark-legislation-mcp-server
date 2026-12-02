/** @fileoverview Version and relationship contracts with sparse, exact and fallback source graphs. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it, vi } from 'vitest';
import { getDocumentTool } from '../../src/mcp-server/tools/definitions/get-document.tool.js';
import { getProvisionsTool } from '../../src/mcp-server/tools/definitions/get-provisions.tool.js';
import { getRelations } from '../../src/mcp-server/tools/definitions/get-relations.tool.js';
import { listVersions } from '../../src/mcp-server/tools/definitions/list-versions.tool.js';
import { invalidateSource } from '../../src/services/retsinformation-http/source.js';
import { expectFailure, rendered } from '../discovery/http-fixture.js';
import { eli, output, publisher, websiteDocument } from './publisher-fixture.js';

const accession = 'A20240028929';
const anchor = '/eli/lta/2024/289';
const predecessor = '/eli/lta/2019/111';
const mainLaw = '/eli/lta/2018/502';
const pending = '/eli/lta/2025/91';
const referencesUrl = '/api/document/241483/references';
const timelineUrl = '/api/document/241483/timeline';

beforeEach(invalidateSource);

function reference(eliPath: string, paragraph?: number, isHistorical = true) {
  return {
    id: 241484,
    eliPath,
    shortName: 'LOV nr 91',
    documentTypeId: 20,
    isHistorical,
    paragraph,
  };
}

type Group = { header: string; references: ReturnType<typeof reference>[] };
function references(
  referenceGroups: Group[] = [],
  documentLinkGroups: (Group & { type: number })[] = [],
) {
  return Response.json({
    documentId: 241483,
    referenceGroups,
    documentLinkGroups,
    euReferenceGroups: [],
  });
}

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

it('pages the source timeline newest first while retaining sparse historical notes and flags', async () => {
  const oldest = '/eli/lta/1986/567';
  const rows = Array.from({ length: 99 }, (_, i) => timelineRow(`/eli/lta/2000/${i + 1}`, 20));
  publisher({
    [`${mainLaw}.json`]: eli(mainLaw, 'LOVH', { consolidated_by: [anchor] }),
    [`${anchor}.json`]: eli(anchor, 'LBKH', { changed_by: [pending] }, accession),
    [`/api/document${anchor}`]: websiteDocument(accession),
    [`${referencesUrl}/0`]: references([
      { header: 'Senere ændringer til forskriften', references: [reference(pending)] },
    ]),
    [timelineUrl]: Response.json([
      timelineRow(oldest, 10, {
        isMainLaw: true,
        errorsBeforeItem: ['Tidligere love er ikke indlagt.'],
      }),
      ...rows,
      timelineRow(anchor, 30, { isCurrentDocument: true, isHistoric: false }),
      timelineRow(pending, 20, { isOutOfOrder: true }),
    ]),
  });
  const first = listVersions.output.parse(
    output(await runToolContract(listVersions, { document: mainLaw, limit: 105 })),
  );
  expect(first).toMatchObject({
    document: { eli_path: anchor, current_text: true },
    limit: 100,
    total: 102,
    next_offset: 100,
    coverage: {
      source: 'website_timeline',
      completeness: 'partial',
      notes: ['Tidligere love er ikke indlagt.'],
    },
    notices: [expect.stringContaining('capped at 100')],
  });
  expect(first.versions).toHaveLength(100);
  expect(first.versions?.slice(0, 3)).toMatchObject([
    { eli_path: pending, is_pending_amendment: true, out_of_order: true, current_text: false },
    { eli_path: anchor, is_current_consolidation: true, is_pending_amendment: false },
    { eli_path: '/eli/lta/2000/99' },
  ]);
  expect(
    output(await runToolContract(listVersions, { document: mainLaw, offset: 100 })),
  ).toMatchObject({
    total: 102,
    next_offset: null,
    versions: [
      { eli_path: '/eli/lta/2000/1' },
      { eli_path: oldest, is_main_law: true, coverage_before: ['Tidligere love er ikke indlagt.'] },
    ],
  });
  expect(
    output(await runToolContract(listVersions, { document: mainLaw, offset: 200 })),
  ).toMatchObject({
    total: 102,
    next_offset: null,
    versions: [],
  });
});

it('resumes a bounded nested fallback walk and keeps canonical page order and direct links', async () => {
  const doc = '/eli/lta/2024/599';
  const previous = Array.from({ length: 13 }, (_, i) => `/eli/lta/2020/${i + 1}`);
  const oldLaw = '/eli/lta/1988/28';
  const routes = Object.fromEntries(
    previous.map((path, index) => [
      `${path}.json`,
      eli(
        path,
        index === 12 ? 'LBKH' : 'LOVC',
        index === 12 ? { consolidates: [oldLaw, predecessor] } : {},
      ),
    ]),
  );
  const calls = publisher({
    ...routes,
    [`${doc}.json`]: eli(
      doc,
      'LBKH',
      { consolidates: [...previous, predecessor], changed_by: [pending] },
      accession,
    ),
    [`/api/document${doc}`]: websiteDocument(accession),
    [timelineUrl]: Response.json([]),
    [`${referencesUrl}/0`]: references(),
    [`${pending}.json`]: eli(pending, 'LOVC'),
    [`${predecessor}.json`]: eli(predecessor, 'LBKH', { consolidates: [doc, oldLaw] }),
    [`${oldLaw}.json`]: eli(oldLaw, 'LOVH'),
  });
  expectFailure(
    await runToolContract(listVersions, { document: doc, limit: 3 }),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'resume predecessor discovery',
  );
  expect(calls.some(({ pathname }) => pathname === `${previous[12]}.json`)).toBe(false);
  const first = output(await runToolContract(listVersions, { document: doc, limit: 3 }));
  expect(first).toMatchObject({
    total: 17,
    next_offset: 3,
    coverage: { source: 'eli_json_ld', completeness: 'partial' },
    versions: [
      {
        eli_path: pending,
        is_pending_amendment: true,
        linked_from: [{ eli_path: doc, relation: 'changed_by' }],
      },
      { eli_path: doc },
      { eli_path: '/eli/lta/2020/13' },
    ],
  });
  expect(output(await runToolContract(listVersions, { document: doc, offset: 15 }))).toMatchObject({
    total: 17,
    next_offset: null,
    versions: [
      { eli_path: predecessor, linked_from: [{ eli_path: doc }, { eli_path: '/eli/lta/2020/13' }] },
      {
        eli_path: oldLaw,
        linked_from: [{ eli_path: '/eli/lta/2020/13' }, { eli_path: predecessor }],
      },
    ],
  });
  expect(calls.filter(({ pathname }) => pathname === `${previous[0]}.json`)).toHaveLength(1);
});

it('merges typed relationship groups and supplemental ELI links before counting or paging', async () => {
  const doc = '/eli/lta/2024/611';
  const subordinate = '/eli/lta/2024/555';
  const historicalSubordinate = '/eli/lta/2005/4';
  const basis = '/eli/lta/2024/556';
  const begins = '/eli/lta/2025/200';
  publisher({
    [`${doc}.json`]: eli(
      doc,
      'LBKH',
      { changed_by: [pending], basis_for: [subordinate, basis], commences: [begins] },
      accession,
    ),
    [`/api/document${doc}`]: websiteDocument(accession),
    [`${referencesUrl}/1`]: references(
      [
        {
          header: 'Senere ændringer til forskriften',
          references: [reference(pending, 5), reference(pending, 5), reference(pending, 1)],
        },
      ],
      [
        {
          type: 3,
          header: 'Bekendtgørelser',
          references: [reference(subordinate, undefined, false), reference(historicalSubordinate)],
        },
      ],
    ),
    [`${basis}.json`]: eli(basis, 'BEKH'),
    [`${begins}.json`]: eli(begins, 'BEKH'),
  });
  expect(
    output(await runToolContract(getRelations, { document: doc, relation: '', limit: 2 })),
  ).toMatchObject({
    applied_filters: { status: 'current' },
    total: 4,
    limit: 2,
    next_offset: 2,
    relations: [
      { relation: 'changed_by', eli_path: pending, paragraph: 5, current_text: false },
      { relation: 'changed_by', eli_path: pending, paragraph: 1, current_text: false },
    ],
  });
  expect(
    output(await runToolContract(getRelations, { document: doc, status: 'all', offset: 2 })),
  ).toMatchObject({
    total: 6,
    offset: 2,
    next_offset: null,
    coverage: { source: 'website_references_and_eli', completeness: 'exact' },
    relations: [
      { relation: 'subordinate', eli_path: subordinate, source: { group_type: 3 } },
      { relation: 'subordinate', eli_path: historicalSubordinate, current_text: false },
      { relation: 'basis_for', eli_path: basis, source: { predicate: 'basis_for' } },
      { relation: 'commences', eli_path: begins, source: { predicate: 'commences' } },
    ],
  });
});

it('keeps unknown fallback membership discoverable and sorts ELI rows before page enrichment', async () => {
  const doc = '/eli/lta/2024/710';
  const first = '/eli/lta/2024/10';
  const second = '/eli/lta/2024/2';
  const calls = publisher({
    [`${doc}.json`]: eli(doc, 'LOVH', { basis_for: [second, first] }, accession),
    [`/api/document${doc}`]: websiteDocument(accession),
    [`${referencesUrl}/1`]: Response.json({ documentId: 9999 }),
    [`${first}.json`]: eli(first, 'BEKH'),
    [`${second}.json`]: eli(second, 'BEKH'),
  });
  expect(
    output(await runToolContract(getRelations, { document: doc, relation: 'subordinate' })),
  ).toMatchObject({
    total: 0,
    relations: [],
    coverage: {
      completeness: 'partial',
      notes: expect.arrayContaining([expect.stringContaining('relation basis_for')]),
    },
  });
  expect(
    output(
      await runToolContract(getRelations, {
        document: doc,
        relation: 'basis_for',
        status: 'all',
        limit: 1,
      }),
    ),
  ).toMatchObject({
    total: 2,
    next_offset: 1,
    relations: [{ eli_path: first, type: { code: 'BEKH' } }],
    coverage: { completeness: 'partial', source: 'eli_json_ld' },
  });
  expect(calls.some(({ pathname }) => pathname === `${second}.json`)).toBe(false);
  expect(
    output(
      await runToolContract(getRelations, {
        document: doc,
        relation: 'basis_for',
        status: 'all',
        offset: 1,
      }),
    ),
  ).toMatchObject({
    total: 2,
    next_offset: null,
    relations: [{ eli_path: second }],
  });
});

it('clamps an exact relation page without changing source order or its total', async () => {
  const document = '/eli/lta/2024/799';
  const links = Array.from({ length: 101 }, (_, i) => reference(`/eli/lta/2025/${101 - i}`));
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`/api/document${document}`]: websiteDocument(accession),
    [`${referencesUrl}/1`]: references([
      { header: 'Senere ændringer til forskriften', references: links },
    ]),
  });
  const page = getRelations.output.parse(
    output(
      await runToolContract(getRelations, {
        document,
        relation: 'changed_by',
        limit: 105,
      }),
    ),
  );
  expect(page).toMatchObject({
    total: 101,
    limit: 100,
    offset: 0,
    next_offset: 100,
    coverage: { completeness: 'exact' },
  });
  expect(page.relations?.map(({ eli_path }) => eli_path)).toEqual(
    links.slice(0, 100).map(({ eliPath }) => eliPath),
  );
  expect(
    output(await runToolContract(getRelations, { document, relation: 'changed_by', offset: 100 })),
  ).toMatchObject({
    total: 101,
    next_offset: null,
    relations: [{ eli_path: '/eli/lta/2025/1' }],
  });
  expect(
    output(await runToolContract(getRelations, { document, relation: 'changed_by', offset: 101 })),
  ).toMatchObject({
    total: 101,
    next_offset: null,
    relations: [],
  });
});

it('returns actionable version misses for an amendment and an authoritative 404', async () => {
  const amendment = '/eli/lta/2025/100';
  const missing = '/eli/lta/2025/101';
  publisher({
    [`${amendment}.json`]: eli(amendment, 'LOVC', { changes: [mainLaw] }),
    [`${missing}.json`]: new Response(null, { status: 404 }),
  });
  expect(output(await runToolContract(listVersions, { document: amendment }))).toMatchObject({
    found: false,
    reason: 'unsupported_document_type',
    candidates: [{ eli_path: mainLaw }],
    guidance: expect.stringContaining('one of the linked documents'),
  });
  expect(output(await runToolContract(listVersions, { document: missing }))).toMatchObject({
    found: false,
    reason: 'not_found',
    guidance: expect.stringContaining('dklaw_lookup_citation'),
  });
});

it('renders declared errors for all four tools, with one bounded retry on HTTP 429', async () => {
  vi.useFakeTimers();
  const bad = '/eli/lta/2025/811';
  const limited = '/eli/lta/2025/812';
  const calls = publisher({
    [`${bad}.json`]: Response.json({ unexpected: true }),
    [`${limited}.json`]: new Response(null, { status: 429, headers: { 'retry-after': '0' } }),
  });
  for (const call of [
    (document: string) => runToolContract(getDocumentTool, { document }),
    (document: string) => runToolContract(getProvisionsTool, { document }),
    (document: string) => runToolContract(listVersions, { document }),
    (document: string) => runToolContract(getRelations, { document }),
  ]) {
    const invalid = await call('/eli/lta/2025/not-a-number');
    expect(invalid.isError).toBe(true);
    expect(invalid.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'invalid_identifier',
          recovery: { hint: expect.stringContaining('topic identifiers') },
        },
      },
    });
    expect(rendered(invalid).join('\n')).toContain('topic identifiers');
    expectFailure(
      await call(bad),
      JsonRpcErrorCode.ServiceUnavailable,
      'source_unavailable',
      'Retry',
    );
    const throttled = call(limited);
    await vi.runAllTimersAsync();
    expectFailure(
      await throttled,
      JsonRpcErrorCode.RateLimited,
      'source_rate_limited',
      'retry interval',
    );
  }
  expect(calls.filter(({ pathname }) => pathname === `${limited}.json`)).toHaveLength(8);
});
