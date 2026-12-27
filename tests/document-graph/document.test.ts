/** @fileoverview Document and provision contracts against LexDania and legacy website text. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDocumentTool } from '../../src/mcp-server/tools/definitions/get-document.tool.js';
import { getProvisionsTool } from '../../src/mcp-server/tools/definitions/get-provisions.tool.js';
import { parseLexDania } from '../../src/services/document-text/lex-dania.js';
import { invalidateSource } from '../../src/services/retsinformation-http/source.js';
import { expectFailure, rendered } from '../discovery/http-fixture.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

const accession = 'A20240028929';
/** A well-formed selector no document digest matches. */
const pinned = `v1:${'0'.repeat(64)}:body.0`;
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

describe('LexDania notes', () => {
  const document = '/eli/lta/2025/434';
  beforeEach(() => {
    invalidateSource();
    publisher({
      [`${document}.json`]: eli(document, 'LOVH', {}, accession),
      [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${document}/xml`]: lexDania(
        accession,
        `<DokumentIndhold>
          <Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Linea><Char REFid="n">1)</Char></Linea></Stk></Paragraf>
          <Nota id="n"><Explicatus>1)</Explicatus><Exitus><Linea><Char>Kilde [A]</Char></Linea></Exitus></Nota>
        </DokumentIndhold>`,
      ),
    });
  });

  it('preserves source brackets in both the referenced note and the note body', async () => {
    const footnotes = [{ label: '1)', text: '1)\nKilde [A]' }];
    expect(
      output(await runToolContract(getProvisionsTool, { document, provisions: ['§ 1'] })),
    ).toMatchObject({
      results: [{ kind: 'found', footnotes }],
    });
    const first = getProvisionsTool.output.parse(
      output(await runToolContract(getProvisionsTool, { document, selector: 'body', limit: 8 })),
    ).results?.[0];
    if (first?.kind !== 'text') throw new Error('Expected a text page.');
    expect(first.footnotes).toEqual(footnotes);
    expect(
      output(
        await runToolContract(getProvisionsTool, {
          document,
          version: 'as_given',
          selector: first.selector,
          offset: 8,
        }),
      ),
    ).toMatchObject({ results: [{ footnotes }] });
  });

  it('keeps the wrapped note in the canonical stream across page boundaries', async () => {
    const first = getProvisionsTool.output.parse(
      output(await runToolContract(getProvisionsTool, { document, selector: 'body', limit: 8 })),
    ).results?.[0];
    if (first?.kind !== 'text') throw new Error('Expected a text page.');
    expect(first).toMatchObject({ text: '§ 1.\n1)\n', page: { next_offset: 8 } });
    const args = { document, selector: first.selector, version: 'as_given' } as const;
    expect(output(await runToolContract(getProvisionsTool, { ...args, offset: 8 }))).toMatchObject({
      results: [{ text: '[Note 1)\nKilde [A]\n]', page: { total: 28, next_offset: null } }],
    });
    expect(output(await runToolContract(getProvisionsTool, { ...args, offset: 29 }))).toMatchObject(
      {
        results: [{ text: '', footnotes: [] }],
      },
    );
  });
});

it('lists main provisions in source order with nested paths and usable selectors', async () => {
  publisher({
    [`${nestedDocument}.json`]: eli(nestedDocument, 'LBKH', {}, accession),
    [`/api/document${nestedDocument}`]: websiteDocument(accession, { editorialNotes: [] }),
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
  for (const item of [...(outline.sections ?? []), ...outline.provisions, ...outline.annexes]) {
    expect(item.selector).toMatch(/^v1:[a-f0-9]{12}:body\./);
  }
  expect(outline.body_selector).toMatch(/^v1:[a-f0-9]{12}:body$/);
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

describe('revision prefixes', () => {
  const args = { document: nestedDocument, version: 'as_given' } as const;
  const xml = lexDania(accession, nestedBody);
  beforeEach(() => {
    invalidateSource();
    publisher({
      [`${nestedDocument}.json`]: eli(nestedDocument, 'LBKH', {}, accession),
      [`/api/document${nestedDocument}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${nestedDocument}/xml`]: xml,
    });
  });

  it.each([64, 12, 13, 40, 63])(
    'checks all %i digits for section and text selectors',
    async (length) => {
      const parsed = parseLexDania(await xml.clone().text(), nestedDocument);
      if (parsed.kind !== 'lex_dania') throw new Error('Expected LexDania.');
      const digest = parsed.tree.digest.slice(0, length);
      const selector = `v1:${digest}:body.0.1`;
      const section = (section_selector: string) =>
        runToolContract(getDocumentTool, { ...args, outline: 'provisions', section_selector });
      const text = (selector: string) => runToolContract(getProvisionsTool, { ...args, selector });
      expect(output(await section(selector))).toMatchObject({ total: 2 });
      expect(output(await text(selector))).toMatchObject({
        results: [{ kind: 'text', text: expect.stringContaining('Indre regel') }],
      });
      const stale = selector.replace(
        digest,
        digest.slice(0, -1) + (digest.endsWith('0') ? '1' : '0'),
      );
      for (const run of [text, section]) {
        expectFailure(await run(stale), JsonRpcErrorCode.Conflict, 'selector_changed', 'Refresh');
      }
    },
  );
});

it('defaults to sections and pages the full or section-scoped provision sequence', async () => {
  publisher({
    [`${nestedDocument}.json`]: eli(nestedDocument, 'LBKH', {}, accession),
    [`/api/document${nestedDocument}`]: websiteDocument(accession, { editorialNotes: [] }),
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
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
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
    [`/api/document${nestedDocument}`]: websiteDocument(accession, { editorialNotes: [] }),
    [`${nestedDocument}/xml`]: lexDania(accession, nestedBody),
  });
  for (const [args, hint] of [
    [{ offset: 0 }, 'remove offset to keep outline: "sections"'],
    [{ outline: 'sections', limit: 1 }, 'remove limit to keep outline: "sections"'],
    [{ outline: 'provisions', section_selector: 'body' }, 'outline provisions'],
  ] as const) {
    expectFailure(
      await runToolContract(getDocumentTool, { document: nestedDocument, ...args }),
      JsonRpcErrorCode.ValidationError,
      'invalid_outline_request',
      hint,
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
      section_selector: pinned,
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
    '/api/document/241483/references/1': Response.json({
      documentId: 241483,
      referenceGroups: [],
      documentLinkGroups: [],
      euReferenceGroups: [],
    }),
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
        editorialNotes: [],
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
      '/api/document/241483/references/1',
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
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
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

it('shares legacy editorial notes with the pinned HTML stream for Unicode continuation', async () => {
  const document = '/eli/lta/1999/413';
  const legacyAccession = 'B19990041305';
  const calls = publisher({
    [`${document}.json`]: eli(document, 'BEKH', {}, legacyAccession),
    [`${document}/xml`]: lexDania(legacyAccession),
    [`/api/document${document}`]: websiteDocument(legacyAccession, {
      editorialNotes: ['Meddelelse'],
      documentHtml:
        '<div class="bjelke">Navigation</div><p>Ø🚲åæ</p><script>discard</script><p>Kyst</p>',
    }),
  });
  expect(output(await runToolContract(getDocumentTool, { document }))).toMatchObject({
    outline: { kind: 'legacy_text', guidance: expect.stringContaining('selector: "body"') },
    editorial_notes: ['Meddelelse'],
  });
  expect(calls.map(({ pathname }) => pathname)).toEqual([
    `${document}.json`,
    `${document}/xml`,
    `/api/document${document}`,
  ]);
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
  expect(first.editorial_notes).toEqual(['Meddelelse']);
  expect(calls).toHaveLength(3);
  const page = first.results?.[0];
  if (page?.kind !== 'legacy_text') throw new Error('Expected a legacy page.');
  expect(page.selector).toMatch(/^v1:[a-f0-9]{12}:body$/);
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
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
    [`${document}/xml`]: () =>
      lexDania(accession, `<DokumentIndhold><Linea><Char>${text}</Char></Linea></DokumentIndhold>`),
  });
  for (const [args, hint] of [
    [{ provisions: ['§ 1'] as string[], limit: 5 }, 'Remove limit to read the addresses'],
    [{ offset: 1 }, 'Omit offset to read the first page'],
    [{ selector: 'v1:invalid:body' }, 'topic provisions'],
  ] as const) {
    expectFailure(
      await runToolContract(getProvisionsTool, { document, ...args }),
      JsonRpcErrorCode.ValidationError,
      'invalid_provision_request',
      hint,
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
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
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
    parts: [{ label: '§ 8, stk. 1', characters: 12_001 }],
  });
  const paragraph = outline.parts.find(({ label }) => label === '§ 8, stk. 1');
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

describe('amending and commencement sections are main provisions', () => {
  beforeEach(() => invalidateSource());

  const amendingAct = '/eli/lta/2026/7651';
  const amendingActBody = `<DokumentIndhold>
  <Hymne><Exitus><Linea><Char>Folketinget har vedtaget følgende lov:</Char></Linea></Exitus></Hymne>
  <AendringCentreretParagraf localId="1"><Explicatus>§ 1</Explicatus>
    <Exitus><Linea><Char>I lov om øer foretages følgende ændringer:</Char></Linea></Exitus>
    <AendringsNummer><Explicatus>1.</Explicatus><Aendring><AendringDefinition><Linea><Char>§ 4 ophæves.</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
    <AendringsNummer><Explicatus>2.</Explicatus><Aendring><AendringDefinition><Linea><Char>I § 5 indsættes som nr. 3:</Char></Linea></AendringDefinition><AendringAktion><AendringNyTekst><Indentatio formaInd="Nummer"><Explicatus>3)</Explicatus><Exitus><Linea><Char>Citeret nummer</Char></Linea></Exitus></Indentatio></AendringNyTekst></AendringAktion></Aendring></AendringsNummer>
    <AendringsNummer><Explicatus>3.</Explicatus><Aendring><AendringDefinition><Linea><Char>§ 6 affattes således:</Char></Linea></AendringDefinition><AendringAktion><AendringNyTekst><Paragraf localId="6"><Explicatus>§ 6.</Explicatus><Stk><Exitus><Linea><Char>Ny sjette paragraf</Char></Linea></Exitus></Stk></Paragraf></AendringNyTekst></AendringAktion></Aendring></AendringsNummer>
  </AendringCentreretParagraf>
  <IkraftCentreretParagraf localId="2"><Explicatus>§ 2</Explicatus><Stk><Exitus><Linea><Char>Loven træder i kraft den 1. januar 2027.</Char></Linea></Exitus></Stk></IkraftCentreretParagraf>
  <IkraftCentreretParagraf localId="3"><Explicatus>§ 3</Explicatus><Stk><Exitus><Linea><Char>Loven gælder ikke for Færøerne.</Char></Linea></Exitus></Stk></IkraftCentreretParagraf>
</DokumentIndhold>`;

  it('reads every section of an amending act and addresses its numbered changes', async () => {
    publisher({
      [`${amendingAct}.json`]: eli(amendingAct, 'LOVC', {}, accession),
      [`/api/document${amendingAct}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${amendingAct}/xml`]: lexDania(accession, amendingActBody),
    });
    const result = getProvisionsTool.output.parse(
      output(
        await runToolContract(getProvisionsTool, {
          document: amendingAct,
          version: 'as_given',
          provisions: [
            '§ 1',
            '§ 2',
            '§ 3',
            '§ 2, stk. 1',
            '§ 1, nr. 3',
            '§ 1, nr. 2',
            '§ 1, nr. 4',
            '§ 1, stk. 1',
            '§ 6',
          ],
        }),
      ),
    );
    expect(result.results).toMatchObject([
      { kind: 'found', label: '§ 1', text: expect.stringContaining('I lov om øer foretages') },
      { kind: 'found', label: '§ 2', text: expect.stringContaining('træder i kraft') },
      { kind: 'found', label: '§ 3', text: expect.stringContaining('Færøerne') },
      { kind: 'found', label: '§ 2, stk. 1', text: 'Loven træder i kraft den 1. januar 2027.' },
      { kind: 'found', label: '§ 1, nr. 3', text: expect.stringContaining('§ 6 affattes således') },
      { kind: 'found', label: '§ 1, nr. 2', text: expect.stringContaining('I § 5 indsættes') },
      { kind: 'not_found', address: '§ 1, nr. 4' },
      { kind: 'not_found', address: '§ 1, stk. 1' },
      { kind: 'not_found', address: '§ 6' },
    ]);
    const change = result.results?.[4];
    if (change?.kind !== 'found') throw new Error('Expected the third change.');
    expect(change.text).toMatch(/^3\.\n/);
    expect(change.text).toContain('Ny sjette paragraf');
    expect(change.text).not.toMatch(/foretages|§ 4 ophæves|I § 5/);
  });

  it('outlines amending and top-level commencement sections like Paragraf', async () => {
    publisher({
      [`${amendingAct}.json`]: eli(amendingAct, 'LOVC', {}, accession),
      [`/api/document${amendingAct}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${amendingAct}/xml`]: lexDania(accession, amendingActBody),
    });
    const result = getDocumentTool.output.parse(
      output(
        await runToolContract(getDocumentTool, { document: amendingAct, outline: 'provisions' }),
      ),
    );
    expect(result).toMatchObject({
      total: 3,
      outline: {
        sections: [{ kind: 'DokumentIndhold', first_provision: '§ 1', last_provision: '§ 3' }],
        provisions: [
          { label: '§ 1', headings: [], paragraph_count: 0 },
          { label: '§ 2', headings: [], paragraph_count: 1 },
          { label: '§ 3', headings: [], paragraph_count: 1 },
        ],
        commencement: [{ label: '§ 2' }, { label: '§ 3' }],
      },
    });
  });

  it('lists the amending sections of an act in source order beside its Paragraf', async () => {
    const document = '/eli/lta/2025/6961';
    publisher({
      [`${document}.json`]: eli(document, 'LOVH', {}, accession),
      [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${document}/xml`]: lexDania(
        accession,
        `<DokumentIndhold>
  <Kapitel localId="12"><Explicatus>Kapitel 12</Explicatus><Rubrica><Linea>Ændringer i anden lovgivning</Linea></Rubrica>
    <ParagrafGruppe>
      <Paragraf localId="35"><Explicatus>§ 35.</Explicatus><Stk><Exitus><Linea><Char>Loven træder i kraft den 1. juli 2025.</Char></Linea></Exitus></Stk></Paragraf>
      <AendringCentreretParagraf localId="36"><Explicatus>§ 36</Explicatus><Exitus><Linea><Char>I skatteloven foretages følgende ændring:</Char></Linea></Exitus>
        <AendringsNummer><Explicatus>1.</Explicatus><Aendring><AendringDefinition><Linea><Char>§ 2 ophæves.</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
      </AendringCentreretParagraf>
      <AendringCentreretParagraf localId="37"><Explicatus>§ 37</Explicatus><Exitus><Linea><Char>I tolloven ophæves § 9.</Char></Linea></Exitus></AendringCentreretParagraf>
      <Paragraf localId="38"><Explicatus>§ 38.</Explicatus><Stk><Exitus><Linea><Char>Overgangsregel</Char></Linea></Exitus></Stk>
        <Stk><Explicatus>Stk. 2.</Explicatus><Exitus><Index><Indentatio formaInd="Nummer"><Explicatus>1)</Explicatus><Exitus><Linea><Char>Første undtagelse</Char></Linea></Exitus></Indentatio></Index></Exitus></Stk>
      </Paragraf>
      <Paragraf localId="39"><Explicatus>§ 39.</Explicatus>
        <Stk><Exitus><Linea><Char>I momsloven foretages følgende ændringer:</Char></Linea></Exitus>
          <AendringsNummer><Explicatus>1.</Explicatus><Aendring><AendringDefinition><Linea><Char>§ 3 ophæves.</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
          <AendringsNummer><Explicatus>2.</Explicatus><Aendring><AendringDefinition><Linea><Char>§ 4 ophæves.</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
        </Stk>
        <Stk><Explicatus>Stk. 2.</Explicatus><Exitus><Linea><Char>I afgiftsloven foretages følgende ændring:</Char></Linea></Exitus>
          <AendringsNummer><Explicatus>1.</Explicatus><Aendring><AendringDefinition><Linea><Char>§ 7 ophæves.</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
        </Stk>
      </Paragraf>
    </ParagrafGruppe>
  </Kapitel>
</DokumentIndhold>`,
      ),
    });
    const outline = getDocumentTool.output.parse(
      output(await runToolContract(getDocumentTool, { document, outline: 'provisions' })),
    );
    const heading = ['Kapitel 12 Ændringer i anden lovgivning'];
    expect(outline).toMatchObject({
      total: 5,
      outline: {
        sections: [{ label: 'Kapitel 12', first_provision: '§ 35.', last_provision: '§ 39.' }],
        provisions: [
          { label: '§ 35.', headings: heading },
          { label: '§ 36', headings: heading },
          { label: '§ 37', headings: heading },
          { label: '§ 38.', headings: heading },
          { label: '§ 39.', headings: heading },
        ],
      },
    });
    expect(
      output(
        await runToolContract(getProvisionsTool, {
          document,
          version: 'as_given',
          provisions: [
            '§ 36',
            '§ 37',
            '§ 36, nr. 1',
            '§ 38, stk. 2, nr. 1',
            '§ 38, nr. 1',
            '§ 39, nr. 2',
            '§ 39, stk. 2, nr. 1',
            '§ 39, stk. 2, nr. 2',
          ],
        }),
      ),
    ).toMatchObject({
      results: [
        { kind: 'found', headings: heading, text: expect.stringContaining('I skatteloven') },
        { kind: 'found', text: expect.stringContaining('I tolloven ophæves § 9.') },
        { kind: 'found', label: '§ 36, nr. 1', text: expect.stringContaining('§ 2 ophæves.') },
        { kind: 'found', text: expect.stringContaining('Første undtagelse') },
        { kind: 'not_found', address: '§ 38, nr. 1' },
        { kind: 'found', label: '§ 39, nr. 2', text: '2.\n§ 4 ophæves.' },
        { kind: 'found', label: '§ 39, stk. 2, nr. 1', text: '1.\n§ 7 ophæves.' },
        { kind: 'not_found', address: '§ 39, stk. 2, nr. 2' },
      ],
    });
  });

  it('keeps commencement sections inside an Ikraft block out of § addresses', async () => {
    const document = '/eli/lta/2025/12981';
    publisher({
      [`${document}.json`]: eli(document, 'LBKH', {}, accession),
      [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${document}/xml`]: lexDania(
        accession,
        `<DokumentIndhold>
  <Kapitel localId="1"><Explicatus>Kapitel 1</Explicatus><ParagrafGruppe>
    <Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Exitus><Linea><Char>Første hovedregel</Char></Linea></Exitus></Stk></Paragraf>
    <Paragraf localId="2"><Explicatus>§ 2.</Explicatus><Stk><Exitus><Linea><Char>Anden hovedregel</Char></Linea></Exitus></Stk></Paragraf>
  </ParagrafGruppe></Kapitel>
  <Ikraft><Exitus><Linea><Char>Lov nr. 10 af 1. januar 2020 indeholder følgende ikrafttrædelsesbestemmelse:</Char></Linea></Exitus>
    <IkraftCentreretParagraf localId="2"><Explicatus>§ 2</Explicatus><Stk><Exitus><Linea><Char>Historisk ikrafttræden</Char></Linea></Exitus></Stk></IkraftCentreretParagraf>
  </Ikraft>
</DokumentIndhold>`,
      ),
    });
    const addressed = output(
      await runToolContract(getProvisionsTool, {
        document,
        version: 'as_given',
        provisions: ['§ 2', '§ 2, stk. 1'],
      }),
    );
    expect(addressed).toMatchObject({
      results: [
        { kind: 'found', label: '§ 2', text: '§ 2.\nAnden hovedregel' },
        { kind: 'found', label: '§ 2, stk. 1', text: 'Anden hovedregel' },
      ],
    });
    const outline = getDocumentTool.output.parse(
      output(await runToolContract(getDocumentTool, { document, outline: 'provisions' })),
    );
    expect(outline).toMatchObject({
      total: 2,
      outline: { provisions: [{ label: '§ 1.' }, { label: '§ 2.' }] },
    });
    if (outline.outline?.kind !== 'lex_dania') throw new Error('Expected LexDania.');
    const [block, ...others] = outline.outline.commencement;
    expect(others).toEqual([]);
    if (!block) throw new Error('Expected the Ikraft block as commencement.');
    expect(block.selector).toMatch(/^v1:[a-f0-9]{12}:body\./);
    expect(
      output(
        await runToolContract(getProvisionsTool, {
          document,
          version: 'as_given',
          selector: block.selector,
        }),
      ),
    ).toMatchObject({
      results: [{ kind: 'text', text: expect.stringContaining('Historisk ikrafttræden') }],
    });
  });
});

describe('a bill outline lists its remarks beside its provisions', () => {
  beforeEach(() => invalidateSource());

  const remarks = `<Bemaerkninger><Rubrica>Bemærkninger til lovforslaget</Rubrica>
  <BemaerkningIndhold>
    <TekstGruppe><Rubrica>Almindelige bemærkninger</Rubrica><Exitus><Linea><Char>Forslaget samler reglerne om øer.</Char></Linea></Exitus></TekstGruppe>
    <TekstGruppe><Exitus><Linea><Char>Afsnit uden overskrift</Char></Linea></Exitus></TekstGruppe>
    <TekstGruppe><Rubrica>Bemærkninger til lovforslagets enkelte bestemmelser</Rubrica><Exitus><Linea><Char>Til § 1. Bestemmelsen ophæver øreglen.</Char></Linea></Exitus></TekstGruppe>
  </BemaerkningIndhold>
  <BilagTilBemaerkninger><Explicatus>Bilag 1</Explicatus><Rubrica>Lovforslaget sammenholdt med gældende lov</Rubrica>
    <BilagIndhold><TekstGruppe><Exitus><Linea><Char>Sammenligning</Char></Linea></Exitus></TekstGruppe></BilagIndhold>
  </BilagTilBemaerkninger>
</Bemaerkninger>`;
  const remarkRows = [
    {
      kind: 'Bemaerkninger',
      label: 'Bemærkninger til lovforslaget',
      title: 'Bemærkninger til lovforslaget',
    },
    {
      kind: 'TekstGruppe',
      label: 'Almindelige bemærkninger',
      title: 'Almindelige bemærkninger',
    },
    { kind: 'TekstGruppe', label: 'TekstGruppe' },
    {
      kind: 'TekstGruppe',
      label: 'Bemærkninger til lovforslagets enkelte bestemmelser',
      title: 'Bemærkninger til lovforslagets enkelte bestemmelser',
    },
  ];

  async function sections(document: string, code: string, body: string) {
    publisher({
      [`${document}.json`]: eli(document, code, {}, accession),
      [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${document}/xml`]: lexDania(accession, body),
    });
    const { outline } = getDocumentTool.output.parse(
      output(await runToolContract(getDocumentTool, { document })),
    );
    if (outline?.kind !== 'lex_dania' || !outline.sections) throw new Error('Expected sections.');
    return outline.sections;
  }

  async function readSelector(document: string, selector: string) {
    const { results } = getProvisionsTool.output.parse(
      output(await runToolContract(getProvisionsTool, { document, version: 'as_given', selector })),
    );
    const result = results?.[0];
    if (result?.kind !== 'text') throw new Error('Expected a text page.');
    return result.text;
  }

  it('keeps the remarks and their parts of an amending bill readable by selector', async () => {
    const document = '/eli/ft/202612L01111';
    const rows = await sections(
      document,
      'LSFL',
      `<DokumentIndhold>
  <AendringCentreretParagraf localId="1"><Explicatus>§ 1</Explicatus>
    <Exitus><Linea><Char>I lov om øer foretages følgende ændring:</Char></Linea></Exitus>
    <AendringsNummer><Explicatus>1.</Explicatus><Aendring><AendringDefinition><Linea><Char>§ 4 ophæves.</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
  </AendringCentreretParagraf>
  <IkraftCentreretParagraf localId="2"><Explicatus>§ 2</Explicatus><Stk><Exitus><Linea><Char>Loven træder i kraft den 1. juli 2027.</Char></Linea></Exitus></Stk></IkraftCentreretParagraf>
</DokumentIndhold>${remarks}`,
    );
    expect(
      rows.map(({ kind, label, title, first_provision, last_provision }) => ({
        kind,
        label,
        ...(title && { title }),
        ...(first_provision && { first_provision }),
        ...(last_provision && { last_provision }),
      })),
    ).toEqual([
      {
        kind: 'DokumentIndhold',
        label: 'DokumentIndhold',
        first_provision: '§ 1',
        last_provision: '§ 2',
      },
      ...remarkRows,
    ]);
    const [, block, general, untitled, specific] = rows;
    if (!block || !general || !untitled || !specific) throw new Error('Expected the remark rows.');
    expect(await readSelector(document, untitled.selector)).toBe('Afsnit uden overskrift');
    const blockText = await readSelector(document, block.selector);
    expect(blockText).toContain('Afsnit uden overskrift');
    expect(blockText).toContain('Sammenligning');
    expect(blockText).not.toContain('§ 4 ophæves.');
    expect(await readSelector(document, general.selector)).toBe(
      'Almindelige bemærkninger\nForslaget samler reglerne om øer.',
    );
    expect(await readSelector(document, specific.selector)).toContain(
      'Til § 1. Bestemmelsen ophæver øreglen.',
    );
  });

  it('adds the remarks rows after the headings of a bill with Paragraf sections', async () => {
    const document = '/eli/ft/202612L01112';
    const rows = await sections(
      document,
      'LSFL',
      `<DokumentIndhold>
  <Kapitel localId="1"><Explicatus>Kapitel 1</Explicatus><Rubrica><Linea>Formål</Linea></Rubrica>
    <Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Exitus><Linea><Char>Loven fremmer øerne.</Char></Linea></Exitus></Stk></Paragraf>
  </Kapitel>
  <Kapitel localId="2"><Explicatus>Kapitel 2</Explicatus><Rubrica><Linea>Ikrafttræden</Linea></Rubrica>
    <Paragraf localId="2"><Explicatus>§ 2.</Explicatus><Stk><Exitus><Linea><Char>Loven træder i kraft den 1. juli 2027.</Char></Linea></Exitus></Stk></Paragraf>
  </Kapitel>
</DokumentIndhold>${remarks}`,
    );
    expect(rows.map(({ kind, label }) => [kind, label])).toEqual([
      ['Kapitel', 'Kapitel 1'],
      ['Kapitel', 'Kapitel 2'],
      ...remarkRows.map(({ kind, label }) => [kind, label]),
    ]);
    const general = rows[3];
    if (!general) throw new Error('Expected the general remarks row.');
    expect(await readSelector(document, general.selector)).toContain(
      'Forslaget samler reglerne om øer.',
    );
  });

  it('lists only the headings of a law with a titled text group and no remarks', async () => {
    const rows = await sections(
      '/eli/lta/2026/7652',
      'LOVH',
      `<DokumentIndhold>
  <Kapitel localId="1"><Explicatus>Kapitel 1</Explicatus><Rubrica><Linea>Formål</Linea></Rubrica>
    <Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Exitus><Linea><Char>Loven fremmer øerne.</Char></Linea></Exitus></Stk></Paragraf>
  </Kapitel>
  <TekstGruppe><Rubrica>Overgangsregler</Rubrica><Exitus><Linea><Char>Ældre regler gælder fortsat.</Char></Linea></Exitus></TekstGruppe>
</DokumentIndhold>`,
    );
    expect(
      rows.map(({ kind, label, first_provision, last_provision }) => [
        kind,
        label,
        first_provision,
        last_provision,
      ]),
    ).toEqual([['Kapitel', 'Kapitel 1', '§ 1.', '§ 1.']]);
  });
});

