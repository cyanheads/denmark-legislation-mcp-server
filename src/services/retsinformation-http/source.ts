/**
 * @fileoverview Keyless reads from Retsinformation with per-host pacing and shared request deadlines.
 * @module services/retsinformation-http/source
 */
import { McpError, rateLimited, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { createPacer, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { assertPublicDns } from './public-dns.js';

export interface RequestContext {
  readonly deadlineAtMs: number;
  readonly signal: AbortSignal;
}

/** A multi-document lookup spends one budget across all its reads. */
export function requestContext(signal: AbortSignal): RequestContext {
  const deadlineMs = 45_000;
  return {
    signal: AbortSignal.any([signal, AbortSignal.timeout(deadlineMs)]),
    deadlineAtMs: Date.now() + deadlineMs,
  };
}

type SourceRead =
  | { kind: 'json' | 'document' | 'harvest' | 'xml' | 'atom'; path: string }
  | { kind: 'advanced'; body: string };
type Kind = SourceRead['kind'];
const website = createPacer({ name: 'retsinformation', maxConcurrent: 2, maxQueueDepth: 128 });
const harvest = createPacer({
  name: 'retsinformation-harvest',
  maxConcurrent: 1,
  minStartGapMs: 10_000,
  maxQueueDepth: 8,
});
const websiteOrigin = 'https://www.retsinformation.dk';
const advancedPath = '/api/extremesearch';
/** Public endpoint named in search provenance. */
export const advancedSearchUrl = websiteOrigin + advancedPath;
const harvestOrigin = 'https://api.retsinformation.dk';
const transientStatuses = new Set([408, 429, 500, 502, 503, 504]);
const accept = {
  json: 'application/json, application/ld+json',
  document: 'application/json',
  advanced: 'application/json',
  harvest: 'application/json',
  xml: 'application/xml, text/xml',
  atom: 'application/atom+xml, application/xml, text/xml',
} satisfies Record<Kind, string>;
const routes = {
  json: (pathname) =>
    (pathname.startsWith('/eli/') && pathname.endsWith('.json')) ||
    pathname === '/api/documentsearch' ||
    /^\/api\/document\/\d+\/(?:timeline|references\/[01])$/.test(pathname),
  document: (pathname) => pathname.startsWith('/api/document/eli/'),
  advanced: (pathname) => pathname === advancedPath,
  harvest: (pathname) => pathname === '/v1/Documents',
  xml: (pathname) => pathname.startsWith('/eli/') && pathname.endsWith('/xml'),
  atom: (pathname) => pathname === '/eli/eli-update-feed.atom',
} satisfies Record<Kind, (pathname: string) => boolean>;

function sourceUrl(path: string, kind: Kind): URL {
  const origin = kind === 'harvest' ? harvestOrigin : websiteOrigin;
  const url = new URL(path, origin);
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.hash ||
    !routes[kind](url.pathname)
  )
    throw new TypeError('Invalid Retsinformation source route.');
  return url;
}

function unavailable(message: string, retryable: boolean) {
  return serviceUnavailable(message, { reason: 'source_unavailable', retryable });
}

function fetchSource(source: SourceRead, signal: AbortSignal): Promise<string | null> {
  const { kind } = source;
  const url = sourceUrl(kind === 'advanced' ? advancedPath : source.path, kind);
  const body =
    kind === 'advanced' ? source.body : kind === 'document' ? '{"isRawHtml":false}' : undefined;
  const pacer = kind === 'harvest' ? harvest : website;
  return withRetry(
    ({ signal: attemptSignal }) =>
      pacer.run(
        async (gateSignal) => {
          const readSignal = AbortSignal.any([
            gateSignal,
            AbortSignal.timeout(kind === 'atom' ? 22_000 : 8_000),
          ]);
          try {
            await assertPublicDns(url.hostname, readSignal);
            const headers = new Headers({
              Accept: accept[kind],
              'Accept-Language': 'da',
              'User-Agent':
                'denmark-legislation-mcp-server (+https://github.com/cyanheads/denmark-legislation-mcp-server)',
            });
            if (body !== undefined) headers.set('Content-Type', 'application/json');
            const response = await fetch(url, {
              headers,
              signal: readSignal,
              redirect: 'manual',
              ...(body !== undefined ? { method: 'POST', body } : {}),
            });
            if (!response.ok) {
              await response.body?.cancel();
              if (
                response.status === 404 &&
                ((url.pathname.startsWith('/eli/') && kind !== 'atom') || kind === 'document')
              )
                return null;
              const data = {
                status: response.status,
                retryable: transientStatuses.has(response.status),
                ...(response.headers.has('retry-after')
                  ? { retryAfter: response.headers.get('retry-after') }
                  : {}),
              };
              if (response.status === 429)
                throw rateLimited('Retsinformation limited requests to this source.', {
                  ...data,
                  reason: 'source_rate_limited',
                });
              throw serviceUnavailable(`Retsinformation returned HTTP ${response.status}.`, {
                ...data,
                reason: 'source_unavailable',
              });
            }
            const contentType =
              response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
            const expected =
              kind === 'xml' || kind === 'atom'
                ? ['application/xml', 'text/xml', 'application/atom+xml']
                : ['application/json', 'application/ld+json'];
            if (!expected.includes(contentType)) {
              await response.body?.cancel();
              throw unavailable(
                'Retsinformation returned an unexpected document format.',
                contentType === 'text/html',
              );
            }
            return await response.text();
          } catch (error) {
            gateSignal.throwIfAborted();
            if (error instanceof McpError) throw error;
            throw serviceUnavailable(
              'Retsinformation could not complete the source read.',
              { reason: 'source_unavailable', retryable: true },
              { cause: error },
            );
          }
        },
        { signal: attemptSignal },
      ),
    {
      operation: 'retsinformation-read',
      signal,
      deadlineMs: 45_000,
      maxRetries: 1,
      baseDelayMs: 300,
      maxDelayMs: 3000,
    },
  );
}

interface Flight {
  controller: AbortController;
  promise: Promise<string | null>;
  readers: number;
}
const flights = new Map<string, Flight>();
const cache = new Map<string, { expires: number; raw: unknown }>();
/** Release queued and active upstream reads during server shutdown. */
export function disposeSources(): void {
  for (const flight of flights.values()) flight.controller.abort();
  website.dispose();
  harvest.dispose();
  invalidateSource();
}
let revision = 0;

/** A feed change invalidates derived views, including graphs indexed by an internal numeric ID. */
export function sourceRevision(): number {
  return revision;
}

/** Invalidate identity and graph data when a refreshed feed reports a change. */
export function invalidateSource(): void {
  revision++;
  cache.clear();
}

async function read(source: SourceRead, request: RequestContext): Promise<string | null> {
  const key = `${revision}:${source.kind}:${source.kind === 'advanced' ? source.body : source.path}`;
  const signal = request.signal;
  signal.throwIfAborted();
  let existing = flights.get(key);
  if (!existing) {
    const controller = new AbortController();
    const promise = fetchSource(source, controller.signal).finally(() => {
      if (flights.get(key)?.controller === controller) flights.delete(key);
    });
    existing = { controller, readers: 0, promise };
    flights.set(key, existing);
  }
  const flight = existing;
  flight.readers++;
  const cancelled = Promise.withResolvers<never>();
  const onAbort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([flight.promise, cancelled.promise]);
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (--flight.readers === 0 && flights.get(key) === flight) {
      flights.delete(key);
      flight.controller.abort();
    }
  }
}

