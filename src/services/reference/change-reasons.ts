/**
 * @fileoverview Public change-feed reasons from the Retsinformation harvest contract.
 * @module services/reference/change-reasons
 */

import { z } from '@cyanheads/mcp-ts-core';

const reasons = {
  Unknown: 'The publisher did not identify the change.',
  DocumentMetadataChanged: 'Document metadata changed.',
  DocumentContentChanged: 'Document content changed.',
  DocumentMetadataChangedAndDocumentContentChanged: 'Document metadata and content changed.',
  NewDocument: 'Retsinformation added the document.',
  RemovedDocument: 'Retsinformation removed the document. Its ELI may no longer resolve.',
} as const;

/** Source reason values accepted as change filters. */
export const changeReasonSchema = z.enum(
  Object.keys(reasons) as [keyof typeof reasons, ...(keyof typeof reasons)[]],
);

/** Reference row explaining one source change reason. */
export const changeReasonReferenceSchema = z.object({
  reason: changeReasonSchema.describe('Source reason value accepted by dklaw_track_changes.'),
  meaning: z.string().describe('Meaning of the source reason.'),
});

/** Recognized harvest reason values and their meanings. */
export const changeReasons = changeReasonSchema.options.map((reason) => ({
  reason,
  meaning: reasons[reason],
}));
