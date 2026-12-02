/**
 * @fileoverview Resolve website document IDs and read legacy text or optional parliamentary history.
 * @module services/website/document
 */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { EliMetadata } from '../eli/metadata.js';
import { documentTypeByCode } from '../reference/document-types.js';
import { type RequestContext, readJson } from '../retsinformation-http/source.js';
import { cachedSearchId, search } from './search.js';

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
      title: z.string(),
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

export async function websiteDocument(metadata: EliMetadata, request: RequestContext) {
  const raw = await readJson(`/api/document${metadata.document.eli_path}`, request, 'document');
  if (raw === null) return null;
  const result = detail.safeParse(raw);
  const row = result.success ? result.data[0] : undefined;
  if (
    !row ||
    (metadata.document.accession && row.accessionNumber !== metadata.document.accession)
  ) {
    throw serviceUnavailable(
      'The website document did not match the requested Retsinformation record.',
      { reason: 'source_unavailable', retryable: false },
    );
  }
  return row;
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
  const type = metadata.document.type?.code && documentTypeByCode(metadata.document.type.code);
  if (year && metadata.number && type) {
    const query = new URLSearchParams({
      dnr: metadata.number,
      yl: year,
      yh: year,
      dt: String(type.id),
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
  return row.id;
}