function parseJson(text: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // The parser's message quotes publisher bytes, so it stays out of the error's logged cause.
    throw unavailable('Retsinformation returned malformed JSON.', false);
  }
  if (parsed === null) throw unavailable('Retsinformation returned a null JSON document.', false);
  return parsed;
}

/** JSON routes return null for confirmed missing ELI resources. */
export async function readJson(
  path: string,
  request: RequestContext,
  kind: 'json' | 'document' | 'harvest' = 'json',
): Promise<unknown> {
  const text = await read({ path, kind }, request);
  return text === null ? null : parseJson(text);
}

/** POST a read-only search to the fixed advanced endpoint under the website request budget. */
export async function readAdvancedSearch(body: string, request: RequestContext): Promise<unknown> {
  const text = await read({ kind: 'advanced', body }, request);
  return text === null ? null : parseJson(text);
}

/** Cache a JSON graph only after its adapter verifies shape and identity. */
export async function readValidatedJson<T>(
  path: string,
  request: RequestContext,
  validate: (raw: unknown) => T,
): Promise<T | null> {
  request.signal.throwIfAborted();
  const startedAtRevision = revision;
  const cached = cache.get(path);
  cache.delete(path);
  if (cached && cached.expires > Date.now()) {
    const result = cached.raw === null ? null : validate(cached.raw);
    cache.set(path, cached);
    return result;
  }

  const raw = await readJson(path, request);
  request.signal.throwIfAborted();
  const result = raw === null ? null : validate(raw);
  if (revision === startedAtRevision && (raw === null || result !== null)) {
    cache.set(path, { raw, expires: Date.now() + (raw === null ? 30_000 : 900_000) });
    const oldest = cache.keys().next();
    if (cache.size > 128 && !oldest.done) cache.delete(oldest.value);
  }
  return result;
}

/** Decode XML/Atom bytes as UTF-8, including feeds with a stale encoding declaration. */
export function readText(
  path: string,
  request: RequestContext,
  kind: 'xml' | 'atom',
): Promise<string | null> {
  return read({ path, kind }, request);
}
