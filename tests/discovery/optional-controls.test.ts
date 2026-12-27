/**
 * @fileoverview Check form clients' blank optional controls through the framework repair path.
 * @module tests/discovery/optional-controls.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it } from 'vitest';
import { getDocumentTool } from '@/mcp-server/tools/definitions/get-document.tool.js';
import { getProvisionsTool } from '@/mcp-server/tools/definitions/get-provisions.tool.js';
import { getRelationsTool } from '@/mcp-server/tools/definitions/get-relations.tool.js';
import { trackChangesTool } from '@/mcp-server/tools/definitions/track-changes.tool.js';
import { invalidateSource } from '@/services/retsinformation-http/source.js';
import { eli, lexDania, output, websiteDocument } from '../document-graph/publisher-fixture.js';
import { rendered, searchResponse, stubHttp } from './http-fixture.js';

const document = '/eli/lta/2024/289';
const accession = 'A20240028929';
const cases = [
  {
    fields: ['version', 'outline'],
    call: (fields: Record<string, string>) =>
      runToolContract(getDocumentTool, { document, ...fields }),
    expected: { version: 'as_given', outline: { kind: 'lex_dania' } },
  },
  {
    fields: ['version'],
    call: (fields: Record<string, string>) =>
      runToolContract(getProvisionsTool, { document, ...fields }),
    expected: { version: 'current', results: [{ kind: 'text', text: '§ 1.\nDansk tekst' }] },
  },
  {
    fields: ['status'],
    call: (fields: Record<string, string>) =>
      runToolContract(getRelationsTool, { document, ...fields }),
    expected: { found: true, total: 0 },
  },
  {
    fields: ['kind', 'classification'],
    call: (fields: Record<string, string>) =>
      runToolContract(trackChangesTool, { from: '2024-03-21', to: '2024-03-21', ...fields }),
    expected: { applied_filters: { kind: 'published' }, total: 0 },
  },
];

beforeEach(() => {
  invalidateSource();
  stubHttp(({ pathname, searchParams }) => {
    if (pathname === `${document}.json`) return eli(document, 'LBKH', {}, accession);
    if (pathname === `${document}/xml`)
      return lexDania(
        accession,
        '<DokumentIndhold><Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Linea>Dansk tekst</Linea></Stk></Paragraf></DokumentIndhold>',
      );
    if (pathname === `/api/document${document}`)
      return websiteDocument(accession, { editorialNotes: [] });
    if (pathname === '/api/documentsearch')
      return searchResponse([], 0, Number(searchParams.get('ps')));
    if (pathname === '/api/document/241483/references/1')
      return Response.json({
        documentId: 241483,
        referenceGroups: [],
        documentLinkGroups: [],
        euReferenceGroups: [],
      });
    throw new Error(`Unexpected request to ${pathname}`);
  });
});

it.each(cases)(
  'applies defaults for omitted $fields and rejects unknown options',
  async ({ call, fields, expected }) => {
    expect(output(await call({}))).toMatchObject(expected);
    for (const field of fields) {
      const invalid = await call({ [field]: 'unknown_option' });
      expect(invalid.isError).toBe(true);
      expect(rendered(invalid).join('\n')).toContain(field);
    }
  },
);

it.each(cases)(
  'treats blank $fields as omitted, including combined controls',
  async ({ call, fields, expected }) => {
    const omitted = output(await call({}));
    expect(omitted).toMatchObject(expected);
    const blank: Record<string, string> = {};
    for (const field of fields) {
      blank[field] = '';
      expect(output(await call({ [field]: '' }))).toEqual(omitted);
    }
    if (fields.length > 1) expect(output(await call(blank))).toEqual(omitted);
  },
);
