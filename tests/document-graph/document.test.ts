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

const nestedDocument = '/eli/lta/2024/794';
const nestedBody = `<DokumentIndhold>
  <Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Linea>Før kapitlerne</Linea></Stk></Paragraf>
  <Afsnit><Explicatus>Afsnit I</Explicatus><Kapitel localId="1"><Explicatus>Kapitel 1</Explicatus>
    <ParagrafGruppe>
      <Paragraf localId="2"><Explicatus>§ 2.</Explicatus><Stk><Linea>Indre regel</Linea></Stk></Paragraf>
      <Paragraf localId="3"><Explicatus>§ 3.</Explicatus><Stk><Linea>Anden regel</Linea></Stk></Paragraf>
    </ParagrafGruppe>
  </Kapitel></Afsnit>
  <Kapitel localId="2"><Explicatus>Kapitel 2</Explicatus>
    <Paragraf localId="4"><Explicatus>§ 4.</Explicatus><Stk><Linea>Sidste regel</Linea></Stk></Paragraf>
  </Kapitel>
  <Bilag localId="1"><Explicatus>Bilag 1</Explicatus>
    <Paragraf localId="2"><Explicatus>§ 2.</Explicatus><Stk><Linea>Bilagsregel</Linea></Stk></Paragraf>
  </Bilag>
</DokumentIndhold>`;

it('lists main provisions in source order with nested paths and usable selectors', async () => {
  publisher({
    [`${nestedDocument}.json`]: eli(nestedDocument, 'LBKH', {}, accession),
    [`${nestedDocument}/xml`]: lexDania(accession, nestedBody),
  });
  const result = getDocumentTool.output.parse(
    output(
      await runToolContract(getDocumentTool, { document: nestedDocument, outline: 'provisions' }),
    ),
  );
  const outline = result.outline;
  if (outline?.kind !== 'lex_dania' || !outline.provisions)
    throw new Error('Expected a LexDania provision page.');
  expect(outline.sections?.filter(({ kind }) => kind !== 'DokumentIndhold')).toEqual([
    expect.objectContaining({ label: 'Afsnit I', first_provision: '§ 2.', last_provision: '§ 3.' }),
    expect.objectContaining({
      label: 'Kapitel 1',
      first_provision: '§ 2.',
      last_provision: '§ 3.',
    }),
    expect.objectContaining({
      label: 'Kapitel 2',
      first_provision: '§ 4.',
      last_provision: '§ 4.',
    }),
  ]);
  expect(
    outline.provisions.map(({ label, headings, paragraph_count }) => [
      label,
      headings,
      paragraph_count,
    ]),
  ).toEqual([
    ['§ 1.', [], 1],
    ['§ 2.', ['Afsnit I', 'Kapitel 1'], 1],
    ['§ 3.', ['Afsnit I', 'Kapitel 1'], 1],
    ['§ 4.', ['Kapitel 2'], 1],
  ]);
  const [annex] = outline.annexes;
  const provision = outline.provisions[1];
  if (!annex || !provision) throw new Error('Expected annex and provision selectors.');
  for (const [selector, text] of [
    [annex.selector, 'Bilagsregel'],
    [provision.selector, 'Indre regel'],
  ] as const) {
    const selected = output(
      await runToolContract(getProvisionsTool, {
        document: nestedDocument,
        version: 'as_given',
        selector,
      }),
    );
    expect(selected).toMatchObject({
      results: [{ kind: 'text', text: expect.stringContaining(text) }],
    });
  }
});

