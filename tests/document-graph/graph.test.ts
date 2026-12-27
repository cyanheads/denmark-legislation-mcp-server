/** @fileoverview Version and relationship contracts with sparse, exact and fallback source graphs. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocumentTool } from '../../src/mcp-server/tools/definitions/get-document.tool.js';
import { getProvisionsTool } from '../../src/mcp-server/tools/definitions/get-provisions.tool.js';
import { getRelationsTool } from '../../src/mcp-server/tools/definitions/get-relations.tool.js';
import { listVersionsTool } from '../../src/mcp-server/tools/definitions/list-versions.tool.js';
import { parseProvisionAddress } from '../../src/services/document-text/provision-address.js';
import { legalBasisProvisions } from '../../src/services/graph/website-references.js';
import { invalidateSource } from '../../src/services/retsinformation-http/source.js';
import { expectFailure, rendered, stubHttp } from '../discovery/http-fixture.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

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
    ...(paragraph !== undefined && { paragraph }),
  };
}

type Group = {
  header: string;
  references: (Omit<ReturnType<typeof reference>, 'documentTypeId' | 'paragraph'> & {
    documentTypeId?: number;
    paragraph?: number | null;
    title?: string;
  })[];
};
function references(
  referenceGroups: Group[] = [],
  documentLinkGroups: (
    | (Group & { type: number })
    | { type: number; header: string; data: string }
  )[] = [],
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
  const oldest = mainLaw;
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
  const first = listVersionsTool.output.parse(
    output(await runToolContract(listVersionsTool, { document: mainLaw, limit: 105 })),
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
    output(await runToolContract(listVersionsTool, { document: mainLaw, offset: 100 })),
  ).toMatchObject({
    total: 102,
    next_offset: null,
    versions: [
      { eli_path: '/eli/lta/2000/1' },
      { eli_path: oldest, is_main_law: true, coverage_before: ['Tidligere love er ikke indlagt.'] },
    ],
  });
  expect(
    output(await runToolContract(listVersionsTool, { document: mainLaw, offset: 200 })),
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
    await runToolContract(listVersionsTool, { document: doc, limit: 3 }),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'resume predecessor discovery',
  );
  expect(calls.some(({ pathname }) => pathname === `${previous[12]}.json`)).toBe(false);
  const first = output(await runToolContract(listVersionsTool, { document: doc, limit: 3 }));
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
  expect(
    output(await runToolContract(listVersionsTool, { document: doc, offset: 15 })),
  ).toMatchObject({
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

it.each([true, false])(
  'corroborates a timeline only when the core amendment group is present (%s)',
  async (present) => {
    publisher({
      [`${anchor}.json`]: eli(anchor, 'LBKH', {}, accession),
      [`/api/document${anchor}`]: websiteDocument(accession),
      [`${referencesUrl}/0`]: references(
        present ? [{ header: 'Senere ændringer til forskriften', references: [] }] : [],
        [
          {
            type: 20,
            header: 'Forskrifter, som relaterer sig til EU dokument 32016R0679',
            data: '32016R0679',
          },
        ],
      ),
      [timelineUrl]: Response.json([
        timelineRow(mainLaw, 10, { isMainLaw: true }),
        timelineRow(anchor, 30, { isCurrentDocument: true, isHistoric: false }),
      ]),
    });
    const result = await runToolContract(listVersionsTool, { document: anchor, limit: 1 });
    expect(output(result)).toMatchObject({
      coverage: { source: 'website_timeline', completeness: present ? 'exact' : 'partial' },
      total: 2,
      next_offset: 1,
      versions: [{ eli_path: anchor, is_pending_amendment: false }],
    });
    expect(JSON.parse(rendered(result).join('\n'))).toEqual(output(result));
  },
);

it('reads direct order amendments from core rows alongside link descriptors', async () => {
  const order = '/eli/lta/2011/887';
  publisher({
    [`${order}.json`]: eli(order, 'BEKH', { changed_by: [pending] }, accession),
    [`/api/document${order}`]: websiteDocument(accession),
    [`${referencesUrl}/0`]: references(
      [{ header: 'Senere ændringer til forskriften', references: [reference(pending)] }],
      [
        {
          type: 13,
          header: 'Alle cirkulærer, vejledninger m.v. til denne bekendtgørelse',
          data: '241483',
        },
      ],
    ),
  });
  const result = await runToolContract(listVersionsTool, { document: order, limit: 1 });
  expect(output(result)).toMatchObject({
    coverage: { source: 'website_references_and_eli', completeness: 'exact' },
    total: 2,
    next_offset: 1,
    versions: [{ eli_path: pending, is_pending_amendment: true }],
  });
  expect(JSON.parse(rendered(result).join('\n'))).toEqual(output(result));
  expect(
    output(await runToolContract(listVersionsTool, { document: order, offset: 2 })),
  ).toMatchObject({
    total: 2,
    next_offset: null,
    versions: [],
  });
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
    output(await runToolContract(getRelationsTool, { document: doc, relation: '', limit: 2 })),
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
    output(await runToolContract(getRelationsTool, { document: doc, status: 'all', offset: 2 })),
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

it('merges website legal bases and pages distinct EU memberships without self peers', async () => {
  const doc = '/eli/lta/2026/1092';
  const basis = '/eli/lta/2024/1036';
  const eliOnly = '/eli/lta/2024/1037';
  const peer = '/eli/lta/2025/1138';
  const guidance = '/eli/retsinfo/2025/9566';
  const exemption = '/eli/lta/2026/169';
  const directive = (celex: string) => `Forskrifter, som implementerer EU direktiv ${celex}`;
  publisher({
    [`${doc}.json`]: eli(
      doc,
      'BEKH',
      {
        based_on: [basis, eliOnly],
        shares_eu_implementation: [pending],
        publication_exemption_reference: [pending],
      },
      accession,
    ),
    [`/api/document${doc}`]: websiteDocument(accession),
    [`${referencesUrl}/1`]: references(
      [
        {
          header: 'Lovgivning forskriften vedrører',
          references: [{ ...reference(basis), title: 'Website basis title' }],
        },
        {
          header: 'Undtaget for offentliggørelse i LT',
          references: [reference(exemption)],
        },
      ],
      [
        {
          type: 1,
          header: directive('32023L1791'),
          references: [reference(`${doc}/dan`), reference(peer), reference(peer)],
        },
        {
          type: 1,
          header: directive('32024L1234'),
          references: [reference(peer)],
        },
        {
          type: 13,
          header: 'Alle cirkulærer, vejledninger m.v. til denne bekendtgørelse',
          references: [reference(guidance, undefined, false), reference(predecessor)],
        },
      ],
    ),
    [`${basis}.json`]: eli(basis, 'LOVH'),
    [`${eliOnly}.json`]: eli(eliOnly, 'LOVH'),
  });
  const first = await runToolContract(getRelationsTool, { document: doc, limit: 4 });
  expect(output(first)).toMatchObject({
    total: 6,
    next_offset: 4,
    coverage: { completeness: 'exact', source: 'website_references_and_eli' },
    relations: [
      { eli_path: guidance, relation: 'subordinate', source: { group_type: 13 } },
      {
        eli_path: basis,
        title: 'Website basis title',
        relation: 'based_on',
        source: { kind: 'website_references', group_header: 'Lovgivning forskriften vedrører' },
      },
      { eli_path: eliOnly, relation: 'based_on', source: { predicate: 'based_on' } },
      {
        eli_path: peer,
        relation: 'shares_eu_implementation',
        celex: '32023L1791',
        source: {
          kind: 'website_references',
          group_type: 1,
          group_header: directive('32023L1791'),
        },
      },
    ],
  });
  const second = await runToolContract(getRelationsTool, { document: doc, offset: 4 });
  expect(output(second)).toMatchObject({
    total: 6,
    next_offset: null,
    relations: [
      { eli_path: peer, relation: 'shares_eu_implementation', celex: '32024L1234' },
      {
        eli_path: exemption,
        relation: 'publication_exemption_reference',
        source: { group_header: 'Undtaget for offentliggørelse i LT' },
      },
    ],
  });
  expect(
    output(
      await runToolContract(getRelationsTool, {
        document: doc,
        relation: 'subordinate',
        status: 'all',
      }),
    ),
  ).toMatchObject({ total: 2, relations: [{ eli_path: guidance }, { eli_path: predecessor }] });
});

it('keeps partial coverage for malformed EU headings, unknown groups and missing status', async () => {
  const doc = '/eli/lta/2026/1093';
  publisher({
    [`${doc}.json`]: eli(doc, 'BEKH', { subordinate: [predecessor] }, accession),
    [`/api/document${doc}`]: websiteDocument(accession),
    [`${referencesUrl}/1`]: references(
      [
        { header: 'Ukendt gruppe', references: [reference(mainLaw)] },
        { header: 'Tom gruppe', references: [] },
      ],
      [
        {
          type: 1,
          header: 'Forskrifter, som implementerer EU direktiv ukendt',
          references: [reference(mainLaw)],
        },
      ],
    ),
  });
  const result = await runToolContract(getRelationsTool, { document: doc });
  expect(output(result)).toMatchObject({
    total: 0,
    relations: [],
    coverage: {
      completeness: 'partial',
      notes: [
        'Unrecognized Retsinformation reference group: Ukendt gruppe',
        'Unrecognized Retsinformation reference group: Forskrifter, som implementerer EU direktiv ukendt',
        'Some links lack a current-text indicator. Use status all to include them.',
      ],
    },
  });
  expectFailure(
    await runToolContract(getRelationsTool, { document: doc, relation: 'ukendt' }),
    JsonRpcErrorCode.InvalidParams,
    'invalid_arguments',
    'relation',
  );
});

it('keeps a follow-up group partial when the verified anchor cannot establish direction', async () => {
  publisher({
    [`${anchor}.json`]: eli(anchor, 'LBKH', {}, accession),
    [`/api/document${anchor}`]: websiteDocument(accession),
    [`${referencesUrl}/1`]: references([
      { header: 'Opfølgning / Opfølgning til', references: [reference('/eli/fob/2019/0501')] },
      { header: 'Senere ændringer til afgørelsen', references: [] },
    ]),
  });
  expect(output(await runToolContract(getRelationsTool, { document: anchor }))).toMatchObject({
    total: 0,
    relations: [],
    coverage: {
      completeness: 'partial',
      notes: ['Unrecognized Retsinformation reference group: Opfølgning / Opfølgning til'],
    },
  });
});

it('retains website decision bases, later amendments and distinct provision addresses', async () => {
  const decision = '/eli/retsinfo/2014/9571';
  const basis = '/eli/lta/2014/433';
  const otherBasis = '/eli/lta/2020/145';
  const addressed = {
    ...reference(basis, 24),
    shortName: 'LBK nr 433 af 22/04/2014 § 19 og § 24 ',
  };
  publisher({
    [`${decision}.json`]: eli(
      decision,
      'KEN',
      { based_on: [basis, otherBasis], commences: [basis] },
      accession,
    ),
    [`/api/document${decision}`]: websiteDocument(accession),
    [`${referencesUrl}/1`]: references([
      { header: 'Senere ændringer til afgørelsen', references: [reference(pending)] },
      {
        header: 'Lovgivning, afgørelsen vedrører',
        references: [
          addressed,
          addressed,
          { ...addressed, shortName: 'LBK nr 433 af 22/04/2014 § 20 og § 24' },
          { ...reference(otherBasis), shortName: 'LBK nr 145 af 24/02/2020 ' },
        ],
      },
    ]),
    [`${basis}.json`]: eli(basis, 'LBKH'),
    [`${otherBasis}.json`]: eli(otherBasis, 'LBKH'),
  });
  const first = getRelationsTool.output.parse(
    output(await runToolContract(getRelationsTool, { document: decision, limit: 2 })),
  );
  expect(first).toMatchObject({
    total: 5,
    next_offset: 2,
    coverage: { completeness: 'exact', source: 'website_references_and_eli', notes: [] },
    relations: [
      { relation: 'changed_by', eli_path: pending, source: { kind: 'website_references' } },
      {
        relation: 'based_on',
        eli_path: basis,
        paragraph: 24,
        provisions: ['§ 19', '§ 24'],
        short_name: 'LBK nr 433 af 22/04/2014 § 19 og § 24',
        source: { kind: 'website_references' },
      },
    ],
  });
  const rest = getRelationsTool.output.parse(
    output(await runToolContract(getRelationsTool, { document: decision, offset: 2 })),
  );
  expect(rest).toMatchObject({
    total: 5,
    next_offset: null,
    relations: [
      { relation: 'based_on', eli_path: basis, paragraph: 24, provisions: ['§ 20', '§ 24'] },
      { relation: 'based_on', eli_path: otherBasis, short_name: 'LBK nr 145 af 24/02/2020' },
      { relation: 'commences', eli_path: basis, source: { kind: 'eli_json_ld' } },
    ],
  });
  expect(rest.relations?.slice(1).map((row) => Object.hasOwn(row, 'provisions'))).toEqual([
    false,
    false,
  ]);
});

const statement = '/eli/fob/2019/5';
const followUp = '/eli/fob/2019/0501';
const appliedRule = '/eli/lta/2013/349';

it.each([
  [statement, 'FOUH', followUp, 'FOUC', 'followed_up_by'],
  [followUp, 'FOUC', statement, 'FOUH', 'follows_up'],
] as const)(
  'maps a type-less follow-up target from the verified %s anchor',
  async (doc, code, related, relatedCode, relation) => {
    const calls = publisher({
      [`${doc}.json`]: eli(doc, code, {}, accession),
      [`/api/document${doc}`]: websiteDocument(accession),
      [`${referencesUrl}/1`]: references([
        {
          header: 'Opfølgning / Opfølgning til',
          references: [{ id: 212531, eliPath: related, shortName: 'FOU ', isHistorical: true }],
        },
        ...(code === 'FOUH'
          ? [
              {
                header: 'Anvendt retsforskrift',
                references: [
                  {
                    id: 123,
                    eliPath: appliedRule,
                    shortName: 'LBK nr 349 af 22/03/2013 § 19 stk. 1',
                    paragraph: null,
                    isHistorical: true,
                  },
                ],
              },
            ]
          : []),
      ]),
      [`${related}.json`]: eli(related, relatedCode),
      [`${appliedRule}.json`]: eli(appliedRule, 'LBKH'),
    });
    const same = { document: doc, relation };
    expect(output(await runToolContract(getRelationsTool, { ...same, offset: 1 }))).toMatchObject({
      total: 1,
      next_offset: null,
      relations: [],
    });
    expect(calls.some(({ pathname }) => pathname === `${related}.json`)).toBe(false);
    expect(output(await runToolContract(getRelationsTool, { ...same, limit: 105 }))).toMatchObject({
      total: 1,
      limit: 100,
      next_offset: null,
      coverage: { completeness: 'exact', notes: [] },
      relations: [{ eli_path: related, relation, type: { code: relatedCode }, short_name: 'FOU' }],
    });
    if (code === 'FOUH') {
      expect(
        output(await runToolContract(getRelationsTool, { document: doc, relation: 'based_on' })),
      ).toMatchObject({
        total: 1,
        relations: [{ eli_path: appliedRule, provisions: ['§ 19 stk. 1'] }],
      });
    }
  },
);

describe('Ombudsman follow-up direction', () => {
  const followUpGroup = (references: Group['references']) => ({
    header: 'Opfølgning / Opfølgning til',
    references,
  });

  it.each([
    [
      '/eli/fob/2006/745',
      'ISPH',
      '/eli/fob/2006/7451',
      'ISP nr 2006.7451 ',
      'ISPC',
      'followed_up_by',
    ],
    ['/eli/fob/2006/7451', 'ISPC', '/eli/fob/2006/745', 'ISP nr 2006.745 ', 'ISPH', 'follows_up'],
    ['/eli/fob/2000/62502', 'ISPC', '/eli/fob/2000/625', 'ISP nr 2000.625 ', 'ISPH', 'follows_up'],
    [
      '/eli/fob/2008/507',
      'EDPH',
      '/eli/fob/2008/50701',
      'EDP nr 2008.50701 ',
      'EDPC',
      'followed_up_by',
    ],
    ['/eli/fob/2008/50701', 'EDPC', '/eli/fob/2008/507', 'EDP nr 2008.507 ', 'EDPH', 'follows_up'],
  ] as const)(
    'links the verified %s anchor (%s) to %s with exact coverage',
    async (doc, code, related, shortName, relatedCode, relation) => {
      publisher({
        [`${doc}.json`]: eli(doc, code, {}, accession),
        [`/api/document${doc}`]: websiteDocument(accession),
        [`${referencesUrl}/1`]: references([
          followUpGroup([{ id: 228821, eliPath: related, shortName, isHistorical: false }]),
        ]),
        [`${related}.json`]: eli(related, relatedCode),
      });
      const result = getRelationsTool.output.parse(
        output(await runToolContract(getRelationsTool, { document: doc, status: 'all' })),
      );
      expect(result).toMatchObject({
        total: 1,
        coverage: { completeness: 'exact', notes: [] },
        relations: [
          {
            relation,
            eli_path: related,
            short_name: shortName.trim(),
            type: { code: relatedCode },
            source: { kind: 'website_references', group_header: 'Opfølgning / Opfølgning til' },
          },
        ],
      });
    },
  );

  it('keeps an empty follow-up group exact on an own-initiative inquiry', async () => {
    const inquiry = '/eli/fob/2008/507';
    publisher({
      [`${inquiry}.json`]: eli(inquiry, 'EDPH', {}, accession),
      [`/api/document${inquiry}`]: websiteDocument(accession),
      [`${referencesUrl}/1`]: references([
        { header: 'Anvendt retsforskrift', references: [] },
        followUpGroup([]),
      ]),
    });
    expect(
      output(await runToolContract(getRelationsTool, { document: inquiry, status: 'all' })),
    ).toMatchObject({ total: 0, relations: [], coverage: { completeness: 'exact', notes: [] } });
  });
});

describe('legal-basis provision addresses', () => {
  const lbk145 = 'LBK nr 145 af 24/02/2020';
  const opinionRules = `${lbk145} § 7, stk. 2, nr. 1, § 14, § 23, stk. 1, nr. 1, § 28, stk. 1, 1. pkt. og § 32, stk. 1 og 2`;
  const opinionAddresses = [
    '§ 7, stk. 2, nr. 1',
    '§ 14',
    '§ 23, stk. 1, nr. 1',
    '§ 28, stk. 1',
    '§ 32, stk. 1',
    '§ 32, stk. 2',
  ];
  const crossReferences =
    'BEK nr 760 af 30/07/2019 § 7, stk. 3, jf. stk. 1, 1. pkt., jf. § 5, stk. 1, nr. 3, jf. nr. 1';
  const crossReferenced = [
    '§ 7, stk. 3',
    '§ 7, stk. 1',
    '§ 5, stk. 1, nr. 3',
    '§ 5, stk. 1, nr. 1',
  ];
  const unaddressed = 'LOV nr 473 af 12/06/1996 18';
  /** Published short names from website legal-basis groups, then forms built to reach each branch. */
  const shortNames: [shortName: string, provisions: string[]][] = [
    [`${lbk145} § 30, nr. 1, og § 32, stk. 1`, ['§ 30, nr. 1', '§ 32, stk. 1']],
    [`${lbk145} § 21, stk. 2 og 3`, ['§ 21, stk. 2', '§ 21, stk. 3']],
    [opinionRules, opinionAddresses],
    [
      `${lbk145} § 23, stk. 1, nr. 1, § 28, stk. 1, § 31, § 32, stk. 1, og § 33, nr. 5`,
      ['§ 23, stk. 1, nr. 1', '§ 28, stk. 1', '§ 31', '§ 32, stk. 1', '§ 33, nr. 5'],
    ],
    [crossReferences, crossReferenced],
    ['LBK nr 1513 af 22/10/2020 § 42 a, stk. 8 og stk. 10', ['§ 42 a, stk. 8', '§ 42 a, stk. 10']],
    [
      'LBK nr 520 af 01/05/2019 § 61, § 86, stk. 1, og § 84, stk. 1, nr. 3',
      ['§ 61', '§ 86, stk. 1', '§ 84, stk. 1, nr. 3'],
    ],
    [
      'LBK nr 433 af 22/04/2014 § 2, § 3, stk. 1, nr. 5, § 3, stk. 3, § 6 og § 22',
      ['§ 2', '§ 3, stk. 1, nr. 5', '§ 3, stk. 3', '§ 6', '§ 22'],
    ],
    ['LBK nr 433 af 22/04/2014 § 19 og § 24 ', ['§ 19', '§ 24']],
    ['LBK nr 349 af 22/03/2013 § 19 stk. 1', ['§ 19 stk. 1']],
    [`${lbk145} § 8, § 9 og § 36`, ['§ 8', '§ 9', '§ 36']],
    [`${lbk145} § 36 og § 37`, ['§ 36', '§ 37']],
    [`${lbk145} § 7 og § 33, nr. 5`, ['§ 7', '§ 33, nr. 5']],
    [`${lbk145} § 23, stk. 1 og § 28, stk. 1`, ['§ 23, stk. 1', '§ 28, stk. 1']],
    [`${lbk145} § 9, stk. 1, nr. 2`, ['§ 9, stk. 1, nr. 2']],
    [
      'LBK nr 984 af 15/10/2026 § 1, stk. 1, nr. 3, § 16, stk. 1',
      ['§ 1, stk. 1, nr. 3', '§ 16, stk. 1'],
    ],
    [
      'LBK nr 1500 af 24/11/2025 § 16 A, stk. 4, nr. 4, § 16 A, stk. 2, nr. 5',
      ['§ 16 A, stk. 4, nr. 4', '§ 16 A, stk. 2, nr. 5'],
    ],
    ['LBK nr 250 af 04/03/2024 § 41 d, stk. 1', ['§ 41 d, stk. 1']],
    ['LBK nr 1350 af 04/09/2020 § 86, stk. 1', ['§ 86, stk. 1']],
    [`${lbk145} § 20 `, ['§ 20']],
    ['LBK nr 184 af 22/03/1995 § 77', ['§ 77']],
    [unaddressed, []],
    [`${lbk145} `, []],
    [`${lbk145} § 28, stk. 1, 1. og 2. pkt.`, ['§ 28, stk. 1']],
    [`${lbk145} § 33, nr. 5 og 6`, ['§ 33, nr. 5', '§ 33, nr. 6']],
    [
      'BEK nr 1 af 02/01/2020 § 3, stk. 2, nr. 1, litra a, jf. litra c',
      ['§ 3, stk. 2, nr. 1, litra a', '§ 3, stk. 2, nr. 1, litra c'],
    ],
    ['LBK nr 349 af 22/03/2013 § 19 stk. 1, jf. § 19, stk. 1, og § 19', ['§ 19 stk. 1', '§ 19']],
    [`${lbk145} § 5, jf. lov nr. 3`, ['§ 5']],
    [`${lbk145} § 5 i lov nr. 3 og § 6`, []],
    [`${lbk145} § 5.`, ['§ 5']],
    [`${lbk145} § 32, stk. 1 og 2.`, ['§ 32, stk. 1', '§ 32, stk. 2']],
  ];

  // The website row trims each short name before reading its addresses.
  it.each(shortNames)('reads %s', (shortName, provisions) => {
    expect(legalBasisProvisions(shortName.trim())).toEqual(provisions);
  });

  it('emits only addresses dklaw_get_provisions accepts', () => {
    const addresses = shortNames.flatMap(([shortName]) => legalBasisProvisions(shortName.trim()));
    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses)
      expect(parseProvisionAddress(address), address).toMatchObject({ kind: 'provision' });
  });

  it('carries every cited address on decision and Ombudsman legal-basis rows', async () => {
    const opinion = '/eli/fob/2025/12';
    const rows = [
      { eliPath: '/eli/lta/2020/145', shortName: opinionRules, provisions: opinionAddresses },
      { eliPath: '/eli/lta/2019/760', shortName: crossReferences, provisions: crossReferenced },
      { eliPath: '/eli/lta/1996/473', shortName: unaddressed },
    ];
    publisher({
      [`${opinion}.json`]: eli(opinion, 'FOUH', {}, accession),
      [`/api/document${opinion}`]: websiteDocument(accession),
      [`${referencesUrl}/1`]: references([
        {
          header: 'Anvendt retsforskrift',
          references: rows.map(({ eliPath, shortName }, index) => ({
            ...reference(eliPath),
            id: 209913 + index,
            shortName,
          })),
        },
      ]),
    });
    const result = getRelationsTool.output.parse(
      output(
        await runToolContract(getRelationsTool, {
          document: opinion,
          relation: 'based_on',
          status: 'all',
        }),
      ),
    );
    expect(result).toMatchObject({
      total: 3,
      coverage: { completeness: 'exact', notes: [] },
      relations: rows.map(({ eliPath, shortName, provisions }) => ({
        relation: 'based_on',
        eli_path: eliPath,
        short_name: shortName,
        ...(provisions && { provisions }),
      })),
    });
    expect(result.relations?.map((row) => Object.hasOwn(row, 'provisions'))).toEqual([
      true,
      true,
      false,
    ]);
  });

  /** Least thread CPU time per call in microseconds, over three batches. */
  function leastMicros(shortName: string, calls: number): number {
    let least = Number.POSITIVE_INFINITY;
    for (let batch = 0; batch < 3; batch++) {
      const before = process.threadCpuUsage();
      for (let call = 0; call < calls; call++) legalBasisProvisions(shortName);
      const { user, system } = process.threadCpuUsage(before);
      least = Math.min(least, (user + system) / calls);
    }
    return least;
  }

  /** Each shape doubles from its base size to 64 times it, checking growth at every step. */
  it.each([
    ['a long digit run', (chars: number) => `§ ${'1'.repeat(chars)}`, 5_000],
    ['one long line ending in a break', (chars: number) => `${'§1 x'.repeat(chars / 4)}\ny`, 2_500],
    ['breaks throughout', (chars: number) => `§ 1${'  \r\n'.repeat(chars / 4)}`, 5_000],
    [
      'an unfinished sentence list',
      (chars: number) => `§ 1, ${'1. og '.repeat(chars / 6)}x`,
      1_250,
    ],
    [
      'a level keyword before a blank run',
      (chars: number) => `§ 1, stk.${' '.repeat(chars)}x`,
      5_000,
    ],
    [
      'a cross-reference chain',
      (chars: number) => `§ 1${', jf. stk. 1'.repeat(chars / 12)}`,
      2_500,
    ],
    ['a list item before a period', (chars: number) => `§ 1 og ${'2'.repeat(chars)}.x`, 5_000],
  ] as const)(
    'reads %s in linear time',
    (_shape, build, baseChars) => {
      const base = build(baseChars);
      legalBasisProvisions(base);
      for (let chars = baseChars * 2; chars <= baseChars * 64; chars *= 2) {
        const input = build(chars);
        let growth = Number.POSITIVE_INFINITY;
        let micros = Number.POSITIVE_INFINITY;
        for (let pair = 0; pair < 2; pair++) {
          const baseMicros = leastMicros(base, Math.ceil(80_000 / baseChars));
          const largeMicros = leastMicros(input, 1);
          micros = Math.min(micros, largeMicros);
          growth = Math.min(growth, largeMicros / baseMicros);
        }
        expect(growth, `${chars} characters`).toBeLessThan((4 * chars) / baseChars);
        expect(micros, `${chars} characters`).toBeLessThan(2 * chars);
      }
    },
    0,
  );
});

