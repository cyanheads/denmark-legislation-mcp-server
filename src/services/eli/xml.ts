/**
 * @fileoverview Read the LexDania representation of a verified ELI record.
 * @module services/eli/xml
 */

import { validationError } from '@cyanheads/mcp-ts-core/errors';

import { type RequestContext, readText } from '../retsinformation-http/source.js';
import type { Eli } from './document-summary.js';
import { parseEli } from './identifier.js';

/** A decoded LexDania document and its source URL. */
export interface XmlSource {
  text: string;
  url: string;
}

/** Read the canonical XML representation; null indicates an authoritative format miss. */
export async function xml(eli: Eli, request: RequestContext): Promise<XmlSource | null> {
  const canonical = parseEli(eli.eli_path);
  if (!canonical)
    throw validationError('Use a canonical Retsinformation ELI for XML.', {
      reason: 'invalid_identifier',
    });
  const text = await readText(`${canonical.eli_path}/xml`, request, 'xml');
  return text === null ? null : { text, url: `${canonical.eli_uri}/xml` };
}
