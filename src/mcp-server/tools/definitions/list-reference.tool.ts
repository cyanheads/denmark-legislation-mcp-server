/**
 * @fileoverview Offline reference vocabulary for Danish legislation tools.
 * @module mcp-server/tools/definitions/list-reference.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { markdownLink } from '@cyanheads/mcp-ts-core/utils';
import {
  reference,
  referenceEntrySchema,
  referenceTopicSchema,
} from '../../../services/reference/reference.js';

/** List accepted filters, identifier formats, or source coverage. */
export const listReferenceTool = tool('dklaw_list_reference', {
  title: 'List Danish legislation reference',
  description:
    'Look up document types, ministries, publication media, search syntax, citation and provision formats, source status, change reasons or corpus coverage. Use document_types and ministries to choose filters for dklaw_search_documents and dklaw_track_changes. Use search_syntax for full-text query operators.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  input: z.object({
    topic: referenceTopicSchema.describe('Reference topic to list.'),
  }),
  output: z.object({
    topic: referenceTopicSchema.describe('Requested reference topic.'),
    entries: z.array(referenceEntrySchema).describe('Reference rows for the requested topic.'),
    source: z.string().describe('URL of the relevant Retsinformation source.'),
  }),
  handler: (input) => reference(input.topic),
  format: ({ topic, entries, source }) => [
    { type: 'text', text: `\`\`\`json\n${JSON.stringify({ topic, entries }, null, 2)}\n\`\`\`` },
    { type: 'text', text: `source: ${markdownLink(source, source)}` },
  ],
});