it('maps act decisions, EU document peers and the website commencement order', async () => {
  const doc = '/eli/lta/2025/1765';
  const starts = '/eli/lta/2026/990';
  const decision = '/eli/retsinfo/2025/9621';
  const regulation = 'Forskrifter, som relaterer sig til EU dokument 32017R0745';
  const directive = 'Forskrifter, som relaterer sig til EU dokument 31986L0278';
  publisher({
    [`${doc}.json`]: eli(doc, 'LOVC', { commenced_by: [starts] }, accession),
    [`/api/document${doc}`]: websiteDocument(accession),
    [`${referencesUrl}/1`]: references(
      [{ header: 'Sætter i kraft', references: [reference(starts)] }],
      [
        {
          type: 4,
          header: 'Afgørelser truffet i henhold til denne lov',
          references: [reference(decision)],
        },
        {
          type: 20,
          header: regulation,
          references: [
            reference(`${doc}/dan`),
            reference(pending, 1),
            reference(`${pending}/dan`, 2),
          ],
        },
        { type: 20, header: directive, references: [reference(pending)] },
      ],
    ),
  });
  const result = await runToolContract(getRelationsTool, { document: doc });
  expect(output(result)).toMatchObject({
    total: 4,
    coverage: { source: 'website_references', completeness: 'exact', notes: [] },
    relations: [
      { eli_path: decision, relation: 'decision', source: { group_type: 4 } },
      {
        eli_path: starts,
        relation: 'commenced_by',
        source: { kind: 'website_references', group_header: 'Sætter i kraft' },
      },
      {
        eli_path: pending,
        relation: 'shares_eu_reference',
        celex: '32017R0745',
        paragraph: 1,
        source: { group_type: 20, group_header: regulation },
      },
      {
        eli_path: pending,
        relation: 'shares_eu_reference',
        celex: '31986L0278',
        source: { group_type: 20, group_header: directive },
      },
    ],
  });
  expect(JSON.parse(rendered(result).join('\n'))).toEqual(output(result));
  for (const [offset, celex, next_offset] of [
    [0, '32017R0745', 1],
    [1, '31986L0278', null],
  ] as const) {
    const page = await runToolContract(getRelationsTool, {
      document: doc,
      relation: 'shares_eu_reference',
      offset,
      limit: 1,
    });
    expect(output(page)).toMatchObject({
      total: 2,
      next_offset,
      relations: [{ eli_path: pending, celex }],
    });
    expect(JSON.parse(rendered(page).join('\n'))).toEqual(output(page));
  }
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
    output(await runToolContract(getRelationsTool, { document: doc, relation: 'subordinate' })),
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
      await runToolContract(getRelationsTool, {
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
      await runToolContract(getRelationsTool, {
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

it('keeps malformed expanded references on the partial ELI fallback', async () => {
  publisher({
    [`${anchor}.json`]: eli(anchor, 'LBKH', { changed_by: [pending] }, accession),
    [`/api/document${anchor}`]: websiteDocument(accession),
    [`${pending}.json`]: eli(pending, 'LOVC'),
    [`${referencesUrl}/1`]: references(
      [{ header: 'Senere ændringer til forskriften', references: [] }],
      [{ type: 6, header: 'Afgørelser', data: '241483' }],
    ),
  });
  const result = await runToolContract(getRelationsTool, { document: anchor });
  expect(output(result)).toMatchObject({
    coverage: { source: 'eli_json_ld', completeness: 'partial' },
    relations: [{ eli_path: pending, source: { predicate: 'changed_by' } }],
  });
  expect(JSON.parse(rendered(result).join('\n'))).toEqual(output(result));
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
  const page = getRelationsTool.output.parse(
    output(
      await runToolContract(getRelationsTool, {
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
    output(
      await runToolContract(getRelationsTool, { document, relation: 'changed_by', offset: 100 }),
    ),
  ).toMatchObject({
    total: 101,
    next_offset: null,
    relations: [{ eli_path: '/eli/lta/2025/1' }],
  });
  expect(
    output(
      await runToolContract(getRelationsTool, { document, relation: 'changed_by', offset: 101 }),
    ),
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
  expect(output(await runToolContract(listVersionsTool, { document: amendment }))).toMatchObject({
    found: false,
    reason: 'unsupported_document_type',
    candidates: [{ eli_path: mainLaw }],
    guidance: expect.stringContaining('one of the linked documents'),
  });
  expect(output(await runToolContract(listVersionsTool, { document: missing }))).toMatchObject({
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
    (document: string) => runToolContract(listVersionsTool, { document }),
    (document: string) => runToolContract(getRelationsTool, { document }),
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

describe('document relation counts share the relationship membership', () => {
  const doc = '/eli/lta/2024/720';
  const body = '<DokumentIndhold><Linea><Char>Lovtekst</Char></Linea></DokumentIndhold>';
  const ungroupedNotice =
    'Website reference groups were unavailable. Relation counts use the original ELI predicates, so basis_for can include targets that dklaw_get_relations lists under subordinate, decision, or ombudsman.';
  const subordinateRule = '/eli/lta/2023/1';
  const otherRule = '/eli/lta/2023/2';
  const decision = '/eli/retsinfo/2023/3';
  const untyped = '/eli/lta/2023/4';
  const graph = eli(
    doc,
    'LBKH',
    { changed_by: [pending], basis_for: [subordinateRule, otherRule, decision, untyped] },
    accession,
  );
  const groups = references(
    [{ header: 'Senere ændringer til forskriften', references: [reference(pending)] }],
    [
      {
        type: 3,
        header: 'Bekendtgørelser',
        references: [reference(subordinateRule), reference(otherRule)],
      },
      { type: 4, header: 'Afgørelser', references: [reference(decision)] },
    ],
  );

  function counts(entries: [string, number][]) {
    return entries.map(([relation, count]) => ({
      relation,
      count,
      source: 'eli_jsonld',
      tool: 'dklaw_get_relations',
    }));
  }
  const grouped = counts([
    ['changed_by', 1],
    ['subordinate', 2],
    ['decision', 1],
    ['basis_for', 1],
  ]);
  const ungrouped = counts([
    ['changed_by', 1],
    ['basis_for', 4],
  ]);

  async function documentResult(args: Record<string, unknown> = {}) {
    return getDocumentTool.output.parse(
      output(await runToolContract(getDocumentTool, { document: doc, ...args })),
    );
  }

  async function statusAllTotals(relations: readonly string[]) {
    const totals: Record<string, number | undefined> = {};
    for (const relation of relations) {
      const page = getRelationsTool.output.parse(
        output(
          await runToolContract(getRelationsTool, {
            document: doc,
            relation,
            status: 'all',
            offset: 100,
          }),
        ),
      );
      totals[relation] = page.total;
    }
    return totals;
  }

  it('retains website-only Ombudsman rows without counting them as ELI targets', async () => {
    publisher({
      [`${doc}.json`]: eli(doc, 'LBKH', { basis_for: [untyped] }, accession),
      [`${doc}/xml`]: lexDania(accession, body),
      [`/api/document${doc}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${referencesUrl}/1`]: references(
        [],
        [
          {
            type: 5,
            header: 'Beretninger',
            references: [{ ...reference(statement), documentTypeId: 300 }],
          },
        ],
      ),
    });
    expect((await documentResult()).relation_counts).toEqual(counts([['basis_for', 1]]));
    expect(await statusAllTotals(['ombudsman', 'basis_for'])).toEqual({
      ombudsman: 1,
      basis_for: 1,
    });
  });

  it('groups unclaimed Ombudsman basis links before enrichment, status and paging', async () => {
    const later = '/eli/fob/2025/12';
    const calls = publisher({
      [`${doc}.json`]: eli(
        doc,
        'LBKH',
        { basis_for: [later, statement, untyped, followUp, later] },
        accession,
      ),
      [`${doc}/xml`]: lexDania(accession, body),
      [`/api/document${doc}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${referencesUrl}/1`]: references(
        [],
        [
          {
            type: 5,
            header: 'Beretninger',
            references: [{ ...reference(statement), documentTypeId: 300 }],
          },
        ],
      ),
      [`${followUp}.json`]: eli(followUp, 'FOUC'),
      [`${later}.json`]: new Response(null, { status: 404 }),
    });
    expect((await documentResult()).relation_counts).toEqual(
      counts([
        ['ombudsman', 3],
        ['basis_for', 1],
      ]),
    );
    const args = { document: doc, relation: 'ombudsman', limit: 1 };
    expect(output(await runToolContract(getRelationsTool, args))).toMatchObject({
      total: 3,
      next_offset: 1,
      relations: [{ eli_path: statement, source: { kind: 'website_references' } }],
      coverage: { completeness: 'exact', source: 'website_references_and_eli' },
    });
    expect(calls.map(({ pathname }) => pathname)).toEqual([
      `${doc}.json`,
      `${doc}/xml`,
      `/api/document${doc}`,
      `${referencesUrl}/1`,
    ]);
    expect(output(await runToolContract(getRelationsTool, { ...args, offset: 1 }))).toMatchObject({
      total: 3,
      next_offset: 2,
      relations: [
        {
          eli_path: followUp,
          type: { code: 'FOUC' },
          source: { kind: 'eli_json_ld', predicate: 'basis_for' },
        },
      ],
    });
    const last = getRelationsTool.output.parse(
      output(await runToolContract(getRelationsTool, { ...args, offset: 2, status: 'all' })),
    );
    expect(last).toMatchObject({
      total: 3,
      next_offset: null,
      relations: [{ eli_path: later, source: { predicate: 'basis_for' } }],
    });
    expect(last.relations?.[0]).not.toHaveProperty('type');
    expect(await statusAllTotals(['ombudsman', 'basis_for'])).toEqual({
      ombudsman: 3,
      basis_for: 1,
    });
  });

  it('keeps fallback counts ungrouped while listing padded Ombudsman ELIs with partial coverage', async () => {
    publisher({
      [`${doc}.json`]: eli(doc, 'LBKH', { basis_for: [followUp, untyped] }, accession),
      [`${doc}/xml`]: lexDania(accession, body),
      [`/api/document${doc}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${referencesUrl}/1`]: Response.json({ documentId: 9999 }),
      [`${followUp}.json`]: eli(followUp, 'FOUC'),
    });
    expect(await documentResult()).toMatchObject({
      relation_counts: counts([['basis_for', 2]]),
      notices: expect.arrayContaining([ungroupedNotice]),
    });
    const args = { document: doc, relation: 'ombudsman', limit: 101 };
    expect(output(await runToolContract(getRelationsTool, args))).toMatchObject({
      total: 1,
      limit: 100,
      relations: [{ eli_path: followUp }],
      coverage: {
        completeness: 'partial',
        source: 'eli_json_ld',
        notes: expect.arrayContaining([expect.stringContaining('relation basis_for')]),
      },
    });
  });

  /** A read that never answers until its signal aborts. */
  function hung(init?: RequestInit) {
    return new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }),
    );
  }

  it('counts typed basis links in their group from one cached read the relation tool reuses', async () => {
    const calls = publisher({
      [`${doc}.json`]: graph.clone(),
      [`${doc}/xml`]: lexDania(accession, body),
      [`/api/document${doc}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${referencesUrl}/1`]: groups.clone(),
    });
    const result = await documentResult();
    expect(result.relation_counts).toEqual(grouped);
    expect(result.notices).not.toContain(ungroupedNotice);
    expect(calls.map(({ pathname }) => pathname)).toEqual([
      `${doc}.json`,
      `${doc}/xml`,
      `/api/document${doc}`,
      `${referencesUrl}/1`,
    ]);
    expect(await statusAllTotals(grouped.map(({ relation }) => relation))).toEqual(
      Object.fromEntries(grouped.map(({ relation, count }) => [relation, count])),
    );
    expect(calls).toHaveLength(4);
  });

  it('applies ELI typed predicates and verified fallback types and leaves website-only rows uncounted', async () => {
    const eliTyped = '/eli/lta/2023/11';
    const fallback = '/eli/lta/2023/13';
    const websiteOnly = '/eli/retsinfo/2023/15';
    publisher({
      [`${doc}.json`]: eli(
        doc,
        'LBKH',
        {
          changed_by: [pending],
          subordinate: [eliTyped],
          basis_for: [eliTyped, subordinateRule, fallback, decision, untyped],
        },
        accession,
      ),
      [`${doc}/xml`]: lexDania(accession, body),
      [`/api/document${doc}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${referencesUrl}/1`]: references(
        [
          {
            header: 'Senere ændringer til forskriften',
            references: [
              reference(pending, 5),
              reference(pending, 1),
              { ...reference(fallback), documentTypeId: 60 },
            ],
          },
          { header: 'Ukendt gruppe', references: [reference(mainLaw)] },
        ],
        [
          { type: 3, header: 'Bekendtgørelser', references: [reference(subordinateRule)] },
          {
            type: 4,
            header: 'Afgørelser',
            references: [reference(decision), reference(websiteOnly)],
          },
        ],
      ),
    });
    expect((await documentResult()).relation_counts).toEqual(
      counts([
        ['changed_by', 1],
        ['subordinate', 3],
        ['decision', 1],
        ['basis_for', 1],
      ]),
    );
    expect(await statusAllTotals(['changed_by', 'subordinate', 'decision', 'basis_for'])).toEqual({
      changed_by: 3,
      subordinate: 3,
      decision: 2,
      basis_for: 1,
    });
  });

  it('reads website groups for pending amendments even without basis links to move', async () => {
    const calls = publisher({
      [`${doc}.json`]: eli(doc, 'LBKH', { changed_by: [pending], based_on: [mainLaw] }, accession),
      [`${referencesUrl}/1`]: groups.clone(),
      [`${doc}/xml`]: lexDania(accession, body),
      [`/api/document${doc}`]: websiteDocument(accession, { editorialNotes: [] }),
    });
    const result = await documentResult();
    expect(result.relation_counts).toEqual(
      counts([
        ['changed_by', 1],
        ['based_on', 1],
      ]),
    );
    expect(result.notices).not.toContain(ungroupedNotice);
    expect(calls.map(({ pathname }) => pathname)).toEqual([
      `${doc}.json`,
      `${doc}/xml`,
      `/api/document${doc}`,
      `${referencesUrl}/1`,
    ]);
  });

  it.each([
    ['a malformed payload', () => Response.json({ documentId: 9999 }), 1],
    ['HTTP 404', () => new Response(null, { status: 404 }), 1],
    ['HTTP 503', () => new Response(null, { status: 503 }), 2],
    ['HTTP 429', () => new Response(null, { status: 429, headers: { 'retry-after': '0' } }), 2],
  ] as const)('keeps ungrouped counts with a notice after %s', async (_label, failure, reads) => {
    vi.useFakeTimers();
    const calls = publisher({
      [`${doc}.json`]: graph.clone(),
      [`${doc}/xml`]: lexDania(accession, body),
      [`/api/document${doc}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${referencesUrl}/1`]: failure,
    });
    const call = documentResult();
    await vi.runAllTimersAsync();
    const result = await call;
    expect(result.relation_counts).toEqual(ungrouped);
    expect(result.notices).toContain(ungroupedNotice);
    expect(result.pending_amendments).toMatchObject([{ eli_path: pending }]);
    expect(result.notices).toContainEqual(
      expect.stringContaining('Amending sections could not be checked'),
    );
    expect(calls.filter(({ pathname }) => pathname === `${referencesUrl}/1`)).toHaveLength(reads);
  });

  it('keeps ungrouped counts without a website ID and uses the record ID on recovery', async () => {
    let available = false;
    const calls = publisher({
      [`${doc}.json`]: graph.clone(),
      [`${doc}/xml`]: new Response(null, { status: 404 }),
      [`/api/document${doc}`]: () =>
        available ? websiteDocument(accession) : new Response(null, { status: 404 }),
      [`${referencesUrl}/1`]: groups.clone(),
    });
    const withoutId = await documentResult();
    expect(withoutId.relation_counts).toEqual(ungrouped);
    expect(withoutId.notices).toContain(ungroupedNotice);
    expect(calls.map(({ pathname }) => pathname)).toEqual([
      `${doc}.json`,
      `${doc}/xml`,
      `/api/document${doc}`,
    ]);
    available = true;
    const withHistory = await documentResult({ include: ['bill_history'] });
    expect(withHistory.relation_counts).toEqual(grouped);
    expect(withHistory.notices).not.toContain(ungroupedNotice);
  });

  it('settles a hung group read at the 10 second budget with ungrouped counts', async () => {
    vi.useFakeTimers();
    const graphRecord = graph.clone();
    stubHttp((url, init) => {
      if (url.pathname === `${doc}.json`) return graphRecord.clone();
      if (url.pathname === `${doc}/xml`) return lexDania(accession, body);
      if (url.pathname === `/api/document${doc}`)
        return websiteDocument(accession, { editorialNotes: [] });
      return hung(init);
    });
    let settled = false;
    const call = documentResult().finally(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(9_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    const result = await call;
    expect(result.relation_counts).toEqual(ungrouped);
    expect(result.notices).toContain(ungroupedNotice);
  });

  it('leaves the group read to a concurrent relation call when the budget ends its own wait', async () => {
    vi.useFakeTimers();
    const graphRecord = graph.clone();
    let answer: (() => void) | undefined;
    const calls = stubHttp((url, init) => {
      if (url.pathname === `${doc}.json`) return graphRecord.clone();
      if (url.pathname === `${doc}/xml`) return lexDania(accession, body);
      if (url.pathname === `/api/document${doc}`)
        return websiteDocument(accession, { editorialNotes: [] });
      if (url.pathname !== `${referencesUrl}/1`) throw new Error(`Unexpected request: ${url}`);
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        answer = () => resolve(groups.clone());
      });
    });
    const groupReads = () => calls.filter(({ pathname }) => pathname === `${referencesUrl}/1`);
    let documentSettled = false;
    const documentCall = documentResult().finally(() => {
      documentSettled = true;
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(groupReads()).toHaveLength(1);
    let relationsSettled = false;
    const relationsCall = runToolContract(getRelationsTool, {
      document: doc,
      relation: 'subordinate',
      status: 'all',
    }).finally(() => {
      relationsSettled = true;
    });
    await vi.advanceTimersByTimeAsync(8_900);
    expect(documentSettled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(documentSettled).toBe(true);
    expect(relationsSettled).toBe(false);
    const fallback = await documentCall;
    expect(fallback.relation_counts).toEqual(ungrouped);
    expect(fallback.notices).toContain(ungroupedNotice);

    if (!answer) throw new Error('Expected the pending group read.');
    answer();
    expect(getRelationsTool.output.parse(output(await relationsCall))).toMatchObject({
      coverage: { source: 'website_references', completeness: 'exact' },
      total: 2,
      relations: [
        { eli_path: subordinateRule, relation: 'subordinate' },
        { eli_path: otherRule, relation: 'subordinate' },
      ],
    });
    const later = await documentResult();
    expect(later.relation_counts).toEqual(grouped);
    expect(later.notices).not.toContain(ungroupedNotice);
    expect(groupReads()).toHaveLength(1);
  });

  it('fails with the caller’s cancellation during the group read', async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    const graphRecord = graph.clone();
    stubHttp((url, init) => {
      if (url.pathname === `${doc}.json`) return graphRecord.clone();
      if (url.pathname === `${doc}/xml`) return lexDania(accession, body);
      if (url.pathname === `/api/document${doc}`)
        return websiteDocument(accession, { editorialNotes: [] });
      started.resolve();
      return hung(init);
    });
    const pending = runToolContract(
      getDocumentTool,
      { document: doc },
      { context: { signal: controller.signal } },
    );
    await started.promise;
    controller.abort();
    const result = await pending;
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
    expect(rendered(result).join('\n')).toMatch(/aborted/i);
  });
});