describe('oversized address outlines list addressable parts', () => {
  beforeEach(() => invalidateSource());

  const fill = (count: number) => 'ø'.repeat(count);
  const chapterBody = `<DokumentIndhold>
  <Kapitel localId="1"><Explicatus>Kapitel 1</Explicatus><Rubrica><Linea>Indrejse</Linea></Rubrica>
    <ParagrafGruppe>
      <Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Exitus><Linea><Char>Første regel</Char></Linea></Exitus></Stk></Paragraf>
      <Paragraf localId="1a"><Explicatus>§ 1 a.</Explicatus><Stk><Exitus><Linea><Char>Indsat regel</Char></Linea></Exitus></Stk></Paragraf>
    </ParagrafGruppe>
    <ParagrafGruppe><Rubrica><Linea>Indrejseforbud</Linea></Rubrica>
      <Paragraf localId="2"><Explicatus>§ 2.</Explicatus>
        <Stk><Exitus><Linea><Char>${fill(7_000)}</Char></Linea></Exitus></Stk>
        <Stk><Explicatus>Stk. 2.</Explicatus><Exitus><Linea><Char>${fill(6_000)}</Char></Linea></Exitus></Stk>
        <Stk><Explicatus>Stk. 3.</Explicatus><Exitus><Linea><Char>Sidste stykke</Char></Linea></Exitus></Stk>
      </Paragraf>
      <AendringCentreretParagraf localId="3"><Explicatus>§ 3</Explicatus><Exitus><Linea><Char>I lov om øer foretages følgende ændringer:</Char></Linea></Exitus>
        <AendringsNummer><Explicatus>1.</Explicatus><Aendring><AendringDefinition><Linea><Char>${fill(6_500)}</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
        <AendringsNummer><Explicatus>2.</Explicatus><Aendring><AendringDefinition><Linea><Char>${fill(6_500)}</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
        <AendringsNummer><Explicatus>3.</Explicatus><Aendring><AendringDefinition><Linea><Char>§ 9 ophæves.</Char></Linea></AendringDefinition></Aendring></AendringsNummer>
      </AendringCentreretParagraf>
    </ParagrafGruppe>
  </Kapitel>
  <Kapitel localId="2"><Explicatus>Kapitel 2</Explicatus><Rubrica><Linea>Skemaer</Linea></Rubrica>
    <ParagrafGruppe><Stk><Exitus><Linea><Char>${fill(12_001)}</Char></Linea></Exitus></Stk></ParagrafGruppe>
  </Kapitel>
  <Bilag localId="1"><Explicatus>Bilag 1</Explicatus><Rubrica><Linea>Skema</Linea></Rubrica>
    <BilagIndhold><TekstGruppe><Exitus><Linea><Char>${fill(12_001)}</Char></Linea></Exitus></TekstGruppe></BilagIndhold>
  </Bilag>
</DokumentIndhold>`;

  it('labels each part with the address that reads it back', async () => {
    const document = '/eli/lta/2026/9531';
    publisher({
      [`${document}.json`]: eli(document, 'LBKH', {}, accession),
      [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${document}/xml`]: lexDania(accession, chapterBody),
    });
    const read = async (provisions: string[]) =>
      getProvisionsTool.output.parse(
        output(
          await runToolContract(getProvisionsTool, { document, version: 'as_given', provisions }),
        ),
      ).results ?? [];
    const outlines = await read(['Kapitel 1', '§ 2', '§ 3', 'Bilag 1', 'Kapitel 2']);
    const labels = outlines.map((result) =>
      result.kind === 'outline' ? result.parts.map(({ label }) => label) : result.kind,
    );
    expect(labels).toEqual([
      ['§ 1', '§ 1 a', '§ 2', '§ 3'],
      ['§ 2, stk. 1', '§ 2, stk. 2', '§ 2, stk. 3'],
      ['§ 3, nr. 1', '§ 3, nr. 2', '§ 3, nr. 3'],
      ['BilagIndhold'],
      ['ParagrafGruppe'],
    ]);
    expect(outlines[0]).toMatchObject({ label: 'Kapitel 1', title: 'Indrejse' });

    const parts = outlines.slice(0, 3).flatMap((result) => {
      if (result.kind !== 'outline') throw new Error('Expected an outline.');
      return result.parts;
    });
    const readBack = await read(parts.map(({ label }) => label));
    expect(readBack.map(({ kind }) => kind)).toEqual([
      'found',
      'found',
      'outline',
      'outline',
      ...Array.from({ length: 6 }, () => 'found'),
    ]);
    for (const [index, result] of readBack.entries()) {
      const part = parts[index];
      if (!part) throw new Error('Expected one result per part.');
      expect(part.selector).toMatch(/^v1:[a-f0-9]{12}:body\./);
      if (result.kind === 'outline') {
        expect(result.selector).toBe(part.selector);
        continue;
      }
      if (result.kind !== 'found') throw new Error(`Expected ${part.label} to be found.`);
      expect(result.label).toBe(part.label);
      expect([...result.text]).toHaveLength(part.characters);
      expect(
        output(
          await runToolContract(getProvisionsTool, {
            document,
            version: 'as_given',
            selector: part.selector,
          }),
        ),
      ).toMatchObject({ results: [{ kind: 'text', text: result.text }] });
    }
  });

  it('keeps the size boundary and duplicate-address candidates unchanged', async () => {
    const document = '/eli/lta/2026/9532';
    publisher({
      [`${document}.json`]: eli(document, 'LBKH', {}, accession),
      [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${document}/xml`]: lexDania(
        accession,
        `<DokumentIndhold>
  <Afsnit><Explicatus>Afsnit I</Explicatus><Kapitel localId="1"><Explicatus>Kapitel 1</Explicatus><ParagrafGruppe>
    <Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Exitus><Linea><Char>${fill(11_995)}</Char></Linea></Exitus></Stk></Paragraf>
  </ParagrafGruppe></Kapitel></Afsnit>
  <Afsnit><Explicatus>Afsnit II</Explicatus><Kapitel localId="1"><Explicatus>Kapitel 1</Explicatus><ParagrafGruppe>
    <Paragraf localId="2"><Explicatus>§ 2.</Explicatus><Stk><Exitus><Linea><Char>${fill(11_996)}</Char></Linea></Exitus></Stk></Paragraf>
  </ParagrafGruppe></Kapitel></Afsnit>
</DokumentIndhold>`,
      ),
    });
    const result = getProvisionsTool.output.parse(
      output(
        await runToolContract(getProvisionsTool, {
          document,
          version: 'as_given',
          provisions: ['§ 1', '§ 2', 'Kapitel 1'],
        }),
      ),
    );
    expect(result.results).toMatchObject([
      { kind: 'found', label: '§ 1', text: `§ 1.\n${fill(11_995)}` },
      { kind: 'outline', label: '§ 2', characters: 12_001, parts: [{ label: '§ 2, stk. 1' }] },
      {
        kind: 'outline',
        label: 'Kapitel 1',
        parts: [{ label: 'Afsnit I / Kapitel 1' }, { label: 'Afsnit II / Kapitel 1' }],
      },
    ]);
  });
});

