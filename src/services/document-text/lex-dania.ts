/**
 * @fileoverview Read LexDania metadata and preserve ordered publisher text.
 * @module services/document-text/lex-dania
 */

import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import { XMLParser } from 'fast-xml-parser';
import { SyntaxValidator } from 'fast-xml-validator';
import { metadataText } from '../eli/metadata-text.js';
import {
  attachmentUrl,
  buildContentTree,
  type ContentNode,
  type ContentTree,
} from './content-tree.js';
import { cleanText, exponent, superscript } from './inline-text.js';

type XmlNode = { kind: string; attributes: Map<string, string>; children: (XmlNode | string)[] };

/** Source metadata may be sparse even on modern documents. */
export interface XmlMetadata {
  accession?: string;
  celex?: string[];
  document_type?: string;
  end_date?: string;
  medium?: string;
  ministry?: string;
  parliamentary?: {
    session?: string;
    introduced_on?: string;
    first_reading_on?: string;
    second_reading_on?: string;
    third_reading_on?: string;
    introduced_by?: string;
    spokespeople?: string;
  };
  published_on?: string;
  signatories?: string[];
  signed_on?: string;
  start_date?: string;
  status?: string;
  stopped_being_current_at?: string;
  title?: string;
  website_id?: number;
}

/** An explicit, later-amendment reference reported by the legal publisher. */
export interface XmlChange {
  accession?: string;
  signed_on?: string;
  title?: string;
}

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  trimValues: false,
  parseTagValue: false,
  processEntities: false,
  cdataPropName: '#cdata',
});
const escapedCharacters = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);
const inlineKinds = new Set([
  'Char',
  'Explicatus',
  'A',
  'ARef',
  'Link',
  'Hyperlink',
  'Billede',
  'Img',
]);
const skippedKinds = new Set(['script', 'style']);

function decodeXml(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#x[\da-fA-F]+|#\d+);/g, (whole, entity: string) => {
    if (!entity.startsWith('#')) return escapedCharacters.get(entity) ?? whole;
    const point = entity.startsWith('#x')
      ? Number.parseInt(entity.slice(2), 16)
      : Number(entity.slice(1));
    return point > 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff)
      ? String.fromCodePoint(point)
      : whole;
  });
}

function readOrdered(input: unknown): (XmlNode | string)[] {
  if (!Array.isArray(input))
    throw serializationError('Retsinformation returned an invalid XML content tree.');
  const nodes: (XmlNode | string)[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== 'object')
      throw serializationError('Retsinformation returned an invalid XML element.');
    for (const [name, value] of Object.entries(entry)) {
      if (name === ':@' || name.startsWith('?')) continue;
      if (name === '#text' && typeof value === 'string') {
        nodes.push(cleanText(decodeXml(value)));
        continue;
      }
      if (name === '#cdata' && Array.isArray(value) && typeof value[0]?.['#text'] === 'string') {
        nodes.push(cleanText(value[0]['#text']));
        continue;
      }
      const attributes = new Map<string, string>();
      const rawAttributes: unknown = entry[':@'];
      if (rawAttributes && typeof rawAttributes === 'object') {
        for (const [key, attribute] of Object.entries(rawAttributes)) {
          if (typeof attribute === 'string')
            attributes.set(key.split(':').at(-1) ?? key, decodeXml(attribute));
        }
      }
      nodes.push({
        kind: name.split(':').at(-1) ?? name,
        attributes,
        children: readOrdered(value),
      });
    }
  }
  return nodes;
}

function elements(node: XmlNode, kind: string): XmlNode[] {
  return node.children.filter(
    (child): child is XmlNode => typeof child !== 'string' && child.kind === kind,
  );
}

function textOf(node: XmlNode): string {
  return node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');
}

function fieldText(node: XmlNode, kind: string): string | undefined {
  const child = elements(node, kind)[0];
  return child && (textOf(child).trim() || undefined);
}