it('defaults to sections and pages the full or section-scoped provision sequence', async () => {
  publisher({
    [`${nestedDocument}.json`]: eli(nestedDocument, 'LBKH', {}, accession),
    [`${nestedDocument}/xml`]: lexDania(accession, nestedBody),
  });
  const compactResult = getDocumentTool.output.parse(
    output(await runToolContract(getDocumentTool, { document: nestedDocument })),
  );
  const compact = compactResult.outline;
  if (compact?.kind !== 'lex_dania') throw new Error('Expected LexDania.');
  expect(compact).not.toHaveProperty('provisions');
  expect(compactResult).not.toHaveProperty('next_offset');
  expect(compact.sections).toEqual([
    expect.objectContaining({
      kind: 'DokumentIndhold',
      first_provision: '§ 1.',
      last_provision: '§ 4.',
    }),
    expect.objectContaining({ label: 'Afsnit I', first_provision: '§ 2.', last_provision: '§ 3.' }),
    expect.objectContaining({
      label: 'Kapitel 1',
      first_provision: '§ 2.',
      last_provision: '§ 3.',
    }),
    expect.objectContaining({
      label: 'Kapitel 2',
      first_provision: '§ 4.',
      last_provision: '§ 4.',
    }),
  ]);
  const section = compact.sections?.find(({ label }) => label === 'Afsnit I');
  if (!section) throw new Error('Expected the parent heading selector.');
  expect(
    output(
      await runToolContract(getDocumentTool, { document: nestedDocument, outline: 'sections' }),
    ),
  ).toMatchObject({ outline: compact });

  for (const [offset, label, nextOffset] of [
    [0, '§ 2.', 1],
    [1, '§ 3.', null],
  ] as const) {
    const call = await runToolContract(getDocumentTool, {
      document: nestedDocument,
      outline: 'provisions',
      section_selector: section.selector,
      offset,
      limit: 1,
    });
    const page = getDocumentTool.output.parse(output(call));
    expect(rendered(call)[0]).toBe(JSON.stringify(call.structuredContent, null, 2));
    expect(page.outline).not.toHaveProperty('sections');
    expect(page).toMatchObject({
      outline: {
        body_selector: compact.body_selector,
        annexes: compact.annexes,
        commencement: compact.commencement,
        provisions: [{ label, headings: ['Afsnit I', 'Kapitel 1'] }],
      },
      offset,
      limit: 1,
      total: 2,
      next_offset: nextOffset,
    });
  }
  expect(
    output(
      await runToolContract(getDocumentTool, {
        document: nestedDocument,
        outline: 'provisions',
        offset: 6,
      }),
    ),
  ).toMatchObject({
    outline: { provisions: [] },
    offset: 6,
    limit: 25,
    total: 4,
    next_offset: null,
  });
  expect(
    output(
      await runToolContract(getDocumentTool, {
        document: nestedDocument,
        outline: 'provisions',
      }),
    ),
  ).toMatchObject({ offset: 0, limit: 25, total: 4, next_offset: null });
});

it('caps provision pages with a visible continuation and lists unsectioned acts', async () => {
  const document = '/eli/lta/2024/795';
  const provisions = Array.from(
    { length: 102 },
    (_, i) => `<Paragraf localId="${i + 1}"><Explicatus>§ ${i + 1}.</Explicatus></Paragraf>`,
  ).join('');
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: lexDania(accession, `<DokumentIndhold>${provisions}</DokumentIndhold>`),
  });
  const result = getDocumentTool.output.parse(
    output(
      await runToolContract(getDocumentTool, {
        document,
        outline: 'provisions',
        limit: 101,
      }),
    ),
  );
  expect(result).toMatchObject({
    offset: 0,
    limit: 100,
    total: 102,
    next_offset: 100,
    notices: expect.arrayContaining([expect.stringContaining('capped at 100')]),
    outline: {
      sections: [{ kind: 'DokumentIndhold', first_provision: '§ 1.', last_provision: '§ 102.' }],
    },
  });
  if (result.outline?.kind !== 'lex_dania') throw new Error('Expected LexDania.');
  expect(result.outline.provisions?.map(({ label }) => label)).toEqual(
    Array.from({ length: 100 }, (_, i) => `§ ${i + 1}.`),
  );
  expect(
    output(
      await runToolContract(getDocumentTool, { document, outline: 'provisions', offset: 100 }),
    ),
  ).toMatchObject({
    next_offset: null,
    outline: { provisions: [{ label: '§ 101.' }, { label: '§ 102.' }] },
  });
});