describe('printed sections and subsections', () => {
  const args = { document: modern, version: 'as_given' } as const;
  const read = async (provisions: string[]) =>
    getProvisionsTool.output.parse(
      output(await runToolContract(getProvisionsTool, { ...args, provisions })),
    );
  beforeEach(() => {
    invalidateSource();
    publisher({
      [`${modern}.json`]: eli(modern, 'LBKH', {}, accession),
      [`/api/document${modern}`]: websiteDocument(accession, { editorialNotes: [] }),
      [`${modern}/xml`]: lexDania(
        accession,
        `<DokumentIndhold>
        <Kapitel localId="4"><Explicatus>Kapitel 4</Explicatus>
          <Paragraf localId="31D,"><Explicatus>§ 31 D,</Explicatus>
            <Stk><Linea>${'x'.repeat(11999)}</Linea></Stk>
            <Stk><Explicatus>Stk.&#160;2-5.</Explicatus><Linea>(Ophævet)</Linea></Stk>
            <Stk><Explicatus>Stk. 6</Explicatus><Index>
              <Indentatio formaInd="Nummer"><Explicatus>1)</Explicatus><Index>
                <Indentatio formaInd="Litra"><Explicatus>b)</Explicatus><Linea>Regel.</Linea></Indentatio>
              </Index></Indentatio>
            </Index></Stk>
            <Stk><Explicatus>Stk. 7 og 9.</Explicatus><Linea>Par</Linea></Stk>
            <Stk><Explicatus>Stk. 10.-11.</Explicatus><Linea>Interval</Linea></Stk>
          </Paragraf>
          <Paragraf localId="36–40"><Explicatus>§§ 36–40.</Explicatus><Stk><Linea>Gruppe</Linea></Stk></Paragraf>
          <Paragraf localId="15cog15e"><Explicatus>§§ 15 c og 15 e.</Explicatus><Stk><Linea>To</Linea></Stk></Paragraf>
        </Kapitel>
        <Paragraf localId="42"><Explicatus>§ 42.</Explicatus>
          <Stk><Explicatus>Stk. 3.</Explicatus><Linea>A</Linea></Stk>
          <Stk><Linea>B</Linea></Stk>
          <Stk><Explicatus>Stk. 3.</Explicatus><Linea>C</Linea></Stk>
        </Paragraf>
      </DokumentIndhold>`,
      ),
    });
  });

  it('never infers a number from a later unlabelled block', async () => {
    expect((await read(['§ 42, stk. 2'])).results).toMatchObject([{ kind: 'not_found' }]);
  });

  it('addresses each printed block once and preserves gaps and ambiguity', async () => {
    const result = await read([
      '§ 31 D,',
      ...[4, 6, 7, 8, 9, 11].map((n) => `§ 31 d, stk. ${n}`),
      '§ 42, stk. 1',
      '§ 42, stk. 2',
      '§ 42, stk. 3',
    ]);
    expect(result.results).toMatchObject([
      { kind: 'outline', parts: [1, 2, 6, 7, 10].map((n) => ({ label: `§ 31 d, stk. ${n}` })) },
      { kind: 'found', label: 'Stk.\u00a02-5.', text: 'Stk.\u00a02-5.\n(Ophævet)' },
      { kind: 'found', label: '§ 31 d, stk. 6', text: expect.stringContaining('Regel.') },
      { kind: 'found', label: 'Stk. 7 og 9.' },
      { kind: 'not_found' },
      { kind: 'found', label: 'Stk. 7 og 9.' },
      { kind: 'found', label: 'Stk. 10.-11.' },
      { kind: 'not_found' },
      { kind: 'not_found' },
      { kind: 'outline', parts: [{ label: 'Stk. 3.' }, { label: 'Stk. 3.' }] },
    ]);
    for (const outline of [result.results?.[0], result.results?.[9]]) {
      if (outline?.kind !== 'outline') throw new Error('Expected outline.');
      for (const { selector, label } of outline.parts) {
        expect(selector).toMatch(/^v1:[a-f0-9]{12}:body\./);
        const page = getProvisionsTool.output.parse(
          output(await runToolContract(getProvisionsTool, { ...args, selector })),
        ).results?.[0];
        if (page?.kind !== 'text') throw new Error('Expected text.');
        if (label.startsWith('§'))
          expect((await read([label])).results).toMatchObject([{ kind: 'found', text: page.text }]);
      }
    }
  });

  it('reads grouped labels copied from oversized chapters and only the named members of a pair', async () => {
    const chapter = (await read(['Kapitel 4'])).results?.[0];
    if (chapter?.kind !== 'outline') throw new Error('Expected chapter outline.');
    const labels = chapter.parts.map((part) => part.label);
    expect(labels).toEqual(['§ 31 d', '§§ 36-40', '§§ 15 c og 15 e']);
    expect((await read([...labels, '§ 38', '§ 15 c', '§ 15 d', '§ 15 e'])).results).toMatchObject([
      { kind: 'outline' },
      { label: '§§ 36–40.' },
      { label: '§§ 15 c og 15 e.' },
      { label: '§§ 36–40.' },
      { label: '§§ 15 c og 15 e.' },
      { kind: 'not_found' },
      { label: '§§ 15 c og 15 e.' },
    ]);
  });

  it('keeps a sentence qualifier in the request but reads and labels the containing unit', async () => {
    const plain = [
      '§ 31 d',
      '§ 31 d, stk. 6',
      '§ 31 d, stk. 6, nr. 1',
      '§ 31 d, stk. 6, nr. 1, litra b',
    ];
    const qualified = plain.map(
      (address, i) => `${address}, ${['2. pkt.', '2. punktum', '1. og 2. pkt.', '1.-3. pkt.'][i]}`,
    );
    const control = await read(plain);
    const actual = await read(qualified);
    expect(actual.results).toEqual(
      control.results?.map((row, i) => ({ ...row, address: qualified[i] })),
    );
    for (const address of qualified) expect(actual.notices?.join(' ')).toContain(address);
    expect(actual.notices?.join(' ')).toMatch(/whole|entire/i);
    expect(control.notices?.join(' ')).not.toMatch(/sentence/i);
  });
});

