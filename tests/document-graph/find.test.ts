/**
 * @fileoverview Phrase lookup across the complete canonical text and its pinned selectors.
 * @module tests/document-graph/find.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it } from 'vitest';
import { getProvisionsTool } from '@/mcp-server/tools/definitions/get-provisions.tool.js';
import { invalidateSource } from '@/services/retsinformation-http/source.js';
import { expectFailure } from '../discovery/http-fixture.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

const document = '/eli/lta/2026/953';
const accession = 'A20260095329';
const text = `<DokumentIndhold>
  <Indledning><Linea>Før bøde</Linea></Indledning>
  <Kapitel><Explicatus>Kapitel 1</Explicatus><Rubrica><Linea>Om bøde</Linea></Rubrica>
  <ParagrafGruppe><Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Linea>😀 BØDE og tvangsbøde. Blå‑gul. § ‍8</Linea></Stk></Paragraf></ParagrafGruppe></Kapitel>
  <Ikraft><Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Linea>bøde</Linea></Stk></Paragraf></Ikraft>
  </DokumentIndhold>
  <Bilag><Explicatus>Bilag 1</Explicatus><Paragraf><Explicatus>§ 1.</Explicatus><Linea>bøde</Linea></Paragraf></Bilag>`;

beforeEach(invalidateSource);

function fixture(body?: string, html?: string) {
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: lexDania(accession, body),
    [`/api/document${document}`]: websiteDocument(accession, {
      editorialNotes: [],
      documentHtml: html,
    }),
  });
}
function read(args: Record<string, unknown>) {
  return runToolContract(getProvisionsTool, { document, ...args });
}

it('reads the full stream including introductory text and nested historical blocks', async () => {
  fixture(text);
  expect(output(await read({}))).toMatchObject({
    results: [{ kind: 'text', text: expect.stringContaining('Før bøde') }],
  });
});

it('counts every occurrence once and returns a selector for the containing part', async () => {
  fixture(text);
  const first = getProvisionsTool.output.parse(output(await read({ find: 'bøde', limit: 3 })));
  expect(first).toMatchObject({
    total: 5,
    next_offset: 3,
    has_more: true,
    matches: [
      { occurrences: 1, excerpt: expect.stringContaining('Før bøde') },
      { occurrences: 1, excerpt: expect.stringContaining('Om bøde') },
      {
        label: '§ 1.',
        occurrences: 2,
        headings: ['Kapitel 1 Om bøde'],
        excerpt: expect.stringContaining('BØDE og tvangsbøde'),
      },
    ],
  });
  expect(output(await read({ find: 'bøde', limit: 3, offset: 3 }))).toMatchObject({
    total: 5,
    next_offset: null,
    has_more: false,
    matches: [{ occurrences: 1 }, { label: 'Bilag 1', occurrences: 1 }],
  });
  const selector = first.matches?.[2]?.selector;
  expect(selector).toMatch(/^v1:[0-9a-f]{12}:body\./);
  expect(output(await read({ selector, version: 'as_given' }))).toMatchObject({
    results: [{ kind: 'text', text: expect.stringMatching(/^§ 1\.\n😀 BØDE/) }],
  });
  expect(output(await read({ find: 'bøde', offset: 5 }))).toMatchObject({
    total: 5,
    matches: [],
    next_offset: null,
  });
});

it.each(['BLÅ-GUL', 'blå–gul', '§ 8'])(
  'finds %s while preserving the original excerpt',
  async (find) => {
    fixture(text);
    expect(output(await read({ find }))).toMatchObject({
      total: 1,
      matches: [{ occurrences: 1, excerpt: expect.stringContaining('Blå‑gul') }],
    });
  },
);

it('keeps a nested heading with its annex and nested text with its main section', async () => {
  fixture(`<DokumentIndhold>
    <Paragraf><Explicatus>§ 1.</Explicatus><Stk><Linea>Vilkår</Linea><TekstGruppe><Linea>Vilkår</Linea></TekstGruppe></Stk></Paragraf>
    <Bilag><Explicatus>Bilag 1</Explicatus><Kapitel><Explicatus>Kapitel 1</Explicatus><Linea>Vilkår</Linea></Kapitel></Bilag>
  </DokumentIndhold>`);
  expect(output(await read({ find: 'vilkår' }))).toMatchObject({
    total: 2,
    matches: [
      { label: '§ 1.', occurrences: 2 },
      { label: 'Bilag 1', occurrences: 1 },
    ],
  });
});

it('reports legacy body offsets in code points and treats punctuation literally', async () => {
  fixture(undefined, '<p>😀 blå bøde - bøde</p>');
  expect(output(await read({ find: 'bøde' }))).toMatchObject({
    matches: [{ offset: 6, occurrences: 2, selector: expect.stringMatching(/:body$/) }],
    total: 1,
  });
  expect(output(await read({ find: 'bøde*' }))).toMatchObject({
    matches: [],
    total: 0,
    notices: expect.arrayContaining([expect.stringContaining(document)]),
  });
});

it('counts all matching sections past the cap and maps offsets through composed runs', async () => {
  const parts = Array.from(
    { length: 101 },
    (_, i) =>
      `<Paragraf><Explicatus>§ ${i + 1}.</Explicatus><Stk><Linea>😀 Blå   sætning</Linea></Stk></Paragraf>`,
  );
  fixture(`<DokumentIndhold>${parts.join('')}</DokumentIndhold>`);
  const first = getProvisionsTool.output.parse(output(await read({ find: 'sætning', limit: 101 })));
  expect(first.matches).toHaveLength(100);
  expect(first).toMatchObject({
    total: 101,
    next_offset: 100,
    notices: expect.arrayContaining([expect.stringContaining('100')]),
  });
  const last = getProvisionsTool.output.parse(output(await read({ find: 'sætning', offset: 100 })));
  expect(last.matches).toHaveLength(1);
  const match = last.matches?.[0];
  expect(match?.label).toBe('§ 101.');
  expect(output(await read({ selector: match?.selector, offset: match?.offset }))).toMatchObject({
    results: [{ text: 'sætning' }],
  });
});

it('does not report zero matches when the text could not be read', async () => {
  fixture();
  const result = output(await read({ find: 'lov' }));
  expect(result).toMatchObject({ results: [{ kind: 'unavailable' }] });
  expect(result).not.toHaveProperty('total');
});

it.each([
  { find: '  ' },
  { find: '\u200d' },
  { find: 'lov', selector: 'body' },
  { find: 'lov', provisions: ['§ 1'] },
])('rejects an ambiguous or empty phrase before loading the document: %j', async (args) => {
  const calls = publisher({});
  expectFailure(
    await read(args),
    JsonRpcErrorCode.ValidationError,
    'invalid_provision_request',
    'find',
  );
  expect(calls).toHaveLength(0);
});
