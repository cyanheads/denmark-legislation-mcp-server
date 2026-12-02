/**
 * @fileoverview Shared document identity and summary contracts.
 * @module services/eli/document-summary
 */

import { z } from '@cyanheads/mcp-ts-core';

/** Canonical Retsinformation document identity. */
export const eliSchema = z
  .object({
    eli_path: z.string().describe('Canonical Retsinformation ELI path.'),
    eli_uri: z.string().describe('Canonical Retsinformation ELI URL.'),
  })
  .describe('Canonical Retsinformation document identity.');

/** Canonical ELI path and URL. */
export type Eli = z.infer<typeof eliSchema>;

/** Document type fields explicitly supplied by a source or the reference vocabulary. */
export const documentTypeSchema = z
  .object({
    id: z.number().int().positive().optional().describe('Website search document type ID.'),
    code: z.string().optional().describe('ELI document type code.'),
    name: z.string().optional().describe('Danish document type name.'),
  })
  .describe('Document type from Retsinformation.');

/** Common document fields across Retsinformation sources. */
export const documentSummarySchema = eliSchema
  .extend({
    accession: z.string().optional().describe('Retsinformation accession number.'),
    short_name: z
      .string()
      .optional()
      .describe('Danish short citation supplied by Retsinformation.'),
    title: z.string().optional().describe('Official Danish title.'),
    popular_title: z
      .string()
      .optional()
      .describe('Popular Danish title supplied by Retsinformation.'),
    type: documentTypeSchema.optional().describe('Document type supplied by the source.'),
    classification: z.string().optional().describe('Website classification.'),
    ministry: z.string().optional().describe('Responsible ministry or authority.'),
    signed_on: z.iso.date().optional().describe('Signing calendar date.'),
    published_on: z.iso.date().optional().describe('Publication calendar date.'),
    current_text: z.boolean().optional().describe('Published current or historical text flag.'),
  })
  .describe('Document identity and available source metadata.');

/** Shared document summary fields, with source-dependent values kept optional. */
export type DocumentSummary = z.infer<typeof documentSummarySchema>;
