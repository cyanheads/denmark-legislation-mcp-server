/** @fileoverview Normalized search filters shared by both Retsinformation query formats. */
import { z } from '@cyanheads/mcp-ts-core';
import { classificationSchema } from '../reference/document-types.js';

export const statusSchema = z.enum(['current', 'all']);
export const orderSchema = z.enum(['relevance', 'newest']);
export const billStatusSchema = z.enum([
  'pending',
  'passed',
  'rejected',
  'lapsed',
  'withdrawn',
  'split',
  'report',
]);

export const appliedFiltersSchema = z
  .object({
    query: z.string().optional().describe('Applied Danish search terms.'),
    title: z.string().optional().describe('Applied title word or quoted phrase.'),
    bill_status: billStatusSchema.optional().describe('Applied parliamentary case status.'),
    popular_title: z.string().optional().describe('Applied exact popular title.'),
    document_types: z
      .array(z.string().describe('Supplied type code, name or alias.'))
      .optional()
      .describe('Requested document types.'),
    document_type_ids: z
      .array(z.int().describe('Resolved numeric website document type ID.'))
      .optional()
      .describe('Applied website type IDs after intersecting filters.'),
    classification: classificationSchema.optional().describe('Requested document category.'),
    ministry: z.string().optional().describe('Resolved Danish ministry or authority name.'),
    ministry_id: z.int().optional().describe('Applied website ministry ID.'),
    celex: z.string().optional().describe('Applied CELEX identifier in uppercase.'),
    year_from: z.int().optional().describe('Applied first signing or session year, inclusive.'),
    year_to: z.int().optional().describe('Applied last signing or session year, inclusive.'),
    published_from: z.string().optional().describe('Applied first publication date, inclusive.'),
    status: statusSchema.describe('Applied current or historical document selection.'),
    order: orderSchema.describe('Applied result order.'),
  })
  .describe('Normalized filters sent to Retsinformation, including defaults.');

export type SearchFilters = z.infer<typeof appliedFiltersSchema>;

/** Preserve repeated type IDs and ordinary full-text search syntax. */
export function ordinarySearch(filters: SearchFilters): URLSearchParams {
  const {
    query,
    popular_title: popularTitle,
    document_type_ids: documentTypeIds,
    ministry_id: ministryId,
    celex,
    year_from: yearFrom,
    year_to: yearTo,
    published_from: publishedFrom,
    status,
    order,
  } = filters;
  const params = new URLSearchParams();
  if (query) params.set('t', query);
  if (popularTitle) params.set('pttl', popularTitle);
  for (const id of documentTypeIds ?? []) params.append('dt', String(id));
  if (ministryId !== undefined) params.set('r', String(ministryId));
  if (celex) params.set('ce', celex);
  if (yearFrom !== undefined) params.set('yl', String(yearFrom));
  if (yearTo !== undefined) params.set('yh', String(yearTo));
  if (publishedFrom) params.set('dl', `${publishedFrom}T00:00:00`);
  if (status === 'current') params.set('h', 'false');
  params.set('o', order === 'relevance' ? '60' : '80');
  return params;
}