it('rejects mixed outline modes and selectors outside the selected outline', async () => {
  const calls = publisher({
    [`${nestedDocument}.json`]: eli(nestedDocument, 'LBKH', {}, accession),
    [`${nestedDocument}/xml`]: lexDania(accession, nestedBody),
  });
  for (const args of [
    { offset: 0 },
    { outline: 'sections', limit: 1 },
    { outline: 'provisions', section_selector: 'body' },
  ] as const) {
    expectFailure(
      await runToolContract(getDocumentTool, { document: nestedDocument, ...args }),
      JsonRpcErrorCode.ValidationError,
      'invalid_outline_request',
      'outline provisions',
    );
  }
  expect(calls).toEqual([]);
  const { outline } = getDocumentTool.output.parse(
    output(await runToolContract(getDocumentTool, { document: nestedDocument })),
  );
  if (outline?.kind !== 'lex_dania') throw new Error('Expected LexDania.');
  expectFailure(
    await runToolContract(getDocumentTool, {
      document: nestedDocument,
      outline: 'provisions',
      section_selector: outline.body_selector,
    }),
    JsonRpcErrorCode.ValidationError,
    'invalid_outline_request',
    'outline provisions',
  );
  expectFailure(
    await runToolContract(getDocumentTool, {
      document: nestedDocument,
      outline: 'provisions',
      section_selector: `v1:${'0'.repeat(64)}:body.0`,
    }),
    JsonRpcErrorCode.Conflict,
    'selector_changed',
    'Refresh the section selector',
  );
});

it('follows the consolidation and distinguishes pending amendments and commencement from the body', async () => {
  const calls = publisher({
    [`${original}.json`]: eli(original, 'LOVH', { consolidated_by: [modern] }),
    [`${modern}.json`]: eli(modern, 'LBKH', { changed_by: [amendment, amendment] }, accession),
    [`${modern}/xml`]: lexDania(accession, body),
    '/api/document/241483/timeline': Response.json(
      [
        { href: original, documentTypeId: 10, isMainLaw: true, isCurrentDocument: false },
        { href: modern, documentTypeId: 30, isMainLaw: false, isCurrentDocument: true },
      ].map((row) => ({
        ...row,
        documentType: 'LOV',
        shortName: 'Lov',
        isHistoric: !row.isCurrentDocument,
        isOutOfOrder: false,
        errorsBeforeItem: [],
        errorsAfterItem: [],
      })),
    ),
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
        outline: 'provisions',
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
    [
      `/api/document${modern}`,
      '/api/document/241483/timeline',
      `${original}.json`,
      `${modern}.json`,
      `${modern}/xml`,
    ].sort(),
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
  const continued = await runToolContract(getProvisionsTool, {
    document,
    provisions: [...remaining, '', '§ mangler'],
  });
  expect(output(continued)).toMatchObject({
    results: [
      { kind: 'found', address: remaining[0] },
      ...['§ mangler', '', '§ mangler'].map((address) => ({
        kind: 'invalid_address',
        address,
        guidance: expect.stringContaining('dklaw_list_reference'),
      })),
    ],
    has_more: false,
  });
  expect(rendered(continued)[0]).toBe(JSON.stringify(continued.structuredContent, null, 2));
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
  expect(
    output(
      await runToolContract(getProvisionsTool, {
        document,
        provisions: ['stk. 2', '§ 1', 'Artikel 6', '§ 2'],
      }),
    ),
  ).toMatchObject({
    results: [
      { kind: 'invalid_address', address: 'stk. 2' },
      { kind: 'legacy_text', text: 'Ø🚲åæ\nKyst' },
      { kind: 'invalid_address', address: 'Artikel 6' },
    ],
  });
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
