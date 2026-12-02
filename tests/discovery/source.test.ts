/** @fileoverview Shared Retsinformation transport pacing, request scope and cancellation. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it, vi } from 'vitest';
import { dklawSearchDocuments } from '@/mcp-server/tools/definitions/dklaw-search-documents.tool.js';
import { readJson, requestContext } from '@/services/retsinformation-http/source.js';
import { stubDnsFailure, stubLookup } from '../dns-fixture.js';
import { expectFailure, origin, rendered, searchResponse, stubHttp } from './http-fixture.js';

it('rejects a non-public publisher address before making the HTTP request', async () => {
  stubLookup(async () => [{ address: '10.0.0.1', family: 4 }]);
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const result = await runToolContract(dklawSearchDocuments, { query: 'adresse' });
  expectFailure(result, JsonRpcErrorCode.ServiceUnavailable, 'source_unavailable', 'Retry later');
  expect(rendered(result).join('\n')).not.toContain('10.0.0.1');
  expect(calls).toEqual([]);
});

it('surfaces a resolver failure as a retryable source error before fetching', async () => {
  vi.useFakeTimers();
  stubDnsFailure();
  const calls = stubHttp(() => searchResponse([], 0, 25));
  const pending = runToolContract(dklawSearchDocuments, { query: 'opløsning' });
  await vi.advanceTimersByTimeAsync(400);
  const result = await pending;
  expectFailure(result, JsonRpcErrorCode.ServiceUnavailable, 'source_unavailable', 'Retry later');
  expect(result.structuredContent).toMatchObject({ error: { data: { retryable: true } } });
  expect(rendered(result).join('\n')).not.toContain('Fixture resolver failure');
  expect(calls).toEqual([]);
});

it('preserves caller cancellation while waiting for DNS', async () => {
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<{ address: string; family: number }[]>();
  const controller = new AbortController();
  stubLookup(() => {
    started.resolve();
    return answer.promise;
  });
  const calls = stubHttp(() => {
    started.resolve();
    return searchResponse([], 0, 25);
  });
  const pending = runToolContract(
    dklawSearchDocuments,
    { query: 'afbryd' },
    { context: { signal: controller.signal } },
  );
  await started.promise;
  controller.abort();
  const result = await pending;
  answer.resolve([{ address: '1.1.1.1', family: 4 }]);
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(rendered(result).join('\n')).toMatch(/aborted/i);
  expect(calls).toEqual([]);
});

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

it('keeps malformed publisher bytes out of the error and its logged cause', async () => {
  const sourceText = 'Publisher fixture text';
  stubHttp(() => new Response(sourceText, { headers: { 'content-type': 'application/json' } }));
  const pending = readJson('/api/documentsearch', requestContext(new AbortController().signal));
  await expect(pending).rejects.toThrow('Retsinformation returned malformed JSON.');
  await expect(pending).rejects.not.toHaveProperty('cause');
});
