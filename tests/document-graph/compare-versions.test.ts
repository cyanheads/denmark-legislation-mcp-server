/**
 * @fileoverview Timeline and text fixtures for comparing two revisions of the same act.
 * @module tests/document-graph/compare-versions.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it } from 'vitest';
import { compareVersionsTool } from '@/mcp-server/tools/definitions/compare-versions.tool.js';
import { consolidationLineage } from '@/services/eli/consolidation-lineage.js';
import { metadata } from '@/services/eli/metadata.js';
import { invalidateSource, requestContext } from '@/services/retsinformation-http/source.js';
import { expectFailure } from '../discovery/http-fixture.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

const document = '/eli/lta/2024/12';
const base = '/eli/lta/2022/283';
const original = '/eli/lta/2017/1535';
const amendment = '/eli/lta/2023/718';
const accession = 'A20240001229';
const prior = 'A20220028329';

beforeEach(invalidateSource);

function row(href: string, documentTypeId: number, anchor: string) {
  return {
    href,
    documentTypeId,
    shortName: href,
    documentType: 'Lov',
    isHistoric: href !== document,
    isMainLaw: href === original,
    isCurrentDocument: href === anchor,
    isOutOfOrder: false,
    errorsBeforeItem: [],
    errorsAfterItem: [],
  };
}

function section(id: number, text: string) {
  return `<Paragraf localId="${id}"><Explicatus>§ ${id}.</Explicatus><Stk><Linea>${text}</Linea></Stk></Paragraf>`;
}

function body(text: string, otherId: number) {
  return `<DokumentIndhold><Kapitel><ParagrafGruppe>${section(1, text)}${section(2, text === 'Nu' ? 'a b' : 'a  b')}${section(otherId, 'flyttet')}</ParagrafGruppe></Kapitel>
    <Ikraft>${section(1, `historisk ${text}`)}</Ikraft></DokumentIndhold>
    <Bilag localId="1"><Explicatus>Bilag 1</Explicatus><Linea>bilag ${text}</Linea></Bilag>`;
}

function sources(newText = body('Nu', 3), oldText = body('Før', 4)) {
  const timeline = (anchor: string) =>
    Response.json([
      row(original, 10, anchor),
      row(base, 30, anchor),
      row(amendment, 10, anchor),
      row(document, 30, anchor),
    ]);
  return {
    [`${document}.json`]: eli(document, 'LBKH', { consolidates: [amendment, base] }, accession),
    [`${base}.json`]: eli(base, 'LBKH', { consolidates: [original] }, prior),
    [`${amendment}.json`]: eli(amendment, 'LOVH'),
    [`${original}.json`]: eli(original, 'LOVH'),
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
    [`/api/document${base}`]: websiteDocument(prior, { id: 200, editorialNotes: [] }),
    '/api/document/241483/timeline': timeline(document),
    '/api/document/200/timeline': timeline(base),
    [`${document}/xml`]: lexDania(accession, newText),
    [`${base}/xml`]: lexDania(prior, oldText),
  };
}

it('distinguishes an incorporated act from the predecessor on the same timeline', async () => {
  publisher(sources());
  const request = requestContext(new AbortController().signal);
  const sameAct = consolidationLineage(request);
  const newer = await metadata(document, request);
  const older = await metadata(base, request);
  const other = await metadata(amendment, request);
  if (!newer || !older || !other) throw new Error('Expected all three metadata records');
  expect(await sameAct(other, newer)).toBe(false);
  expect(await sameAct(older, newer)).toBe(true);
});

it('indexes all differences by address and pages the two original texts losslessly', async () => {
  publisher(sources());
  const first = output(await runToolContract(compareVersionsTool, { document, limit: 2 }));
  expect(first).toMatchObject({
    found: true,
    document: { eli_path: document },
    base: { eli_path: base },
    total: 4,
    counts: { changed: 2, removed: 1, added: 1 },
    next_offset: 2,
    index: [
      { address: '§ 1', change: 'changed' },
      { address: '§ 3', change: 'added' },
      { address: 'Bilag 1', change: 'changed' },
      { address: '§ 4', change: 'removed' },
    ],
    differences: [
      { address: '§ 1', change: 'changed', before: '§ 1.\nFør', after: '§ 1.\nNu' },
      { address: '§ 3', change: 'added', after: '§ 3.\nflyttet' },
    ],
    notices: expect.arrayContaining([expect.stringContaining('renumbered')]),
  });
  const second = compareVersionsTool.output.parse(
    output(await runToolContract(compareVersionsTool, { document, base, offset: 2, limit: 2 })),
  );
  expect(second).not.toHaveProperty('index');
  expect(second.differences).toEqual([
    {
      address: 'Bilag 1',
      change: 'changed',
      before: 'Bilag 1\nbilag Før',
      after: 'Bilag 1\nbilag Nu',
    },
    { address: '§ 4', change: 'removed', before: '§ 4.\nflyttet' },
  ]);
  expect(second.next_offset).toBeNull();
  expect(
    output(await runToolContract(compareVersionsTool, { document, offset: 9, limit: 101 })),
  ).toMatchObject({
    total: 4,
    limit: 100,
    differences: [],
    next_offset: null,
    notices: expect.arrayContaining([expect.stringContaining('100')]),
  });
});

it('compares a first consolidation to the principal act and discloses a true empty result', async () => {
  const connected = sources();
  publisher({
    ...connected,
    [`${document}.json`]: eli(document, 'LBKH', { consolidates: [amendment, original] }, accession),
    [`${original}.json`]: eli(original, 'LOVH', {}, prior),
    [`/api/document${original}`]: websiteDocument(prior, { id: 300, editorialNotes: [] }),
    [`${original}/xml`]: lexDania(prior, body('Nu', 3)),
    '/api/document/241483/timeline': Response.json([
      row(original, 10, document),
      row(amendment, 10, document),
      row(document, 30, document),
    ]),
  });
  expect(output(await runToolContract(compareVersionsTool, { document }))).toMatchObject({
    base: { eli_path: original },
    total: 0,
    index: [],
    differences: [],
    next_offset: null,
    notices: expect.arrayContaining([expect.stringContaining('No differences')]),
  });
});

it('distinguishes a missing identifier, an unrelated act and a missing timeline', async () => {
  const missing = '/eli/lta/2023/9999';
  publisher({ ...sources(), [`${missing}.json`]: new Response(null, { status: 404 }) });
  expect(
    output(await runToolContract(compareVersionsTool, { document, base: missing })),
  ).toMatchObject({ found: false, reason: 'not_found', guidance: expect.stringContaining('base') });
  for (const value of [document, amendment]) {
    expectFailure(
      await runToolContract(compareVersionsTool, { document, base: value }),
      JsonRpcErrorCode.ValidationError,
      'not_comparable',
      'dklaw_list_versions',
    );
  }
  invalidateSource();
  publisher({ ...sources(), '/api/document/241483/timeline': Response.json([]) });
  expectFailure(
    await runToolContract(compareVersionsTool, { document }),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'Retry',
  );
});

it.each(['<Indledning>Tekst</Indledning>', section(1, 'a') + section(1, 'b')])(
  'refuses an incomplete comparison for %s',
  async (bodyText) => {
    publisher(sources(`<DokumentIndhold>${bodyText}</DokumentIndhold>`));
    expectFailure(
      await runToolContract(compareVersionsTool, { document }),
      JsonRpcErrorCode.ValidationError,
      'not_comparable',
      'dklaw_list_versions',
    );
  },
);

it('identifies an original act as an unsupported target without fetching its timeline', async () => {
  publisher({ [`${original}.json`]: eli(original, 'LOVH') });
  expectFailure(
    await runToolContract(compareVersionsTool, { document: original }),
    JsonRpcErrorCode.ValidationError,
    'not_comparable',
    'dklaw_list_versions',
  );
});

it('keeps failed reads distinct from unchanged text', async () => {
  publisher({ ...sources(), [`${base}/xml`]: new Response(null, { status: 404 }) });
  expectFailure(
    await runToolContract(compareVersionsTool, { document }),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'Retry',
  );
});