describe('argument refusals name the conflicting arguments', () => {
  const modernDocument = '/eli/lta/2024/881';
  const legacyDocument = '/eli/lta/1999/882';
  const legacyAccession = 'B19990088205';
  /** Both surfaces carry the message and the combination's hint; `content[]` code-spans literals. */
  function refusal(
    result: Awaited<ReturnType<typeof runToolContract>>,
    reason: string,
    message: string,
    hint: string,
    renderedHint = hint,
  ) {
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        message,
        data: { reason, recovery: { hint } },
      },
    });
    const text = rendered(result).join('\n');
    expect(text).toContain(`Error: ${message}\n\nRecovery: ${renderedHint}\n\n(reason ${reason}`);
  }

  it('names the selector arguments sent with provisions before any upstream request', async () => {
    const calls = publisher({});
    for (const [args, names] of [
      [{ limit: 3000 }, 'limit'],
      [{ offset: 0 }, 'offset'],
      [{ selector: 'body' }, 'selector'],
      [{ offset: 0, limit: 5 }, 'offset and limit'],
      [{ selector: pinned, offset: 10, limit: 5 }, 'selector, offset, and limit'],
    ] as const) {
      refusal(
        await runToolContract(getProvisionsTool, {
          document: modernDocument,
          provisions: ['§ 1'],
          ...args,
        }),
        'invalid_provision_request',
        `The provisions argument cannot be combined with ${names}.`,
        `Remove ${names} to read the addresses in provisions, or omit provisions to read a selector page.`,
      );
    }
    expect(calls).toEqual([]);
  });

  it('names offset on an unpinned body read and routes to the returned selector', async () => {
    const calls = publisher({});
    for (const args of [
      { offset: 500 },
      { selector: 'body', offset: 500 },
      { selector: '  ', offset: 10 },
    ]) {
      const result = await runToolContract(getProvisionsTool, {
        document: modernDocument,
        ...args,
      });
      refusal(
        result,
        'invalid_provision_request',
        'The offset argument needs the versioned selector from an earlier page.',
        'Omit offset to read the first page, then send its results[0].selector as selector and page.next_offset as offset, with the canonical ELI as document and version as_given.',
        'Omit offset to read the first page, then send its `results[0].selector` as selector and `page.next_offset` as offset, with the canonical ELI as document and version as_given.',
      );
      expect(rendered(result).join('\n')).not.toContain('dklaw_list_reference');
    }
    expect(calls).toEqual([]);
  });

  it('keeps the declared recovery for malformed selectors', async () => {
    const calls = publisher({});
    for (const selector of ['v1:abc:body', 'Kapitel 3']) {
      refusal(
        await runToolContract(getProvisionsTool, { document: modernDocument, selector }),
        'invalid_provision_request',
        'Invalid document text selector.',
        'Use dklaw_list_reference with topic provisions or copy a selector from dklaw_get_document. Use outline provisions there to page exact provision selectors.',
      );
    }
    expect(calls).toEqual([]);
  });

  it('marks paging arguments as selector or find mode only and distinguishes their units', () => {
    const { offset, limit } = getProvisionsTool.input.shape;
    for (const field of [offset, limit])
      expect(field.description).toMatch(
        /^Selector or find mode only\. .*matching parts.*Unicode code points/i,
      );
  });

  it('names provision-mode arguments sent with the section outline before any upstream request', async () => {
    const calls = publisher({});
    for (const [args, names] of [
      [{ offset: 0 }, 'offset'],
      [{ outline: 'sections', limit: 100 }, 'limit'],
      [{ section_selector: pinned }, 'section_selector'],
      [{ outline: 'sections', offset: 0, limit: 1 }, 'offset and limit'],
      [
        { outline: 'sections', section_selector: 'Kapitel 1', offset: 0, limit: 1 },
        'section_selector, offset, and limit',
      ],
    ] as const) {
      refusal(
        await runToolContract(getDocumentTool, { document: modernDocument, ...args }),
        'invalid_outline_request',
        `Only outline: "provisions" accepts ${names}; this call requested outline: "sections".`,
        `Send outline: "provisions" to page provision rows with ${names}, or remove ${names} to keep outline: "sections".`,
      );
    }
    expect(calls).toEqual([]);
  });

  it('routes a section selector on legacy text to the body selector', async () => {
    const calls = publisher({
      [`${legacyDocument}.json`]: eli(legacyDocument, 'BEKH', {}, legacyAccession),
      [`${legacyDocument}/xml`]: lexDania(legacyAccession),
    });
    const result = await runToolContract(getDocumentTool, {
      document: legacyDocument,
      outline: 'provisions',
      section_selector: pinned,
    });
    refusal(
      result,
      'invalid_outline_request',
      'The section_selector argument does not apply to legacy text, which has no sections.',
      'Remove section_selector, and read the legacy text with dklaw_get_provisions and selector: "body".',
    );
    expect(rendered(result).join('\n')).not.toContain('outline.sections');
    expect(calls.map(({ pathname }) => pathname)).toEqual([
      `${legacyDocument}.json`,
      `${legacyDocument}/xml`,
    ]);
  });
});

