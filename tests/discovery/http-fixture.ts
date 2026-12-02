/** @fileoverview HTTP fixtures for Retsinformation discovery contracts. */
import type { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, vi } from 'vitest';

export const origin = 'https://www.retsinformation.dk';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Install a strict fetch boundary. Unexpected requests never reach the network. */
export function stubHttp(route: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  const calls: URL[] = [];
  const fetch = vi.fn((url: URL, init?: RequestInit) => {
    calls.push(url);
    return route(url, init);
  });
  vi.stubGlobal('fetch', fetch);
  return calls;
}

/** A minimal website search row with an otherwise sparse payload. */
export function searchRow(id: number, path = `/eli/lta/1999/${id}`) {
  return { id, retsinfoLink: path };
}

/** A website search response, including its pagination envelope. */
export function searchResponse<Row extends ReturnType<typeof searchRow>>(
  documents: Row[],
  total: number,
  size: number,
) {
  return Response.json({
    isError: false,
    resultCount: total,
    pageCount: Math.ceil(total / size),
    documents,
  });
}

/** Text blocks visible to clients that do not consume structured output. */
export function rendered(result: Awaited<ReturnType<typeof runToolContract>>): string[] {
  return result.content.flatMap((block) => (block.type === 'text' ? [block.text] : []));
}

/** Assert the framework error envelope and human-facing recovery. */
export function expectFailure(
  result: Awaited<ReturnType<typeof runToolContract>>,
  code: number,
  reason: string,
  hint: string,
) {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    error: { code, data: { reason, recovery: { hint: expect.stringContaining(hint) } } },
  });
  expect(rendered(result).join('\n')).toContain(reason);
  expect(rendered(result).join('\n')).toContain(hint);
}
