/** @fileoverview Document and provision contracts against LexDania and legacy website text. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getDocumentTool } from '../../src/mcp-server/tools/definitions/get-document.tool.js';
import { getProvisionsTool } from '../../src/mcp-server/tools/definitions/get-provisions.tool.js';
import { invalidateSource } from '../../src/services/retsinformation-http/source.js';
import { expectFailure, rendered } from '../discovery/http-fixture.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

const accession = 'A20240028929';
const modern = '/eli/lta/2024/289';
const original = '/eli/lta/2018/502';
const amendment = '/eli/lta/2025/91';
const body = `<DokumentIndhold>
  <Kapitel localId="1"><Explicatus>Kapitel 1</Explicatus><Rubrica><Linea>Øer</Linea></Rubrica>
    <ParagrafGruppe><Paragraf localId="1a"><Explicatus>§ 1 a.</Explicatus>
      <Stk><Exitus><Linea><Char>Første stykke</Char></Linea></Exitus></Stk>
      <Stk><Explicatus>Stk. 2.</Explicatus><Exitus><Index>
        <Indentatio formaInd="Nummer"><Explicatus>1)</Explicatus><Exitus><Index>
          <Indentatio formaInd="Litra"><Explicatus>a)</Explicatus><Exitus><Linea><Char>Valgt øregel</Char></Linea></Exitus></Indentatio>
        </Index></Exitus></Indentatio>
        <Indentatio formaInd="Nummer"><Explicatus>2)</Explicatus><Exitus><Index>
          <Indentatio formaInd="Litra"><Explicatus>a)</Explicatus><Exitus><Linea><Char>Anden øregel</Char></Linea></Exitus></Indentatio>
        </Index></Exitus></Indentatio>
      </Index></Exitus></Stk>
    </Paragraf></ParagrafGruppe>
  </Kapitel>
  <Ikraft><Paragraf localId="1a"><Explicatus>§ 1 a.</Explicatus><Stk><Exitus><Linea><Char>Ikrafttræden</Char></Linea></Exitus></Stk></Paragraf></Ikraft>
</DokumentIndhold>`;

it('follows the consolidation and distinguishes pending amendments and commencement from the body', async () => {
  const calls = publisher({
    [`${original}.json`]: eli(original, 'LOVH', { consolidated_by: [modern] }),
    [`${modern}.json`]: eli(modern, 'LBKH', { changed_by: [amendment, amendment] }, accession),
    [`${modern}/xml`]: lexDania(accession, body),
    [`/api/document${modern}`]: (init) => {
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe('{"isRawHtml":false}');
      return websiteDocument(accession, {
        historicalCauseId: 70,
        caseHistoryReferenceGroup: [
          {
            heading: 'Lovforslag',
            references: [
              {
                shortName: 'L 1',
                title: 'Forslag om kyster',
                presentationName: 'Fremsættelse',
                externalLink: 'https://www.ft.dk/da/dokumenter',
              },
            ],
          },
        ],
      });
    },
  });
  const metadata = getDocumentTool.output.parse(
    output(
      await runToolContract(getDocumentTool, {
        document: original,
        version: 'current',
        include: ['bill_history'],
      }),
    ),
  );
  expect(metadata).toMatchObject({
    found: true,
    document: { eli_path: modern, current_text: true },
    resolved_from: { matched: { eli_path: original }, consolidation_hops: [{ eli_path: modern }] },
    pending_amendments: [{ eli_path: amendment }],
    links: [
      { label: 'Retsinformation', url: `https://www.retsinformation.dk${modern}` },
      { format: 'xml', media_type: 'application/xml', legal_value: 'LegalValue-official' },
    ],
    outline: {
      kind: 'lex_dania',
      provisions: [{ label: '§ 1 a.', paragraph_count: 2 }],
      commencement: [expect.objectContaining({ selector: expect.any(String) })],
    },
    bill_history: {
      coverage: 'exact',
      groups: [
        {
          heading: 'Lovforslag',
          references: [{ external_url: 'https://www.ft.dk/da/dokumenter' }],
        },
      ],
    },
    historical_cause: { id: 70, label: 'sunset_clause' },
    notices: [expect.stringContaining('commencement')],
  });
  if (metadata.outline?.kind !== 'lex_dania') throw new Error('Expected LexDania.');
  const [commencement] = metadata.outline.commencement;
  if (!commencement) throw new Error('Expected an outline selector for commencement.');
  const result = getProvisionsTool.output.parse(
    output(
      await runToolContract(getProvisionsTool, {
        document: original,
        provisions: ['§ 1 a, stk. 2, nr. 1, litra a', '§ 1 a, stk. 1', '§ 999'],
      }),
    ),
  );
  expect(result).toMatchObject({
    document: { eli_path: modern },
    pending_amendments: [{ eli_path: amendment }],
    results: [
      { kind: 'found', text: expect.stringContaining('Valgt øregel') },
      { kind: 'found', text: expect.stringContaining('Første stykke') },
      {
        kind: 'not_found',
        address: '§ 999',
        guidance: expect.stringContaining('dklaw_get_document'),
      },
    ],
  });
  expect(JSON.stringify(result.results)).not.toMatch(/Anden øregel|Ikrafttræden/);
  const selected = output(
    await runToolContract(getProvisionsTool, {
      document: modern,
      version: 'as_given',
      selector: commencement.selector,
    }),
  );
  expect(selected).toMatchObject({
    results: [{ kind: 'text', text: expect.stringContaining('Ikrafttræden') }],
  });
  expect(calls.map(({ pathname }) => pathname).sort()).toEqual(
    [`/api/document${modern}`, `${original}.json`, `${modern}.json`, `${modern}/xml`].sort(),
  );
});

it('reads the first ten addresses and preserves deferred addresses before validating them', async () => {
  const document = '/eli/lta/2024/792';
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: lexDania(accession, body),
  });
  const accepted = [
    '§ 1 a, stk. 2, nr. 1, litra a',
    ...Array.from({ length: 9 }, (_, i) => `§ ${i + 2}`),
  ];
  const remaining = ['  § 1 a, stk. 1  ', '§ mangler'];
  const result = await runToolContract(getProvisionsTool, {
    document,
    provisions: [...accepted, ...remaining],
  });
  expect(output(result)).toMatchObject({
    results: accepted.map((address, i) => ({
      address,
      ...(i === 0
        ? { kind: 'found', text: expect.stringContaining('Valgt øregel') }
        : { kind: 'not_found' }),
    })),
    has_more: true,
    remaining_provisions: remaining,
    batch_guidance: expect.stringContaining('dklaw_get_provisions'),
  });
  expect(rendered(result)[0]).toBe(JSON.stringify(result.structuredContent, null, 2));
  const exact = output(
    await runToolContract(getProvisionsTool, { document, provisions: accepted }),
  );
  expect(exact).toMatchObject({ has_more: false });
  expect(exact).not.toHaveProperty('remaining_provisions');
  expect(exact).not.toHaveProperty('batch_guidance');
  expectFailure(
    await runToolContract(getProvisionsTool, { document, provisions: remaining }),
    JsonRpcErrorCode.ValidationError,
    'invalid_provision_request',
    'topic provisions',
  );
});

it('preserves a confirmed document miss for an oversized batch', async () => {
  const document = '/eli/lta/2024/793';
  const calls = publisher({ [`${document}.json`]: new Response(null, { status: 404 }) });
  const result = await runToolContract(getProvisionsTool, {
    document,
    provisions: Array.from({ length: 11 }, () => '§ 1'),
  });
  expect(output(result)).toMatchObject({ found: false, reason: 'not_found' });
  expect(output(result)).not.toHaveProperty('remaining_provisions');
  expect(rendered(result)[0]).toBe(JSON.stringify(result.structuredContent, null, 2));
  expect(calls.map(({ pathname }) => pathname)).toEqual([`${document}.json`]);
});

it('keeps legacy outline metadata-only and pins the HTML stream for Unicode continuation', async () => {
  const document = '/eli/lta/1999/413';
  const legacyAccession = 'B19990041305';
  const calls = publisher({
    [`${document}.json`]: eli(document, 'BEKH', {}, legacyAccession),
    [`${document}/xml`]: lexDania(legacyAccession),
    [`/api/document${document}`]: websiteDocument(legacyAccession, {
      documentHtml:
        '<div class="bjelke">Navigation</div><p>Ø🚲åæ</p><script>discard</script><p>Kyst</p>',
    }),
  });
  expect(output(await runToolContract(getDocumentTool, { document }))).toMatchObject({
    outline: { kind: 'legacy_text', guidance: expect.stringContaining('selector: "body"') },
  });
  expect(calls.map(({ pathname }) => pathname)).toEqual([`${document}.json`, `${document}/xml`]);
  const first = getProvisionsTool.output.parse(
    output(await runToolContract(getProvisionsTool, { document, selector: '  ', limit: 2 })),
  );
  if (!first.found) throw new Error('Expected legacy text.');
  const page = first.results?.[0];
  if (page?.kind !== 'legacy_text') throw new Error('Expected a legacy page.');
  expect(page).toMatchObject({ text: 'Ø🚲', page: { offset: 0, limit: 2, next_offset: 2 } });
  const second = output(
    await runToolContract(getProvisionsTool, {
      document,
      version: 'as_given',
      selector: page.selector,
      offset: 2,
      limit: 100,
    }),
  );
  expect(second).toMatchObject({
    results: [
      {
        kind: 'legacy_text',
        text: 'åæ\nKyst',
        page: { offset: 2, limit: 100, total: 9, next_offset: null },
      },
    ],
  });
  expect(
    output(
      await runToolContract(getProvisionsTool, { document, selector: page.selector, offset: 99 }),
    ),
  ).toMatchObject({
    results: [{ text: '', page: { offset: 99, total: 9, next_offset: null } }],
  });
});

it('preserves metadata on text and optional history failure', async () => {
  const document = '/eli/lta/2024/290';
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', { changed_by: [amendment] }, accession),
    [`${document}/xml`]: new Response(null, { status: 404 }),
    [`/api/document${document}`]: new Response(null, { status: 404 }),
  });
  expect(
    output(await runToolContract(getDocumentTool, { document, include: ['bill_history'] })),
  ).toMatchObject({
    found: true,
    outline: { kind: 'unavailable' },
    bill_history: { coverage: 'unavailable' },
    pending_amendments: [{ eli_path: amendment }],
  });
  expect(output(await runToolContract(getProvisionsTool, { document }))).toMatchObject({
    found: true,
    results: [{ kind: 'unavailable', guidance: expect.stringContaining('Retry later') }],
    pending_amendments: [{ eli_path: amendment }],
  });
});

it('rejects mixed modes, unpinned offsets and changed publisher text', async () => {
  const document = '/eli/lta/2024/291';
  let text = 'Gammel regel';
  const calls = publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: () =>
      lexDania(accession, `<DokumentIndhold><Linea><Char>${text}</Char></Linea></DokumentIndhold>`),
  });
  for (const args of [
    { provisions: ['§ 1'], limit: 5 },
    { offset: 1 },
    { provisions: ['§ mangler'] },
    { selector: 'v1:invalid:body' },
  ]) {
    expectFailure(
      await runToolContract(getProvisionsTool, { document, ...args }),
      JsonRpcErrorCode.ValidationError,
      'invalid_provision_request',
      'topic provisions',
    );
  }
  expect(calls).toEqual([]);
  const first = getProvisionsTool.output.parse(
    output(await runToolContract(getProvisionsTool, { document, limit: 2 })),
  );
  if (!first.found) throw new Error('Expected selected text.');
  const page = first.results?.[0];
  if (page?.kind !== 'text') throw new Error('Expected a text page.');
  text = 'Ny regel';
  invalidateSource();
  expectFailure(
    await runToolContract(getProvisionsTool, { document, selector: page.selector, offset: 2 }),
    JsonRpcErrorCode.Conflict,
    'selector_changed',
    'Refresh the selectors',
  );
});

it('retains publisher hyperlinks and illustrations in structured data and client text', async () => {
  const document = '/eli/lta/1999/414';
  const legacyAccession = 'B19990041405';
  const link = 'https://www.ft.dk/da/dokumenter';
  const image = 'https://www.retsinformation.dk/images/kort.png';
  publisher({
    [`${document}.json`]: eli(document, 'BEKH', {}, legacyAccession),
    [`${document}/xml`]: lexDania(legacyAccession),
    [`/api/document${document}`]: websiteDocument(legacyAccession, {
      documentHtml: `<p><a href="${link}">Folketinget</a><img src="${image}" alt="Kort over øer"></p>`,
      historicalCauseId: 20,
      caseHistoryReferenceGroup: [],
    }),
  });
  const metadata = getDocumentTool.output.parse(
    output(await runToolContract(getDocumentTool, { document, include: ['bill_history'] })),
  );
  expect(metadata.historical_cause).toEqual({ id: 20 });
  expect(metadata.bill_history).toEqual({ coverage: 'exact', groups: [] });
  const result = await runToolContract(getProvisionsTool, { document });
  expect(output(result)).toMatchObject({
    results: [
      {
        kind: 'legacy_text',
        attachments: [
          { kind: 'link', url: link, label: 'Folketinget' },
          { kind: 'image', url: image, label: 'Kort over øer' },
        ],
      },
    ],
  });
  expect(rendered(result)).toEqual(
    expect.arrayContaining([`[Folketinget](<${link}>)`, `![Kort over øer](<${image}>)`]),
  );
});

it('returns an outline for an oversized modern provision and pages its largest block by code point', async () => {
  const document = '/eli/lta/2024/292';
  const longText = '🚲'.repeat(12_001);
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: lexDania(
      accession,
      `<DokumentIndhold><Paragraf localId="8"><Explicatus>§ 8.</Explicatus><Stk><Exitus><Linea><Char>${longText}</Char></Linea></Exitus></Stk></Paragraf></DokumentIndhold>`,
    ),
  });
  const addressed = getProvisionsTool.output.parse(
    output(
      await runToolContract(getProvisionsTool, {
        document,
        provisions: ['§ 8'],
      }),
    ),
  );
  const outline = addressed.results?.[0];
  if (outline?.kind !== 'outline')
    throw new Error('Expected an outline for the oversized address.');
  expect(outline).toMatchObject({
    characters: 12_006,
    parts: [
      { label: 'Explicatus', characters: 4 },
      { label: 'Stk', characters: 12_001 },
    ],
  });
  const paragraph = outline.parts.find(({ label }) => label === 'Stk');
  if (!paragraph) throw new Error('Expected a selector for the oversized paragraph.');
  expect(
    output(
      await runToolContract(getProvisionsTool, {
        document,
        version: 'as_given',
        selector: paragraph.selector,
      }),
    ),
  ).toMatchObject({
    results: [
      {
        kind: 'text',
        text: '🚲'.repeat(12_000),
        page: { total: 12_001, limit: 12_000, next_offset: 12_000 },
      },
    ],
  });
  expect(
    output(
      await runToolContract(getProvisionsTool, {
        document,
        version: 'as_given',
        selector: paragraph.selector,
        offset: 12_000,
      }),
    ),
  ).toMatchObject({
    results: [{ kind: 'text', text: '🚲', page: { total: 12_001, next_offset: null } }],
  });
});
