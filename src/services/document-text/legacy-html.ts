/**
 * @fileoverview Normalize legacy publisher HTML into the ordered text model.
 * @module services/document-text/legacy-html
 */

import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import { type DefaultTreeAdapterTypes, parse } from 'parse5';
import { buildContentTree, type ContentNode, type ContentTree } from './content-tree.js';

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
  preformatted = false,
): ContentNode | string | undefined {
  if (!('tagName' in child)) {
    if (!('value' in child)) return undefined;
    if (preformatted) return child.value;
    return child.value.replace(/[\t\n\r\f ]+/g, ' ');
  }
  const { tagName } = child;
  const attributes = new Map(child.attrs.map(({ name, value }) => [name, value]));
  if (skippedTags.has(tagName) || (attributes.get('class') === 'bjelke' && tagName === 'div'))
    return undefined;
  if (tagName === 'br') return '\n';
  const content = child.childNodes.flatMap((node) => {
    const converted = convert(node, preformatted || tagName === 'pre');
    return converted === undefined ? [] : [converted];
  });
  const children = content.filter((node, index) => {
    if (node !== ' ' || preformatted || tagName === 'pre') return true;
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
    children,
    ...(htmlBlocks.has(tagName) && { block: true }),
    ...(prefix && { prefix }),
    ...(url && { link: { url, ...(alt && { alt }) } }),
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
