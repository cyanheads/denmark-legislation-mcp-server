/** @fileoverview ELI relation encodings and document metadata projections. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it } from 'vitest';
import { getDocumentTool } from '@/mcp-server/tools/definitions/get-document.tool.js';
import { getRelationsTool } from '@/mcp-server/tools/definitions/get-relations.tool.js';
import { lookupCitationTool } from '@/mcp-server/tools/definitions/lookup-citation.tool.js';
import { invalidateSource } from '@/services/retsinformation-http/source.js';
import { expectFailure, origin } from '../discovery/http-fixture.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

const ontology = 'http://data.europa.eu/eli/ontology#';
const act = '/eli/lta/2025/1765';
const order = '/eli/lta/2026/990';
const actAccession = 'A20250176530';
const consolidation = '/eli/lta/2025/1298';
const consolidationAccession = 'A20250129829';
const body = '<DokumentIndhold><Linea><Char>Lovtekst</Char></Linea></DokumentIndhold>';

beforeEach(invalidateSource);

function commencementRecord(href = origin + order) {
  return Response.json([
    {
      '@id': origin + act,
      '@type': [`${ontology}LegalResource`],
      [`${ontology}id_local`]: [{ '@value': actAccession }],
      [`${ontology}commenced_by`]: [{ '@id': href }, { '@value': origin + order }],
    },
  ]);
}

it('deduplicates alternate encodings, exposes the order and reconciles an XML accession', async () => {
  publisher({
    [`${act}.json`]: commencementRecord(),
    [`${act}/xml`]: lexDania(actAccession, body),
    '/api/document/241483/references/1': new Response(null, { status: 404 }),
    [`${order}.json`]: eli(order, 'BEKI'),
    [`${consolidation}.json`]: eli(
      consolidation,
      'LBKH',
      { changed_by: [act] },
      consolidationAccession,
    ),
    [`/eli/accn/${actAccession}.json`]: commencementRecord(),
    [`${consolidation}/xml`]: new Response(
      `<Dokument SchemaLocation="LexDania.xsd"><Meta><AccessionNumber>${consolidationAccession}</AccessionNumber><DocumentType>LBK H#LOKDOK03</DocumentType><Change id="one"/><Ref_Accn REFid="one">${actAccession}</Ref_Accn></Meta>${body}</Dokument>`,
      { headers: { 'content-type': 'application/xml' } },
    ),
  });

  expect(output(await runToolContract(getDocumentTool, { document: act }))).toMatchObject({
    found: true,
    relation_counts: [{ relation: 'commenced_by', count: 1 }],
  });
  expect(
    output(
      await runToolContract(getRelationsTool, {
        document: act,
        relation: 'commenced_by',
      }),
    ),
  ).toMatchObject({
    relations: [{ eli_path: order, relation: 'commenced_by' }],
    total: 1,
  });
  const result = getDocumentTool.output.parse(
    output(
      await runToolContract(getDocumentTool, {
        document: consolidation,
      }),
    ),
  );
  expect(result.pending_amendments).toEqual([
    { accession: actAccession, eli_path: act, eli_uri: origin + act },
  ]);
});

it('rejects a relation node whose target is outside the publisher ELI namespace', async () => {
  publisher({ [`${act}.json`]: commencementRecord('https://example.com/eli/lta/2026/990') });
  expectFailure(
    await runToolContract(getDocumentTool, { document: act }),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'Retry the same tool later',
  );
});

it.each([
  ['01-01-0001 00:00:00', undefined],
  ['01-01-2019 00:00:00', '2019-01-01'],
])('projects the ELI signing date %s consistently', async (rawDate, signedOn) => {
  const followUp = '/eli/fob/2019/0501';
  const folio = 'O20190050171';
  publisher({
    [`${followUp}.json`]: Response.json([
      {
        '@id': origin + followUp,
        '@type': [`${ontology}LegalResource`],
        [`${ontology}id_local`]: [{ '@value': folio }],
        [`${ontology}type_document`]: [{ '@id': `${ontology}FOUC` }],
        [`${ontology}date_document`]: [{ '@value': rawDate }],
        [`${ontology}date_publication`]: [{ '@value': '17-01-2020 02:00:33' }],
      },
    ]),
    [`${followUp}/xml`]: lexDania(folio, body),
    [`/api/document${followUp}`]: websiteDocument(folio),
    '/api/document/241483/references/1': new Response(null, { status: 404 }),
  });
  const document = getDocumentTool.output.parse(
    output(await runToolContract(getDocumentTool, { document: followUp })),
  ).document;
  const citation = lookupCitationTool.output.parse(
    output(await runToolContract(lookupCitationTool, { citations: [followUp] })),
  ).results[0];
  const relations = getRelationsTool.output.parse(
    output(await runToolContract(getRelationsTool, { document: followUp })),
  ).document;
  for (const result of [document, citation?.found ? citation.document : undefined, relations]) {
    expect(result).toMatchObject({ eli_path: followUp, published_on: '2020-01-17' });
    expect(result?.signed_on).toBe(signedOn);
  }
});

it('uses the XML signing date when the ELI signing date is a placeholder', async () => {
  publisher({
    [`${act}.json`]: Response.json([
      {
        '@id': origin + act,
        '@type': [`${ontology}LegalResource`],
        [`${ontology}id_local`]: [{ '@value': actAccession }],
        [`${ontology}date_document`]: [{ '@value': '01-01-0001 00:00:00' }],
      },
    ]),
    [`${act}/xml`]: new Response(
      `<Dokument SchemaLocation="LexDania.xsd"><Meta><AccessionNumber>${actAccession}</AccessionNumber><DiesSigni>2025-12-30</DiesSigni></Meta>${body}</Dokument>`,
      { headers: { 'content-type': 'application/xml' } },
    ),
  });
  expect(output(await runToolContract(getDocumentTool, { document: act }))).toMatchObject({
    document: { signed_on: '2025-12-30' },
  });
});

it('keeps malformed signing dates distinct from the source placeholder', async () => {
  publisher({
    [`${act}.json`]: Response.json([
      {
        '@id': origin + act,
        '@type': [`${ontology}LegalResource`],
        [`${ontology}date_document`]: [{ '@value': '31-02-2025 00:00:00' }],
      },
    ]),
  });
  expectFailure(
    await runToolContract(getDocumentTool, { document: act }),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'Retry the same tool later',
  );
});

it.each([true, false, null, 'empty'] as const)(
  'only projects a corroborated same-act successor (%s)',
  async (isMainLaw) => {
    const original = '/eli/lta/2020/120';
    const replacement = '/eli/lta/2021/121';
    const originalAccession = 'A20200012030';
    const replacementAccession = 'A20210012129';
    const id = 90431;
    const timeline = [
      { href: original, documentTypeId: 10, isMainLaw, isCurrentDocument: false },
      { href: replacement, documentTypeId: 30, isMainLaw: false, isCurrentDocument: true },
    ].map((row) => ({
      ...row,
      documentType: 'LOV',
      shortName: 'Lov',
      isHistoric: !row.isCurrentDocument,
      isOutOfOrder: false,
      errorsBeforeItem: [],
      errorsAfterItem: [],
    }));
    publisher({
      [`${original}.json`]: eli(
        original,
        'LOVH',
        { consolidated_by: [replacement] },
        originalAccession,
      ),
      [`${original}/xml`]: lexDania(originalAccession, body),
      [`${replacement}.json`]: eli(
        replacement,
        'LBKH',
        { consolidates: [original] },
        replacementAccession,
      ),
      [`/api/document${replacement}`]: websiteDocument(replacementAccession, { id }),
      [`/api/document/${id}/timeline`]:
        isMainLaw === null
          ? new Response(null, { status: 403 })
          : Response.json(isMainLaw === 'empty' ? [] : timeline),
    });
    const result = getDocumentTool.output.parse(
      output(
        await runToolContract(getDocumentTool, {
          document: original,
        }),
      ),
    );
    expect(result.document?.eli_path).toBe(original);
    expect(result.metadata?.superseded_by?.eli_path).toBe(
      isMainLaw === true ? replacement : undefined,
    );
    expect(result.notices?.some((notice) => notice.includes('could not verify whether'))).toBe(
      isMainLaw === null || isMainLaw === 'empty',
    );
  },
);
