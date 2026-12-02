/** @fileoverview Shared Retsinformation transport pacing, request scope and cancellation. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { dklawSearchDocuments } from '@/mcp-server/tools/definitions/dklaw-search-documents.tool.js';
import { readJson, requestContext } from '@/services/retsinformation-http/source.js';
import { expectFailure, origin, rendered, searchResponse, stubHttp } from './http-fixture.js';

it('starts only two website reads at a time and cancels a queued reader', async () => {
  const started = Promise.withResolvers<void>();
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<Response>>>();
  const calls = stubHttp((url, init) => {
    expect(url.origin).toBe(origin);
    expect(init?.redirect).toBe('manual');
    expect(new Headers(init?.headers).get('Accept-Language')).toBe('da');
    const gate = Promise.withResolvers<Response>();
    gates.set(url.searchParams.get('t') ?? '', gate);
    if (gates.size === 2) started.resolve();
    return gate.promise;
  });
  const first = runToolContract(dklawSearchDocuments, { query: 'en' });
  const second = runToolContract(dklawSearchDocuments, { query: 'to' });
  const controller = new AbortController();
  const queued = runToolContract(
    dklawSearchDocuments,
    { query: 'tre' },
    { context: { signal: controller.signal } },
  );
  await started.promise;
  expect(calls).toHaveLength(2);
  controller.abort();
  const cancelled = await queued;
  gates.get('en')?.resolve(searchResponse([], 0, 25));
  gates.get('to')?.resolve(searchResponse([], 0, 25));
  for (const result of await Promise.all([first, second])) {
    expect(result.structuredContent).toMatchObject({ documents: [], total: 0 });
    expect(rendered(result)).toContain('documents: []');
  }
  expect(cancelled.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(rendered(cancelled).join('\n')).toMatch(/aborted/i);
  expect(calls.map((url) => url.searchParams.get('t'))).toEqual(['en', 'to']);
});

it('keeps the shared fetch alive when one of two readers cancels', async () => {
  const fetched = Promise.withResolvers<AbortSignal | null | undefined>();
  const reply = Promise.withResolvers<Response>();
  const calls = stubHttp((_url, init) => {
    fetched.resolve(init?.signal);
    return reply.promise;
  });
  const controller = new AbortController();
  const query = { query: 'fælles' };
  const first = runToolContract(dklawSearchDocuments, query, {
    context: { signal: controller.signal },
  });
  const second = runToolContract(dklawSearchDocuments, query);
  const upstream = await fetched.promise;
  controller.abort();
  expect((await first).structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(upstream?.aborted).toBe(false);
  reply.resolve(searchResponse([], 0, 25));
  expect((await second).structuredContent).toMatchObject({ documents: [], total: 0 });
  expect(calls).toHaveLength(1);
});

it('rejects an off-origin lookalike before fetching', async () => {
  const calls = stubHttp(() => Response.error());
  await expect(
    readJson('//example.com/api/documentsearch', requestContext(new AbortController().signal)),
  ).rejects.toThrow(TypeError);
  expect(calls).toEqual([]);
});

it('rejects malformed JSON and leaves a redirect unfollowed', async () => {
  const calls = stubHttp((url) => {
    if (url.searchParams.get('t') === 'redirect')
      return Response.redirect('https://example.com/document');
    return new Response('{malformed', { headers: { 'Content-Type': 'application/json' } });
  });
  for (const query of ['redirect', 'json']) {
    expectFailure(
      await runToolContract(dklawSearchDocuments, { query }),
      JsonRpcErrorCode.ServiceUnavailable,
      'source_unavailable',
      'Retry later',
    );
  }
  expect(calls.map((url) => url.origin)).toEqual([origin, origin]);
});