describe('outline none omits the outline and keeps every other field', () => {
  const modernDocument = '/eli/lta/2024/883';
  const legacyDocument = '/eli/lta/1999/884';
  const legacyAccession = 'B19990088405';
  const none = {
    kind: 'none',
    guidance:
      'Request outline: "sections" for section selectors or outline: "provisions" for provision rows.',
  };

  it('returns the default result with a none outline and no page fields', async () => {
    const calls = publisher({
      [`${modernDocument}.json`]: eli(
        modernDocument,
        'LBKH',
        { changed_by: [amendment] },
        accession,
      ),
      [`${modernDocument}/xml`]: lexDania(accession, nestedBody),
      '/api/document/241483/references/1': Response.json({
        documentId: 241483,
        referenceGroups: [],
        documentLinkGroups: [],
        euReferenceGroups: [],
      }),
      [`/api/document${modernDocument}`]: websiteDocument(accession, {
        editorialNotes: [],
        caseHistoryReferenceGroup: [
          {
            heading: 'Lovforslag',
            references: [{ shortName: 'L 1', title: 'Forslag', presentationName: 'Fremsættelse' }],
          },
        ],
      }),
    });
    const { outline: omittedOutline, ...omitted } = getDocumentTool.output.parse(
      output(await runToolContract(getDocumentTool, { document: modernDocument, outline: 'none' })),
    );
    expect(omittedOutline).toEqual(none);
    for (const field of ['offset', 'limit', 'total', 'next_offset'])
      expect(omitted).not.toHaveProperty(field);
    const { outline: sectionsOutline, ...sections } = getDocumentTool.output.parse(
      output(await runToolContract(getDocumentTool, { document: modernDocument })),
    );
    expect(sectionsOutline).toMatchObject({ kind: 'lex_dania', sections: expect.any(Array) });
    expect(omitted).toEqual(sections);
    expect(omitted).toMatchObject({
      pending_amendments: [{ eli_path: amendment }],
      relation_counts: [{ relation: 'changed_by', count: 1 }],
    });

    expect(
      output(
        await runToolContract(getDocumentTool, {
          document: modernDocument,
          outline: 'none',
          include: ['bill_history'],
        }),
      ),
    ).toMatchObject({
      outline: none,
      bill_history: { coverage: 'exact', groups: [{ heading: 'Lovforslag' }] },
    });
    expect(calls.map(({ pathname }) => pathname)).toEqual([
      `${modernDocument}.json`,
      `${modernDocument}/xml`,
      `/api/document${modernDocument}`,
      '/api/document/241483/references/1',
    ]);
  });

  it('returns a none outline for legacy text without reading the body', async () => {
    const calls = publisher({
      [`${legacyDocument}.json`]: eli(legacyDocument, 'BEKH', {}, legacyAccession),
      [`${legacyDocument}/xml`]: lexDania(legacyAccession),
      [`/api/document${legacyDocument}`]: websiteDocument(legacyAccession, {
        editorialNotes: ['Legacy note'],
      }),
    });
    expect(
      output(await runToolContract(getDocumentTool, { document: legacyDocument, outline: 'none' })),
    ).toMatchObject({ found: true, outline: none, editorial_notes: ['Legacy note'] });
    expect(calls.map(({ pathname }) => pathname)).toEqual([
      `${legacyDocument}.json`,
      `${legacyDocument}/xml`,
      `/api/document${legacyDocument}`,
    ]);
  });

  it('refuses provision-mode arguments with outline none before any upstream request', async () => {
    const calls = publisher({});
    for (const [args, names] of [
      [{ offset: 0 }, 'offset'],
      [{ limit: 5 }, 'limit'],
      [{ section_selector: 'Kapitel 1' }, 'section_selector'],
      [{ section_selector: pinned, offset: 3, limit: 5 }, 'section_selector, offset, and limit'],
    ] as const) {
      const result = await runToolContract(getDocumentTool, {
        document: modernDocument,
        outline: 'none',
        ...args,
      });
      expectFailure(
        result,
        JsonRpcErrorCode.ValidationError,
        'invalid_outline_request',
        `Send outline: "provisions" to page provision rows with ${names}, or remove ${names} to keep outline: "none".`,
      );
      expect(result.structuredContent).toMatchObject({
        error: {
          message: `Only outline: "provisions" accepts ${names}; this call requested outline: "none".`,
        },
      });
    }
    expect(calls).toEqual([]);
  });

  it('describes the none mode and the provision-only arguments', () => {
    const shape = getDocumentTool.input.shape;
    expect(shape.outline.unwrap().options).toEqual(['sections', 'provisions', 'none']);
    expect(shape.outline.description).toContain('none');
    for (const field of [shape.section_selector, shape.offset, shape.limit])
      expect(field.description).toMatch(/^Provision mode only\. /);
  });
});

