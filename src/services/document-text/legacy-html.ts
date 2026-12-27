/**
 * @fileoverview Normalize legacy publisher HTML into the ordered text model.
 * @module services/document-text/legacy-html
 */

import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import { type DefaultTreeAdapterTypes, parse } from 'parse5';
import {
  attachmentUrl,
  buildContentTree,
  type ContentNode,
  type ContentTree,
} from './content-tree.js';
import { cleanText, exponent, superscript } from './inline-text.js';

const htmlBlocks = new Set([
  'address',
  'article',
  'blockquote',
  'caption',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tfoot',
  'tr',
  'ul',
]);
const skippedTags = new Set(['head', 'script', 'style', 'template']);

function convert(
  child: DefaultTreeAdapterTypes.ChildNode,
  { preformatted = false, raised = false, note = false } = {},
): ContentNode | string | undefined {
  if (!('tagName' in child)) {
    if (!('value' in child)) return undefined;
    const cleaned = cleanText(child.value);
    return preformatted ? cleaned : cleaned.replace(/[\t\n\r\f ]+/g, ' ');
  }
  const { tagName } = child;
  const attributes = new Map(child.attrs.map(({ name, value }) => [name, value]));
  if (skippedTags.has(tagName) || (attributes.get('class') === 'bjelke' && tagName === 'div'))
    return undefined;
  if (tagName === 'br') return '\n';
  const pre = preformatted || tagName === 'pre';
  const style = attributes.get('class');
  const power = raised || tagName === 'sup' || superscript(style);
  // A TabelFod paragraph starts with a raised note key, followed by ordinary prose.
  const marker =
    style === 'TabelFod'
      ? child.childNodes.find((node) => 'tagName' in node || ('value' in node && node.value.trim()))
      : undefined;
  const content = child.childNodes.flatMap((node) => {
    const converted = convert(node, {
      preformatted: pre,
      raised: power,
      note: note || tagName === 'a' || node === marker,
    });
    return converted === undefined ? [] : [converted];
  });
  const children = content.filter((node, index) => {
    if (node !== ' ' || pre || power) return true;
    const left = content[index - 1];
    const right = content[index + 1];
    return (
      left !== undefined &&
      right !== undefined &&
      !(typeof left === 'object' && left.block) &&
      !(typeof right === 'object' && right.block)
    );
  });
  const url = attributes.get('href') ?? attributes.get('src');
  const alt = attributes.get('alt');
  const rowSpan = attributes.get('rowspan');
  const colSpan = attributes.get('colspan');
  const prefix =
    tagName === 'tr'
      ? 'Row:'
      : tagName === 'td' || tagName === 'th'
        ? `  Cell${rowSpan ? ` [rowspan=${rowSpan}]` : ''}${colSpan ? ` [colspan=${colSpan}]` : ''}: `
        : tagName === 'li'
          ? '• '
          : '';
  if (alt && !url) children.push(alt);
  return {
    kind: tagName,
    children: power && !raised && !note ? exponent(children) : children,
    ...(htmlBlocks.has(tagName) && { block: true }),
    ...(prefix && { prefix }),
    ...(url && { link: { url: attachmentUrl(tagName, url), ...(alt && { alt }) } }),
  };
}

/** Parse HTML without executing scripts or resolving links. */
export function parseLegacyHtml(html: string, canonicalEli: string): ContentTree {
  const root = parse(html);
  const children = root.childNodes.flatMap((node) => {
    const result = convert(node);
    return result === undefined ? [] : [result];
  });
  const tree = buildContentTree('legacy_text', canonicalEli, { kind: 'body', children });
  if (!tree.text.trim())
    throw serializationError('Retsinformation did not return readable legacy document text.');
  return tree;
}
