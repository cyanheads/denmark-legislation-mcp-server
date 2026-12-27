/**
 * @fileoverview Publisher context across document and provision reads.
 * @module tests/document-graph/document-context
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it, vi } from 'vitest';
import { getDocumentTool } from '@/mcp-server/tools/definitions/get-document.tool.js';
import { getProvisionsTool } from '@/mcp-server/tools/definitions/get-provisions.tool.js';
import { invalidateSource } from '@/services/retsinformation-http/source.js';
import { rendered, stubHttp } from '../discovery/http-fixture.js';
import { eli, lexDania, output, publisher, websiteDocument } from './publisher-fixture.js';

const document = '/eli/lta/2024/12';
const accession = 'A20240001229';
const amendment = '/eli/lta/2024/482';
const body =
  '<Paragraf localId="1"><Explicatus>§ 1.</Explicatus><Stk><Linea>Ordlyd</Linea></Stk></Paragraf>';
const notes = ['Udsendt som Medst.nr. 092-26', 'Anden note\r\n'];
const record = `/api/document${document}`;
const references = '/api/document/241483/references/1';

beforeEach(invalidateSource);

it.each(['legacy', 'missing XML', 'history', 'notes', 'modern text'])(
  'keeps a successful website retry past the notes budget only for requested content (%s)',
  async (mode) => {
    vi.useFakeTimers();
    let attempts = 0;
    stubHttp(async ({ pathname }, init) => {
      if (pathname === `${document}.json`) return eli(document, 'LBKH', {}, accession);
      if (pathname === `${document}/xml`)
        return mode === 'missing XML'
          ? new Response(null, { status: 404 })
          : lexDania(accession, mode === 'legacy' ? undefined : body);
      if (pathname !== record) throw new Error('Unexpected request');
      attempts++;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 5500);
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(init.signal?.reason);
          },
          { once: true },
        );
      });
      if (attempts === 1) return new Response(null, { status: 503 });
      return websiteDocument(accession, {
        documentHtml: '<p>Lovtekst</p>',
        caseHistoryReferenceGroup: [],
        editorialNotes: notes,
      });
    });
    const pending =
      mode === 'history' || mode === 'notes'
        ? runToolContract(getDocumentTool, {
            document,
            ...(mode === 'history' && { include: ['bill_history'] }),
          })
        : runToolContract(getProvisionsTool, { document });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(attempts).toBe(2);
    if (mode === 'notes' || mode === 'modern text') {
      expect(output(await pending)).toMatchObject({
        notices: [expect.stringContaining('editorial notes could not be checked')],
        ...(mode === 'modern text' && { results: [{ kind: 'text' }] }),
      });
      return;
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(output(await pending)).toMatchObject({
      editorial_notes: notes,
      ...(mode === 'history'
        ? { bill_history: { coverage: 'exact', groups: [] } }
        : { results: [{ kind: 'legacy_text', text: 'Lovtekst' }] }),
    });
  },
);

it.each([true, false])(
  'lets a history reader outlive a shared notes check (cancel %s)',
  async (cancel) => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const reply = Promise.withResolvers<Response>();
    let attempts = 0;
    const calls = stubHttp(({ pathname }, init) => {
      if (pathname === `${document}.json`) return eli(document, 'LBKH', {}, accession);
      if (pathname === `${document}/xml`) return lexDania(accession, body);
      if (pathname !== record) throw new Error('Unexpected request');
      if (++attempts === 1)
        return new Response(null, { status: 503, headers: { 'retry-after': '3' } });
      init?.signal?.addEventListener('abort', () => reply.reject(init.signal?.reason), {
        once: true,
      });
      return reply.promise;
    });
    const first = runToolContract(getDocumentTool, { document });
    const second = runToolContract(
      getDocumentTool,
      { document, include: ['bill_history'] },
      {
        context: { signal: controller.signal },
      },
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(output(await first)).toMatchObject({
      notices: [expect.stringContaining('editorial notes could not be checked')],
    });
    expect(calls.filter((url) => url.pathname === record)).toHaveLength(2);
    if (cancel) {
      controller.abort();
      expect((await second).structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.RequestCancelled },
      });
    } else {
      reply.resolve(
        websiteDocument(accession, { caseHistoryReferenceGroup: [], editorialNotes: notes }),
      );
      expect(output(await second)).toMatchObject({
        editorial_notes: notes,
        bill_history: { coverage: 'exact', groups: [] },
      });
    }
  },
);

it.each([403, 404, 422, 429, 503, 200])(
  'retains verified XML when the history endpoint returns an error or HTML (%i)',
  async (status) => {
    vi.useFakeTimers();
    const calls = publisher({
      [`${document}.json`]: eli(document, 'LBKH', {}, accession),
      [`${document}/xml`]: lexDania(accession, body),
      [record]: () =>
        new Response('<html>Unavailable</html>', {
          status,
          headers: { 'content-type': 'text/html' },
        }),
    });
    const pending = runToolContract(getDocumentTool, { document, include: ['bill_history'] });
    await vi.advanceTimersByTimeAsync(4000);
    expect(output(await pending)).toMatchObject({
      outline: { kind: 'lex_dania' },
      bill_history: { coverage: 'unavailable' },
      notices: expect.arrayContaining([
        expect.stringContaining('editorial notes could not be checked'),
      ]),
    });
    expect(calls.filter((url) => url.pathname === record)).toHaveLength(
      [429, 503, 200].includes(status) ? 2 : 1,
    );
  },
);

it('preserves address outcomes and the exact published text independently of website notes', async () => {
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: lexDania(accession, body),
    [record]: websiteDocument(accession, { editorialNotes: notes }),
  });
  expect(
    output(await runToolContract(getProvisionsTool, { document, provisions: ['§ 1', '§ 2'] })),
  ).toMatchObject({
    results: [{ kind: 'found', text: '§ 1.\nOrdlyd' }, { kind: 'not_found' }],
  });
});

it('shares verbatim notes across history, omitted outlines, misses and find until invalidation', async () => {
  let editorialNotes = notes;
  const calls = publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: lexDania(accession, body),
    [record]: () => websiteDocument(accession, { editorialNotes, caseHistoryReferenceGroup: [] }),
  });
  const context = { editorial_notes: notes, notices: [expect.stringContaining('editorial_notes')] };
  expect(
    output(
      await runToolContract(getDocumentTool, {
        document,
        outline: 'none',
        include: ['bill_history'],
      }),
    ),
  ).toMatchObject({
    ...context,
    bill_history: { coverage: 'exact' },
  });
  for (const args of [{ provisions: ['§ 2'] }, { find: 'Ordlyd' }, { limit: 1 }])
    expect(output(await runToolContract(getProvisionsTool, { document, ...args }))).toMatchObject(
      context,
    );
  expect(calls.filter((url) => url.pathname === record)).toHaveLength(1);
  invalidateSource();
  editorialNotes = [];
  const result = output(await runToolContract(getDocumentTool, { document }));
  expect(result).not.toHaveProperty('editorial_notes');
  expect(result).toMatchObject({ notices: [] });
  expect(calls.filter((url) => url.pathname === record)).toHaveLength(2);
});

it.each([[], [amendment, '/eli/lta/2024/483'], [amendment]])(
  'leads with historical status and distinguishes uncertain succession %#',
  async (...links) => {
    const successors = [...links];
    publisher({
      [`${document}.json`]: eli(document, 'LOVH', { consolidated_by: successors }, accession),
      [`${document}/xml`]: lexDania(accession, body),
      [record]: websiteDocument(accession, {
        editorialNotes: notes,
        isHistorical: true,
        historicalDate: '2024-03-21',
      }),
      [`${amendment}.json`]: new Response(null, { status: 404 }),
    });
    for (const tool of [getDocumentTool, getProvisionsTool]) {
      const result = output(await runToolContract(tool, { document, version: 'as_given' }));
      expect(result).toMatchObject({
        notices: [
          expect.stringMatching(
            successors.length
              ? /historical.*2024-03-21.*dklaw_list_versions/i
              : /historical.*2024-03-21.*no later consolidation/i,
          ),
          expect.stringContaining('editorial_notes'),
        ],
      });
    }
  },
);

it('joins only changed_by sections in publisher order and keeps amendments without a paragraph', async () => {
  const other = '/eli/lta/2024/483';
  const calls = publisher({
    [`${document}.json`]: eli(document, 'LBKH', { changed_by: [other, amendment] }, accession),
    [`${document}/xml`]: lexDania(accession, body),
    [record]: websiteDocument(accession, { editorialNotes: [] }),
    [references]: Response.json({
      documentId: 241483,
      documentLinkGroups: [],
      euReferenceGroups: [],
      referenceGroups: [
        {
          header: 'Senere ændringer til forskriften',
          references: [7, '3', 7, null].map((paragraph) => ({
            id: 241484,
            shortName: 'LOV',
            isHistorical: false,
            paragraph,
            eliPath: paragraph === null ? other : amendment,
          })),
        },
      ],
    }),
  });
  for (const tool of [getDocumentTool, getProvisionsTool]) {
    const result = output(await runToolContract(tool, { document }));
    expect(result).toMatchObject({
      pending_amendments: [{ eli_path: other }, { eli_path: amendment, paragraph: '§ 7, § 3' }],
    });
    expect(result).not.toHaveProperty('pending_amendments.0.paragraph');
  }
  expect(calls.filter((url) => url.pathname === references)).toHaveLength(1);
});

it('caches verified notes even when the text is unavailable, retrying XML independently', async () => {
  const calls = publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: new Response(null, { status: 404 }),
    [record]: websiteDocument(accession, { editorialNotes: notes }),
  });
  expect(output(await runToolContract(getDocumentTool, { document }))).toMatchObject({
    editorial_notes: notes,
    outline: { kind: 'unavailable' },
  });
  expect(output(await runToolContract(getProvisionsTool, { document }))).toMatchObject({
    editorial_notes: notes,
    results: [{ kind: 'unavailable' }],
  });
  expect(calls.filter((url) => url.pathname === record)).toHaveLength(1);
  expect(calls.filter((url) => url.pathname === `${document}/xml`)).toHaveLength(2);
});

it.each([
  { id: 41, editorialNotes: notes },
  { accessionNumber: 'A20240001329', editorialNotes: notes },
  { editorialNotes: [null] },
  { editorialNotes: null },
  {},
])('never represents unavailable notes as a verified empty list %#', async (extra) => {
  let recovered = false;
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: lexDania(accession, body),
    [record]: () => websiteDocument(accession, recovered ? { editorialNotes: notes } : extra),
  });
  const result = output(await runToolContract(getProvisionsTool, { document }));
  expect(result).not.toHaveProperty('editorial_notes');
  expect(result).toMatchObject({
    results: [{ kind: 'text' }],
    notices: [expect.stringContaining('editorial notes could not be checked')],
  });
  recovered = true;
  expect(output(await runToolContract(getDocumentTool, { document }))).toMatchObject({
    editorial_notes: notes,
  });
});

it('ends a stalled note check at the optional budget and retains unknown text status', async () => {
  vi.useFakeTimers();
  stubHttp(({ pathname }, init) => {
    if (pathname === `${document}.json`) return eli(document, 'LBKH', {}, accession);
    if (pathname === `${document}/xml`) return lexDania(accession, body);
    if (pathname !== record) throw new Error('Unexpected request');
    return new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }),
    );
  });
  const pending = runToolContract(getDocumentTool, { document });
  await vi.advanceTimersByTimeAsync(10_000);
  const result = output(await pending);
  expect(result).not.toHaveProperty('document.current_text');
  expect(result).toMatchObject({
    notices: [expect.stringContaining('editorial notes could not be checked')],
  });
});

it.each([true, false])(
  'uses the same-act timeline verdict for a historical text with no date (%s)',
  async (isMainLaw) => {
    const next = '/eli/lta/2025/1';
    const nextAccession = 'A20250000129';
    publisher({
      [`${document}.json`]: eli(document, 'LOVH', { consolidated_by: [next] }, accession),
      [`${document}/xml`]: lexDania(accession, body),
      [record]: websiteDocument(accession, { isHistorical: true, editorialNotes: [] }),
      [`${next}.json`]: eli(next, 'LBKH', { consolidates: [document] }, nextAccession),
      [`/api/document${next}`]: websiteDocument(nextAccession, {
        id: 721,
        editorialNotes: ['Wrong revision'],
      }),
      '/api/document/721/timeline': Response.json(
        [document, next].map((href) => ({
          href,
          documentTypeId: href === document ? 10 : 30,
          isMainLaw: href === document && isMainLaw,
          isCurrentDocument: href === next,
          documentType: 'LOV',
          shortName: 'Lov',
          isHistoric: href === document,
          isOutOfOrder: false,
          errorsBeforeItem: [],
          errorsAfterItem: [],
        })),
      ),
    });
    const result = output(
      await runToolContract(getProvisionsTool, { document, version: 'as_given' }),
    );
    expect(result).toMatchObject({
      notices: [
        isMainLaw
          ? 'This is historical text. The next consolidation of this act is /eli/lta/2025/1.'
          : 'This is historical text. Retsinformation identifies no later consolidation of this act.',
      ],
    });
    expect(result).not.toHaveProperty('editorial_notes');
  },
);

it.each([record, references, `${amendment}.json`])(
  'propagates cancellation while waiting on %s',
  async (route) => {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    stubHttp(({ pathname }, init) => {
      if (pathname === `${document}.json`)
        return eli(
          document,
          'LOVH',
          route === references
            ? { changed_by: [amendment] }
            : route === record
              ? {}
              : { consolidated_by: [amendment] },
          accession,
        );
      if (pathname === `${document}/xml`) return lexDania(accession, body);
      if (pathname === route) {
        started.resolve();
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          }),
        );
      }
      if (pathname === record)
        return websiteDocument(accession, { isHistorical: true, editorialNotes: notes });
      throw new Error('Unexpected request');
    });
    const pending = runToolContract(
      getProvisionsTool,
      { document, version: 'as_given' },
      { context: { signal: controller.signal } },
    );
    await started.promise;
    controller.abort();
    const result = await pending;
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
    expect(rendered(result).join('\n')).toMatch(/aborted/i);
  },
);