function readMetadata(meta: XmlNode): XmlMetadata {
  const fields = {
    accession: 'AccessionNumber',
    document_type: 'DocumentType',
    signed_on: 'DiesSigni',
    published_on: 'DiesEdicti',
    status: 'Status',
    ministry: 'Ministry',
    medium: 'AnnouncedIn',
    start_date: 'StartDate',
    end_date: 'EndDate',
    stopped_being_current_at: 'DateOfHistoricMark',
  };
  const parliamentaryFields = {
    session: 'ParliamentarySession',
    introduced_on: 'DateOfIntroduction',
    first_reading_on: 'DateOfFirstReading',
    second_reading_on: 'DateOfSecondReading',
    third_reading_on: 'DateOfThirdReading',
    introduced_by: 'IntroducedBy',
    spokespeople: 'SpokesmenDuringFirstReading',
  };
  const metadata: XmlMetadata = {};
  const title = fieldText(meta, 'DocumentTitle');
  if (title) metadata.title = metadataText(title);
  for (const [key, element] of Object.entries(fields)) {
    const value = fieldText(meta, element);
    if (value) Object.assign(metadata, { [key]: value });
  }
  const parliamentary: NonNullable<XmlMetadata['parliamentary']> = {};
  for (const [key, element] of Object.entries(parliamentaryFields)) {
    const value = fieldText(meta, element);
    if (value) Object.assign(parliamentary, { [key]: value });
  }
  if (Object.keys(parliamentary).length) metadata.parliamentary = parliamentary;
  const id = fieldText(meta, 'UniqueDocumentId');
  if (id && /^\d+$/.test(id) && Number.isSafeInteger(Number(id))) metadata.website_id = Number(id);
  const signatories = elements(meta, 'Signature')
    .map((node) => metadataText(textOf(node).trim()))
    .filter(Boolean);
  if (signatories.length) metadata.signatories = signatories;
  const celex = elements(meta, 'EuReferences')
    .map((node) => textOf(node).trim())
    .filter(Boolean);
  if (celex.length) metadata.celex = celex;
  return metadata;
}

function readChanges(meta: XmlNode, documentType: string | undefined): XmlChange[] {
  if (
    !documentType ||
    !/^(?:LOV|LBK|BEK)(?:\s|$)|^(?:Lov|Lovbekendtgørelse|Bekendtgørelse)$/i.test(documentType)
  )
    return [];
  const references = new Map<string, XmlChange>();
  for (const change of elements(meta, 'Change')) {
    const id = change.attributes.get('id');
    if (id) references.set(id, {});
  }
  for (const node of meta.children) {
    if (typeof node === 'string') continue;
    const id = node.attributes.get('REFid');
    const change = id && references.get(id);
    if (!change) continue;
    const value = textOf(node).trim();
    if (!value) continue;
    if (node.kind === 'Ref_Accn') change.accession = value;
    if (node.kind === 'Ref_Af') change.signed_on = value;
    if (node.kind === 'Ref_Text') change.title = metadataText(value);
  }
  return [...references.values()].filter((change) => Object.keys(change).length > 0);
}

