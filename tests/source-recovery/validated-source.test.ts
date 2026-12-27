/** @fileoverview Recovery after schema-invalid publisher responses. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { getDocumentTool } from '@/mcp-server/tools/definitions/get-document.tool.js';
import { getProvisionsTool } from '@/mcp-server/tools/definitions/get-provisions.tool.js';
import { getRelationsTool } from '@/mcp-server/tools/definitions/get-relations.tool.js';
import { listVersionsTool } from '@/mcp-server/tools/definitions/list-versions.tool.js';
import { invalidateSource } from '@/services/retsinformation-http/source.js';
import { expectFailure, rendered, stubHttp } from '../discovery/http-fixture.js';
import { eli, output, publisher, websiteDocument } from '../document-graph/publisher-fixture.js';

const accession = 'A20240028929';
const missing = () => new Response(null, { status: 404 });

it('refetches ELI after nested validation fails, then caches the verified graph', async () => {
  const document = '/eli/lta/2024/289';
  const path = `${document}.json`;
  let reads = 0;
  publisher({
    [path]: () =>
      ++reads === 1
        ? eli(document, 'LBKH', { changed_by: ['not-an-eli'] }, accession)
        : eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: missing(),
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
  });
  expectFailure(
    await runToolContract(getDocumentTool, { document }),
    JsonRpcErrorCode.ServiceUnavailable,
    'source_unavailable',
    'Retry the same tool later',
  );
  for (let call = 0; call < 2; call++) {
    expect(output(await runToolContract(getDocumentTool, { document }))).toMatchObject({
      found: true,
      document: { eli_path: document, accession },
    });
  }
  expect(reads).toBe(2);
  invalidateSource();
  await runToolContract(getDocumentTool, { document });
  expect(reads).toBe(3);
});

it('keeps a confirmed ELI miss only until its shorter TTL expires', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const document = '/eli/lta/2024/293';
  let reads = 0;
  publisher({
    [`${document}.json`]: () => (++reads === 1 ? missing() : eli(document, 'LBKH', {}, accession)),
    [`${document}/xml`]: missing(),
    [`/api/document${document}`]: websiteDocument(accession, { editorialNotes: [] }),
  });
  for (let call = 0; call < 2; call++) {
    expect(output(await runToolContract(getDocumentTool, { document }))).toMatchObject({
      found: false,
      reason: 'not_found',
    });
  }
  expect(reads).toBe(1);
  vi.setSystemTime(Date.now() + 30_000);
  expect(output(await runToolContract(getDocumentTool, { document }))).toMatchObject({
    found: true,
  });
  expect(reads).toBe(2);
});

it('refetches website references after an invalid linked ELI', async () => {
  const document = '/eli/lta/2024/290';
  const linked = '/eli/lta/2025/901';
  let reads = 0;
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`/api/document${document}`]: websiteDocument(accession),
    '/api/document/241483/references/1': () =>
      Response.json({
        documentId: 241483,
        referenceGroups: [
          {
            header: 'Senere ændringer til forskriften',
            references: [
              {
                id: 241484,
                eliPath: ++reads === 1 ? '/not-an-eli' : linked,
                shortName: 'LOV nr 901',
                isHistorical: false,
                documentTypeId: 5,
              },
            ],
          },
        ],
        euReferenceGroups: [],
        documentLinkGroups: [],
      }),
  });
  expect(output(await runToolContract(getRelationsTool, { document }))).toMatchObject({
    relations: [],
    coverage: { source: 'eli_json_ld', completeness: 'partial' },
  });
  expect(output(await runToolContract(getRelationsTool, { document }))).toMatchObject({
    relations: [{ eli_path: linked, relation: 'changed_by' }],
    coverage: { source: 'website_references', completeness: 'exact' },
  });
  expect(
    output(await runToolContract(getRelationsTool, { document, offset: 2, limit: 101 })),
  ).toMatchObject({
    relations: [],
    total: 1,
    offset: 2,
    limit: 100,
    next_offset: null,
  });
  expect(reads).toBe(2);
});

it('refetches the timeline after the current row selects the wrong canonical anchor', async () => {
  const document = '/eli/lta/2024/291';
  const main = '/eli/lta/2018/902';
  let reads = 0;
  const timelineItem = {
    shortName: 'LBK',
    documentType: 'Lovbekendtgørelse',
    documentTypeId: 5,
    isHistoric: false,
    isMainLaw: false,
    isOutOfOrder: false,
    errorsBeforeItem: [],
    errorsAfterItem: [],
  };
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`/api/document${document}`]: websiteDocument(accession),
    '/api/document/241483/references/0': Response.json({
      documentId: 241483,
      referenceGroups: [{ header: 'Senere ændringer til forskriften', references: [] }],
      euReferenceGroups: [],
      documentLinkGroups: [],
    }),
    '/api/document/241483/timeline': () =>
      Response.json([
        { ...timelineItem, href: main, isMainLaw: true, isCurrentDocument: false },
        {
          ...timelineItem,
          href: ++reads === 1 ? '/eli/lta/2023/99' : document,
          isCurrentDocument: true,
        },
      ]),
  });
  expect(output(await runToolContract(listVersionsTool, { document }))).toMatchObject({
    coverage: { source: 'eli_json_ld', completeness: 'partial' },
  });
  expect(
    output(await runToolContract(listVersionsTool, { document, offset: 1, limit: 1 })),
  ).toMatchObject({
    versions: [{ eli_path: main, is_main_law: true }],
    coverage: { source: 'website_timeline', completeness: 'exact' },
    total: 2,
    next_offset: null,
  });
  expect(reads).toBe(2);
});

it('returns verified metadata when the legacy page contains only skipped markup', async () => {
  const document = '/eli/lta/2024/292';
  publisher({
    [`${document}.json`]: eli(document, 'LBKH', {}, accession),
    [`${document}/xml`]: missing(),
    [`/api/document${document}`]: websiteDocument(accession, {
      documentHtml: '<div class="bjelke">Navigation</div><script>script</script>',
      isHistorical: true,
    }),
  });
  expect(output(await runToolContract(getProvisionsTool, { document }))).toMatchObject({
    found: true,
    document: { eli_path: document, accession, current_text: false },
    results: [{ kind: 'unavailable', guidance: expect.stringContaining('Retry later') }],
    notices: expect.arrayContaining([
      expect.stringContaining('XML representation'),
      expect.stringContaining('readable website text'),
    ]),
  });
});

it('preserves caller cancellation during the legacy fallback read', async () => {
  const document = '/eli/lta/2024/294';
  const controller = new AbortController();
  const website = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  stubHttp((url) => {
    if (url.pathname === `${document}.json`) return eli(document, 'LBKH', {}, accession);
    if (url.pathname === `${document}/xml`) return missing();
    expect(url.pathname).toBe(`/api/document${document}`);
    started.resolve();
    return website.promise;
  });
  const result = runToolContract(
    getProvisionsTool,
    { document },
    {
      context: { signal: controller.signal },
    },
  );
  await started.promise;
  controller.abort();
  website.resolve(websiteDocument(accession, { documentHtml: '<script>skipped</script>' }));
  const cancelled = await result;
  expect(cancelled.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(rendered(cancelled).join('\n')).toMatch(/aborted/i);
});
