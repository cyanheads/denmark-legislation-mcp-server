/** @fileoverview Minimal expanded ELI, LexDania and website response fixtures. */
import type { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, onTestFinished } from 'vitest';
import { origin, rendered, stubHttp } from '../discovery/http-fixture.js';

const ontology = 'http://data.europa.eu/eli/ontology#';
type Route = Response | ((init?: RequestInit) => Response);

/** Route only requests explicitly present in the fixture. */
export function publisher(routes: Record<string, Route>) {
  const unexpected: string[] = [];
  onTestFinished(() => expect(unexpected).toEqual([]));
  return stubHttp((url, init) => {
    const response = routes[url.pathname];
    if (url.origin !== origin || !response) {
      unexpected.push(url.toString());
      throw new Error(`Unexpected publisher request: ${url}`);
    }
    return typeof response === 'function' ? response(init) : response.clone();
  });
}

/** Compare the JSON text a client receives with the structured fields it can use. */
export function output(result: Awaited<ReturnType<typeof runToolContract>>) {
  expect(result.isError).not.toBe(true);
  const [first] = rendered(result);
  if (first === undefined) throw new Error('Expected a JSON text block.');
  expect(JSON.parse(first)).toEqual(result.structuredContent);
  return result.structuredContent;
}

/** Expanded LegalResource and out-of-order LegalExpression and Format nodes. */
export function eli(
  path: string,
  code: string,
  relations: Record<string, string[]> = {},
  accession?: string,
) {
  const uri = `https://retsinformation.dk${path}`;
  const expression = `${uri}/dan`;
  const format = `${expression}/xml`;
  return Response.json([
    {
      '@id': format,
      '@type': [`${ontology}Format`],
      [`${ontology}media_type`]: [
        { '@id': 'http://www.iana.org/assignments/media-types/application/xml' },
      ],
      [`${ontology}legal_value`]: [{ '@id': `${ontology}LegalValue-official` }],
    },
    {
      '@id': uri,
      '@type': [`${ontology}LegalResource`],
      [`${ontology}type_document`]: [
        { '@id': `http://www.retsinformation.dk/eli/resource/authority/type_document#${code}` },
      ],
      [`${ontology}is_realized_by`]: [{ '@value': expression }],
      ...(accession && { [`${ontology}id_local`]: [{ '@value': accession }] }),
      ...Object.fromEntries(
        Object.entries(relations).map(([predicate, paths]) => [
          ontology + predicate,
          paths.map((target) => ({ '@value': origin + target })),
        ]),
      ),
    },
    {
      '@id': expression,
      '@type': [`${ontology}LegalExpression`],
      [`${ontology}title`]: [{ '@value': 'Regler om øer og kyster' }],
      [`${ontology}is_embodied_by`]: [{ '@id': format }],
    },
  ]);
}

/** A Meta-only record is the legacy shape. Modern XML also supplies SchemaLocation and a body. */
export function lexDania(accession: string, body?: string) {
  return new Response(
    `<Dokument${body ? ' SchemaLocation="LexDania.xsd"' : ''}><Meta><AccessionNumber>${accession}</AccessionNumber><UniqueDocumentId>241483</UniqueDocumentId><DocumentType>LBK H#LOKDOK03</DocumentType><Status>Gældende</Status></Meta>${body ?? ''}</Dokument>`,
    { headers: { 'content-type': 'application/xml' } },
  );
}

/** Website document row with optional values omitted. */
export function websiteDocument(accessionNumber: string, extra: Record<string, unknown> = {}) {
  return Response.json([
    {
      id: 241483,
      accessionNumber,
      shortName: 'LBK nr 289',
      title: 'Regler om øer og kyster',
      isHistorical: false,
      ...extra,
    },
  ]);
}
