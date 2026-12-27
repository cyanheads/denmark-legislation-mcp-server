/**
 * @fileoverview Resolve website document IDs and read notes, legacy text and parliamentary history.
 * @module services/website/document
 */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { EliMetadata } from '../eli/metadata.js';
import { metadataText } from '../eli/metadata-text.js';
import { type RequestContext, readJson } from '../retsinformation-http/source.js';
import { cachedSearchId, rememberWebsiteId, search } from './search.js';

const caseStep = z.object({
  shortName: z.string(),
  title: z.string(),
  presentationName: z.string(),
  documentTypeId: z.number().int().optional(),
  eliUri: z.string().nullish(),
  externalLink: z.string().nullish(),
});
const detail = z
  .array(
    z.object({
      id: z.int().positive(),
      accessionNumber: z.string().min(1),
      shortName: z.string(),
      title: z.string().transform(metadataText),
      // A missing or malformed note list must not suppress usable HTML or history.
      editorialNotes: z.array(z.string()).optional().catch(undefined),
      isHistorical: z.boolean(),
      documentHtml: z.string().nullish(),
      historicalDate: z.string().nullish(),
      historicalCauseId: z.number().int().nullish(),
      historicalCauseNote: z.string().nullish(),
      caseHistoryReferenceGroup: z
        .array(
          z.object({
            heading: z.string(),
            stateLabel: z.string().nullish(),
            references: z.array(caseStep),
          }),
        )
        .nullish(),
    }),
  )
  .length(1);

/** The website's single-row record for one document. */
export type WebsiteDocument = z.infer<typeof detail>[number];

const documentReads = new WeakMap<RequestContext, Map<string, Promise<WebsiteDocument | null>>>();

/** Read the website record for a verified ELI; null when the website reports no such document. */
export async function websiteDocument(
  metadata: EliMetadata,
  request: RequestContext,
  readRequest = request,
): Promise<WebsiteDocument | null> {
  request.signal.throwIfAborted();
  const path = metadata.document.eli_path;
  let reads = documentReads.get(request);
  if (!reads) {
    reads = new Map();
    documentReads.set(request, reads);
  }
  let pending = reads.get(path);
  if (!pending) {
    pending = readJson(`/api/document${path}`, readRequest, 'document').then((raw) => {
      if (raw === null) return null;
      const result = detail.safeParse(raw);
      const row = result.success ? result.data[0] : undefined;
      if (!row) throw invalidDocument();
      return row;
    });
    reads.set(path, pending);
  }
  const row = await pending;
  if (row && metadata.document.accession && row.accessionNumber !== metadata.document.accession) {
    throw invalidDocument();
  }
  return row;
}

function invalidDocument() {
  return serviceUnavailable(
    'The website document did not match the requested Retsinformation record.',
    { reason: 'source_unavailable', retryable: false },
  );
}

/** Use a known XML ID or search row before requesting an entire HTML document for its numeric ID. */
export async function internalId(
  metadata: EliMetadata,
  request: RequestContext,
  knownXmlId?: number,
): Promise<number> {
  const path = metadata.document.eli_path;
  const known = knownXmlId ?? cachedSearchId(path);
  if (known !== undefined) return known;
  const year = metadata.document.signed_on?.slice(0, 4);
  const typeId = metadata.document.type?.id;
  if (year && metadata.number && typeId !== undefined) {
    const query = new URLSearchParams({
      dnr: metadata.number,
      yl: year,
      yh: year,
      dt: String(typeId),
    });
    const page = await search(query, 0, 100, request);
    if (page.documents.some((row) => row.eli_path === path)) {
      const id = cachedSearchId(path);
      if (id !== undefined) return id;
    }
  }
  const row = await websiteDocument(metadata, request);
  if (!row)
    throw serviceUnavailable('The website has no internal document ID for this ELI.', {
      reason: 'source_unavailable',
    });
  rememberWebsiteId(path, row.id);
  return row.id;
}
