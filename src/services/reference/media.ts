/**
 * @fileoverview Retsinformation publication media codes and website search IDs.
 * @module services/reference/media
 */

import { z } from '@cyanheads/mcp-ts-core';

const media = {
  lta: { name: 'Lovtidende A', search_id: 1 },
  ltb: { name: 'Lovtidende B', search_id: 2 },
  ltc: { name: 'Lovtidende C', search_id: 3 },
  mt: { name: 'Ministerialtidende', search_id: 4 },
  retsinfo: { name: 'Retsinformation', search_id: 5 },
  ft: { name: 'Folketingstidende', search_id: 6 },
  fob: { name: 'Folketingets Ombudsmand', search_id: 7 },
  opo: { name: 'Offentlighedsportalen', search_id: 8 },
} as const;

/** Publication medium accepted by Retsinformation. */
export const mediumSchema = z.enum(
  Object.keys(media) as [keyof typeof media, ...(keyof typeof media)[]],
);
export type Medium = z.infer<typeof mediumSchema>;

/** Reference row linking a publication medium to its website search filter. */
export const mediumReferenceSchema = z.object({
  code: mediumSchema.describe('Publication medium code.'),
  name: z.string().describe('Danish name of the publication medium.'),
  search_id: z.int().positive().describe('Numeric publication medium used in website search.'),
});

/** Publication media in website search order. */
export const publicationMedia = mediumSchema.options.map((code) => ({ code, ...media[code] }));

/** Numeric website search filter corresponding to a verified medium code. */
export function mediumSearchId(code: Medium): number {
  return media[code].search_id;
}