function convert(
  node: XmlNode,
  noteIds: Map<string, number>,
  documentId: number | undefined,
  indent = '',
): ContentNode {
  const label = fieldText(node, 'Explicatus');
  const titleNode = elements(node, 'Rubrica')[0];
  const title = titleNode?.children
    .map((child) => (typeof child === 'string' ? child.trim() : textOf(child).trim()))
    .filter(Boolean)
    .join(' ');
  const localId = node.attributes.get('localId');
  const listStyle = node.attributes.get('formaInd');
  const url =
    node.attributes.get('href') ??
    node.attributes.get('Href') ??
    node.attributes.get('src') ??
    node.attributes.get('Src');
  const alt = node.attributes.get('alt') ?? node.attributes.get('Alt');
  const rowSpan = node.attributes.get('rowspan');
  const colSpan = node.attributes.get('colspan');
  const indentation = node.attributes.get('formaForma');
  const lineIndent = indentation === 'Tab1' || indentation === 'NormalInd' ? `${indent}  ` : indent;
  const id = node.attributes.get('id');
  const refId = node.attributes.get('REFid') ?? node.attributes.get('refId');
  const noteId = node.kind === 'Nota' && id ? noteIds.get(id) : undefined;
  const noteRef = refId ? noteIds.get(refId) : undefined;
  const power =
    node.kind === 'Char' && noteRef === undefined && superscript(node.attributes.get('formaChar'));
  const children: (ContentNode | string)[] = [];
  for (const child of node.children) {
    if (typeof child === 'string') {
      if (
        child.trim() ||
        ((inlineKinds.has(node.kind) || node.kind === 'Linea') && !child.includes('\n'))
      )
        children.push(child);
    } else if (!skippedKinds.has(child.kind.toLowerCase())) {
      children.push(convert(child, noteIds, documentId, lineIndent));
    }
  }
  const kind = node.kind;
  const tablePrefix =
    kind === 'Tr'
      ? 'Row:'
      : /^(Td|Th)$/.test(kind)
        ? `  Cell${rowSpan ? ` [rowspan=${rowSpan}]` : ''}${colSpan ? ` [colspan=${colSpan}]` : ''}: `
        : '';
  const prefix = tablePrefix || (kind === 'Linea' && children.length > 0 ? lineIndent : '');
  if (alt && !url) children.push(alt);
  return {
    kind,
    children:
      power && children.every((child) => typeof child === 'string') ? exponent(children) : children,
    ...(!inlineKinds.has(kind) && { block: true }),
    ...(kind === 'Nota' && { prefix: '[Note ', suffix: ']' }),
    ...(noteId !== undefined && { noteId }),
    ...(noteRef !== undefined && { noteRef }),
    ...(prefix && { prefix }),
    ...(label && { label }),
    ...(title && { title }),
    ...(localId && { localId }),
    ...(listStyle && { listStyle }),
    ...(url && { link: { url: attachmentUrl(kind, url, documentId), ...(alt && { alt }) } }),
  };
}

/** A parsed LexDania response; only a `lex_dania` result carries a text tree. */
export type ParsedLexDania = { changes: XmlChange[]; metadata: XmlMetadata } & (
  | { kind: 'lex_dania'; tree: ContentTree }
  | { kind: 'legacy_text' | 'unavailable' }
);

/** Parse validated source XML without resolving any document entities or links. */
export function parseLexDania(xml: string, canonicalEli: string): ParsedLexDania {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw serializationError('Retsinformation returned malformed or unsupported document XML.');
  }
  let raw: unknown;
  try {
    SyntaxValidator.validate(xml, { multipleRoots: false });
    raw = parser.parse(xml);
  } catch (cause) {
    throw serializationError('Retsinformation document XML could not be parsed.', undefined, {
      cause,
    });
  }
  const root = readOrdered(raw).find(
    (node): node is XmlNode => typeof node !== 'string' && node.kind === 'Dokument',
  );
  const meta = root && elements(root, 'Meta')[0];
  if (!root || !meta)
    throw serializationError('Retsinformation XML did not contain LexDania document metadata.');
  const metadata = readMetadata(meta);
  const changes = readChanges(meta, metadata.document_type);
  const body = root.children.filter((node) =>
    typeof node === 'string'
      ? node.trim().length > 0
      : node.kind !== 'Meta' && !skippedKinds.has(node.kind.toLowerCase()),
  );
  if (
    body.length === 0 &&
    !root.attributes.has('SchemaLocation') &&
    !root.attributes.has('schemaLocation')
  ) {
    return { kind: 'legacy_text', metadata, changes };
  }
  const noteIds = new Map<string, number>();
  function indexNotes(node: XmlNode | string) {
    if (typeof node === 'string') return;
    const id = node.attributes.get('id');
    if (node.kind === 'Nota' && id && !noteIds.has(id)) noteIds.set(id, noteIds.size);
    for (const child of node.children) indexNotes(child);
  }
  body.forEach(indexNotes);
  const tree = buildContentTree('lex_dania', canonicalEli, {
    kind: 'body',
    children: body.map((node) =>
      typeof node === 'string' ? node : convert(node, noteIds, metadata.website_id),
    ),
  });
  const titleKinds = new Set(['TitelGruppe', 'DokumentHoved']);
  if (
    !body.some(
      (node) =>
        typeof node === 'string' ||
        (!titleKinds.has(node.kind) && (textOf(node).trim() || node.children.length > 0)),
    ) ||
    !tree.text.trim()
  ) {
    return { kind: 'unavailable', metadata, changes };
  }
  return { kind: 'lex_dania', tree, metadata, changes };
}
