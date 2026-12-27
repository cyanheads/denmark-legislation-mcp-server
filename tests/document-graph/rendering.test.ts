/**
 * @fileoverview Published measurements, image links and stable text offsets.
 * @module tests/document-graph/rendering
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it } from 'vitest';
import { getProvisionsTool } from '@/mcp-server/tools/definitions/get-provisions.tool.js';
import { parseLegacyHtml } from '@/services/document-text/legacy-html.js';
import { parseLexDania } from '@/services/document-text/lex-dania.js';
import { invalidateSource } from '@/services/retsinformation-http/source.js';
import { expectFailure, origin, rendered } from '../discovery/http-fixture.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

const document = '/eli/lta/2024/289';
const accession = 'A20240028929';
const graph = () => eli(document, 'LBKH', {}, accession);
const address = { document, provisions: ['§ 1'] };

beforeEach(invalidateSource);

it('keeps table note labels distinct from measurements, even across nested HTML styles', () => {
  const tree = parseLegacyHtml(
    '<p class="TabelFod"><sup>a</sup> der findes 10<sup>-<b>7</b></sup> m</p><p class="TabelFod"><sup>1 </sup>Mærket</p>',
    document,
  );
  expect(tree.text).toBe('a der findes 10^(-7) m\n1 Mærket');
});

it('renders one exponent across XML text and CDATA boundaries', () => {
  const parsed = parseLexDania(
    '<Dokument><Meta/><Linea>10<Char formaChar="Superscript">–<![CDATA[2 ]]></Char>N</Linea></Dokument>',
    document,
  );
  if (parsed.kind !== 'lex_dania') throw new Error('Missing text');
  expect(parsed.tree.text).toBe('10^(–2) N');
});

it('renders styled XML powers in addresses and pages without swallowing spaces or notes', async () => {
  publisher({
    [`${document}.json`]: graph(),
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
    [`${document}/xml`]: lexDania(
      accession,
      '<Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Linea>🚲2 × 10<Char formaChar="Bold Superscript Italic">–2 </Char>N/m<Char formaChar="Superscript">2</Char> 10<Char formaChar="Superscript">n</Char><Char formaChar="Superscript">(1)</Char><Char formaChar="Superscript" REFid="n">1</Char></Linea></Stk></Paragraf><Nota id="n"><Explicatus>1</Explicatus><Linea>Kilde [A]</Linea></Nota>',
    ),
  });
  const text = '§ 1.\n🚲2 × 10^(–2) N/m^2 10^n(1)1';
  const footnotes = [{ label: '1', text: '1\nKilde [A]' }];
  expect(output(await runToolContract(getProvisionsTool, address))).toMatchObject({
    results: [{ text, footnotes }],
  });
  const first = getProvisionsTool.output.parse(
    output(await runToolContract(getProvisionsTool, { document, limit: 5 })),
  ).results?.[0];
  if (first?.kind !== 'text') throw new Error('Missing page');
  const args = { document, selector: first.selector, version: 'as_given' } as const;
  const second = getProvisionsTool.output.parse(
    output(await runToolContract(getProvisionsTool, { ...args, offset: 5, limit: 9 })),
  ).results?.[0];
  if (second?.kind !== 'text') throw new Error('Missing continuation');
  expect(second.text).toBe('🚲2 × 10^(');
  const last = getProvisionsTool.output.parse(
    output(await runToolContract(getProvisionsTool, { ...args, offset: 14 })),
  ).results?.[0];
  if (last?.kind !== 'text') throw new Error('Missing final page');
  expect(first.text + second.text + last.text).toBe(`${text}\n[Note 1\nKilde [A]\n]`);
  expect(last.footnotes).toEqual(footnotes);
});

it('preserves HTML exponent boundaries across inline formatting, entities and preformatted text', async () => {
  publisher({
    [`${document}.json`]: graph(),
    [`${document}/xml`]: lexDania(accession),
    [`/api/document${document}`]: websiteDocument(accession, {
      documentHtml:
        '<p>2 x 10<sup><b>-7</b> </sup>newton, 540x10<sup>12</sup> hertz, m<span class="Bold Superscript">2</span></p><pre>§ &#8205;8\nRegion\u2060s&shy;kommune</pre><p>o&#x200B;rd\u200c\ufeff</p>',
    }),
  });
  expect(output(await runToolContract(getProvisionsTool, { document }))).toMatchObject({
    results: [
      {
        kind: 'legacy_text',
        text: '2 x 10^(-7) newton, 540x10^(12) hertz, m^2\n§ 8\nRegionskommune\nord',
      },
    ],
  });
});

it('cleans XML text and CDATA while preserving source spaces, dashes, line breaks and URL attributes', () => {
  const parsed = parseLexDania(
    '<Dokument><Meta/><Linea>A&#173;B&#x200B;C\u200cD<![CDATA[\u200dE\u2060F\ufeffG]]>\u00a0‑–—\nH<A href="#B\u200d1">I</A></Linea></Dokument>',
    document,
  );
  if (parsed.kind !== 'lex_dania') throw new Error('Missing text');
  expect(parsed.tree.text).toBe('ABCDEFG\u00a0‑–—\nHI <#B\u200d1>');
});

it('indexes cleaned XML before issuing selectors and rejects the former digest', async () => {
  publisher({
    [`${document}.json`]: graph(),
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
    [`${document}/xml`]: lexDania(
      accession,
      '<Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Linea>🚲Region&#x200d;skommune</Linea></Stk></Paragraf>',
    ),
  });
  const text = '§ 1.\n🚲Regionskommune';
  expect(output(await runToolContract(getProvisionsTool, address))).toMatchObject({
    results: [{ text }],
  });
  const page = getProvisionsTool.output.parse(
    output(await runToolContract(getProvisionsTool, { document, limit: 5 })),
  ).results?.[0];
  if (page?.kind !== 'text') throw new Error('Missing page');
  expect(page.page).toMatchObject({ next_offset: 5, total: 20 });
  expect(
    output(
      await runToolContract(getProvisionsTool, { document, selector: page.selector, offset: 12 }),
    ),
  ).toMatchObject({ results: [{ text: 'skommune' }] });
  expectFailure(
    await runToolContract(getProvisionsTool, {
      document,
      selector: 'v1:ee1137ca0d0d20675badca257177afa1b13baee087d48b74fa8f3dc85367fea1:body',
    }),
    JsonRpcErrorCode.Conflict,
    'selector_changed',
    'Refresh the selectors',
  );
});

it.each(['xml', 'html'])(
  'renders %s image destinations identically in text, attachments and Markdown',
  async (kind) => {
    const path = '/image.aspx?id=241483&img=kort%20%26%23%3F.png';
    const url = origin + path;
    publisher({
      [`${document}.json`]: graph(),
      [`${document}/xml`]: lexDania(
        accession,
        kind === 'xml'
          ? '<Bilag><Explicatus>Bilag 1</Explicatus><Image src="kort &amp;#?.png" alt="Kort"/></Bilag>'
          : undefined,
      ),
      [`/api/document${document}`]: websiteDocument(accession, {
        documentHtml: `<p>Bilag 1</p><img src="${path}" alt="Kort">`,
      }),
    });
    const result = await runToolContract(getProvisionsTool, {
      document,
      ...(kind === 'xml' && { provisions: ['Bilag 1'] }),
    });
    expect(output(result)).toMatchObject({
      results: [
        {
          text: `Bilag 1\nKort<${url}>`,
          attachments: [{ kind: 'image', url, label: 'Kort' }],
        },
      ],
    });
    expect(rendered(result)).toContain(`![Kort](<${url}>)`);
  },
);

it('preserves absolute and protocol-relative sources, fragments and plain hyperlinks', () => {
  const urls = ['https://example.org/image.png', '//example.org/path', '#B1', '/link'];
  const parsed = parseLexDania(
    '<Dokument><Meta><UniqueDocumentId>123</UniqueDocumentId></Meta><Bilag><Img Src="https://example.org/image.png"/><Billede src="//example.org/path"/><Image src="#B1"/><A href="/link"/></Bilag></Dokument>',
    document,
  );
  if (parsed.kind !== 'lex_dania') throw new Error('Missing images');
  const html = parseLegacyHtml(
    '<img src="https://example.org/image.png"><img src="//example.org/path"><img src="#B1"><a href="/link"></a>',
    document,
  );
  for (const tree of [parsed.tree, html])
    expect(tree.attachments.map(({ value }) => value.url)).toEqual(urls);
});

it('keeps fragments, punctuation, degree markers and subscripts in the legacy stream', () => {
  const tree = parseLegacyHtml(
    '<p>0<sup>o</sup> C, mPa<sup>.</sup>s H<sub>2</sub>O<a href="#B1"><sup>4)</sup></a></p>',
    document,
  );
  expect(tree.text).toBe('0o C, mPa.s H2O4) <#B1>');
  expect(tree.attachments.map(({ value }) => value)).toEqual([
    { kind: 'link', label: '4)', url: '#B1' },
  ]);
});

it('leaves bare images without an XML document ID and ordinary links untouched', () => {
  const parsed = parseLexDania(
    '<Dokument><Meta/><Bilag><Image src="kort.png"/><A href="link.png">Side</A></Bilag></Dokument>',
    document,
  );
  if (parsed.kind !== 'lex_dania') throw new Error('Missing annex');
  expect(parsed.tree.text).toBe('<kort.png>\nSide <link.png>');
});
