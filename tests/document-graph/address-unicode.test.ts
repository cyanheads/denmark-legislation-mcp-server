/** @fileoverview Canonically equivalent Danish letters across provision address families. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getProvisionsTool } from '@/mcp-server/tools/definitions/get-provisions.tool.js';
import { lookupCitationTool } from '@/mcp-server/tools/definitions/lookup-citation.tool.js';
import { normalizeProvisionAddress } from '../../src/services/document-text/provision-address.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

it.each([
  ['§ 7 Å', '§ 7 å'],
  ['§§ 1 Å-3 å', '§§ 1 å-3 å'],
  ['§ 2, litra Å', '§ 2, litra å'],
  ['Kapitel Å', 'Kapitel å'],
  ['Bilag 1 å', 'Bilag 1å'],
])('normalizes %s in either Unicode form', (address, expected) => {
  expect(normalizeProvisionAddress(address)).toBe(expected);
  expect(normalizeProvisionAddress(address.normalize('NFD'))).toBe(expected);
});

it('retains the original address and citation beside the normalized match', async () => {
  const document = '/eli/lta/2025/1500';
  const accession = 'A20250150029';
  const address = '§ 7 A\u030a';
  const citation = `${document} ${address}`;
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
    [`${document}/xml`]: lexDania(
      accession,
      '<DokumentIndhold><Paragraf localId="7å"><Explicatus>§ 7 å.</Explicatus><Stk><Linea>Regel</Linea></Stk></Paragraf></DokumentIndhold>',
    ),
  });
  expect(
    output(await runToolContract(lookupCitationTool, { citations: [citation] })),
  ).toMatchObject({
    results: [{ citation, found: true, provision: '§ 7 å' }],
  });
  expect(
    output(await runToolContract(getProvisionsTool, { document, provisions: [address] })),
  ).toMatchObject({
    results: [{ address, kind: 'found', text: expect.stringContaining('Regel') }],
  });
});