describe('outline labels resolve as provision addresses', () => {
  const labelledDocument = '/eli/lta/2024/871';
  const nbsp = String.fromCodePoint(0xa0);
  const repealed = '<Stk><Exitus><Linea><Char>(Ophævet)</Char></Linea></Exitus></Stk>';
  const labelledBody = `<DokumentIndhold>
  <Kapitel localId="3a"><Explicatus>Kapitel 3 a</Explicatus>
    <Paragraf localId="21b"><Explicatus>§ 21 b.</Explicatus><Stk><Exitus><Linea><Char>Ophold efter aftale</Char></Linea></Exitus></Stk></Paragraf>
  </Kapitel>
  <Kapitel localId="9b"><Explicatus>Kapitel 9${nbsp}b</Explicatus>
    <Paragraf localId="62æ"><Explicatus>§${nbsp}62${nbsp}æ.</Explicatus><Stk><Exitus><Linea><Char>Sidste bogstav</Char></Linea></Exitus></Stk></Paragraf>
    <Paragraf localId="166-167"><Explicatus>§§ 166-167.</Explicatus>${repealed}</Paragraf>
    <Paragraf localId="745-745b"><Explicatus>§§${nbsp}745-745 b.</Explicatus>${repealed}</Paragraf>
    <Paragraf localId="745c"><Explicatus>§ 745 c.</Explicatus><Stk><Exitus><Linea><Char>Forsvareren</Char></Linea></Exitus></Stk></Paragraf>
  </Kapitel>
  <Bilag localId="A"><Explicatus>Bilag A</Explicatus><Linea><Char>Aftale om deltidsarbejde</Char></Linea></Bilag>
</DokumentIndhold>`;
  const routes = () => ({
    [`${labelledDocument}.json`]: eli(labelledDocument, 'LBKH', {}, accession),
    [`/api/document${labelledDocument}`]: websiteDocument(accession, { editorialNotes: [] }),
    [`${labelledDocument}/xml`]: lexDania(accession, labelledBody),
  });
  const readAddresses = async (provisions: string[]) =>
    getProvisionsTool.output.parse(
      output(
        await runToolContract(getProvisionsTool, {
          document: labelledDocument,
          version: 'as_given',
          provisions,
        }),
      ),
    );

  it('reads every chapter, provision, and annex label emitted by the outline', async () => {
    publisher(routes());
    const { outline } = getDocumentTool.output.parse(
      output(
        await runToolContract(getDocumentTool, {
          document: labelledDocument,
          outline: 'provisions',
        }),
      ),
    );
    if (outline?.kind !== 'lex_dania' || !outline.provisions) throw new Error('Expected LexDania.');
    const labels = [
      ...(outline.sections ?? []).flatMap(({ kind, label, first_provision, last_provision }) => [
        ...(kind === 'Kapitel' ? [label] : []),
        ...(first_provision ? [first_provision] : []),
        ...(last_provision ? [last_provision] : []),
      ]),
      ...outline.provisions.map(({ label }) => label),
      ...outline.annexes.map(({ label }) => label),
    ];
    const emitted = [...new Set(labels)];
    expect(emitted.sort()).toEqual(
      [
        'Kapitel 3 a',
        `Kapitel 9${nbsp}b`,
        '§ 21 b.',
        `§${nbsp}62${nbsp}æ.`,
        '§§ 166-167.',
        `§§${nbsp}745-745 b.`,
        '§ 745 c.',
        'Bilag A',
      ].sort(),
    );
    const result = await readAddresses(emitted);
    expect(
      result.results?.map((part) => [
        part.kind,
        'address' in part && part.address,
        'text' in part && 'address' in part && part.text.startsWith(part.address),
      ]),
    ).toEqual(emitted.map((address) => ['found', address, true]));
    expect(result.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ address: '§ 21 b.', label: '§ 21 b' }),
        expect.objectContaining({ address: `§${nbsp}62${nbsp}æ.`, label: '§ 62 æ' }),
        expect.objectContaining({ address: 'Kapitel 3 a', label: 'Kapitel 3 a' }),
        expect.objectContaining({ address: 'Bilag A', label: 'Bilag A' }),
        expect.objectContaining({ address: '§§ 166-167.', label: '§§ 166-167.' }),
      ]),
    );
  });

  it('returns the repealed range for a section inside it, ordering letters after the bare number', async () => {
    publisher(routes());
    const result = await readAddresses([
      '§ 166',
      '§ 167',
      '§ 745',
      '§ 745 b',
      '§ 745 c',
      '§ 165',
      '§ 168',
      '§§ 166-167',
    ]);
    const range = { kind: 'found', label: '§§ 166-167.', text: '§§ 166-167.\n(Ophævet)' };
    const lettered = {
      kind: 'found',
      label: `§§${nbsp}745-745 b.`,
      text: `§§${nbsp}745-745 b.\n(Ophævet)`,
    };
    expect(result.results).toMatchObject([
      { address: '§ 166', ...range },
      { address: '§ 167', ...range },
      { address: '§ 745', ...lettered },
      { address: '§ 745 b', ...lettered },
      { kind: 'found', address: '§ 745 c', label: '§ 745 c', text: '§ 745 c.\nForsvareren' },
      { kind: 'not_found', address: '§ 165' },
      { kind: 'not_found', address: '§ 168' },
      { address: '§§ 166-167', ...range },
    ]);
  });
});
