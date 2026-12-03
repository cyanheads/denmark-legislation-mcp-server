/**
 * @fileoverview Website document type vocabulary and search filter resolution.
 * @module services/reference/document-types
 */

import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';

/** Public categories corresponding to the four website classification groups. */
export const classificationSchema = z.enum(['rules', 'decisions', 'folketing', 'ombudsman']);
export type Classification = z.infer<typeof classificationSchema>;

/** A searchable type from the website classification list, joined to the ELI routing table. */
export const documentTypeReferenceSchema = z.object({
  id: z.int().positive().describe('Numeric website search type ID.'),
  code: z.string().optional().describe('Website routing code, when published.'),
  name: z.string().describe('Danish type name.'),
  english_gloss: z.string().describe('English gloss of the Danish type name.'),
  classification: classificationSchema.describe('Public classification containing this type.'),
  aliases: z.array(z.string()).describe('Other unambiguous accepted names for the type.'),
});
export type DocumentTypeReference = z.infer<typeof documentTypeReferenceSchema>;

type TypeRow = readonly [
  id: number,
  code: string | undefined,
  name: string,
  englishGloss: string,
  aliases?: readonly string[],
];

/** Joined by numeric ID from /api/documentClassificationfilter and /api/eli/routing-data. */
const typesByClassification: Record<Classification, readonly TypeRow[]> = {
  rules: [
    [10, 'lovh', 'Lov', 'Act'],
    [1480, 'ltb', 'Lovtidende B dokument', 'Law Gazette B document'],
    [20, 'lovc', 'Ændringslov', 'Amending act'],
    [30, 'lbkh', 'Lovbekendtgørelse', 'Consolidated act', ['lbk']],
    [40, 'dskh', 'Datasammenskrivning', 'Editorial consolidation'],
    [50, 'fin', 'Tekstanmærkning', 'Budget text provision'],
    [90, 'beki', 'Ikrafttræd. bekendtgørelse', 'Commencement order'],
    [120, 'andi', 'Ikrafttræd. anordning', 'Commencement decree'],
    [
      270,
      'angi',
      'Ikrafttræd. anordning (GL og FO)',
      'Commencement decree for Greenland and the Faroe Islands',
    ],
    [60, 'bekh', 'Bekendtgørelse', 'Executive order'],
    [100, 'andh', 'Anordning', 'Decree'],
    [80, 'bekc', 'Ændringsbekendtgørelse', 'Amending executive order'],
    [110, 'andc', 'Ændringsanordning', 'Amending decree'],
    [130, 'abr', 'Åbent brev', 'Open letter'],
    [140, 'cir1h', 'Cirkulære (1 sp)', 'Circular (one column)'],
    [150, 'cirh', 'Cirkulære (2 sp)', 'Circular (two columns)'],
    [160, 'cir1c', 'Ændr.cirkulære (1 sp)', 'Amending circular (one column)'],
    [170, 'circ', 'Ændr.cirkulære (2 sp)', 'Amending circular (two columns)'],
    [180, 'vej', 'Vejledning', 'Guidance'],
    [200, 'skr', 'Skrivelse', 'Official letter'],
    [210, 'cis', 'Cirkulæreskrivelse', 'Circular letter'],
    [220, 'bki', 'Bekendtgørelse (international)', 'International agreement notice'],
    [1510, 'abk', 'Anordningsbekendtgørelse', 'Consolidated decree'],
    [
      1490,
      'stv',
      'Skatteministeriets store vejledninger',
      'Major Ministry of Taxation guidance',
      ['Stor vejledning'],
    ],
  ],
  decisions: [
    [230, 'afg', 'Afgørelse', 'Decision'],
    [240, 'ken', 'Endelig adm. afgørelse', 'Final administrative decision'],
    [250, 'udt', 'Udtalelse', 'Opinion'],
    [260, 'dom', 'Dom', 'Judgment'],
    [980, undefined, 'Kommentar', 'Commentary'],
  ],
  folketing: [
    [360, 'sf', 'Skriftlig fremsættelse', 'Written introduction'],
    [400, 'lsfl', 'Lovforslag som fremsat', 'Bill as introduced'],
    [380, 'sf.l', 'Skriftlig fremsættelse af lovforslag', 'Written introduction of a bill'],
    [420, 'btll', 'Betænkning  over lovforslag', 'Committee report on a bill'],
    [1530, 'btlt', 'Tilføjelse til betænkning', 'Addition to a committee report'],
    [440, 'brll', 'Beretning over lovforslag', 'Report on a bill'],
    [450, 'æf2l', 'Ændringsforslag til 2. behandling (L)', 'Amendment for a bill’s second reading'],
    [430, 'tbll', 'Tillægsbetænkning over lovforslag', 'Supplementary committee report on a bill'],
    [
      1540,
      'tblt',
      'Tilføjelse til tillægsbetænkning',
      'Addition to a supplementary committee report',
    ],
    [460, 'æf3l', 'Ændringsforslag til 3. behandling', 'Amendment for third reading'],
    [410, 'lsvl', 'Lovforslag som vedtaget', 'Bill as passed'],
    [370, 'br', 'Selvstændig beretning', 'Standalone report'],
    [480, 'bsfb', 'Beslutningsforslag som fremsat', 'Motion for resolution as introduced'],
    [
      390,
      'sf.b',
      'Skriftlig fremsættelse af besl. forslag',
      'Written introduction of a motion for resolution',
    ],
    [
      500,
      'btbb',
      'Betænkning over beslutningsforslag',
      'Committee report on a motion for resolution',
    ],
    [510, 'brbb', 'Beretning over beslutningsforslag', 'Report on a motion for resolution'],
    [
      520,
      'æf2b',
      'Ændringsforslag til 2. behandling (B)',
      'Amendment for a motion’s second reading',
    ],
    [490, 'bsvb', 'Beslutningsforslag som vedtaget', 'Motion for resolution as adopted'],
  ],
  ombudsman: [
    [300, 'fouh', 'Udtalelser', 'Ombudsman opinions'],
    [310, 'fouæ', 'Opfølgning til udtalelser', 'Follow-up to opinions'],
    [320, 'isph', 'Inspektionssager', 'Inspection cases'],
    [330, 'ispæ', 'Opfølgning til inspektionssager', 'Follow-up to inspection cases'],
    [340, 'edph', 'Egen drift-projekter', 'Own-initiative inquiries'],
    [350, 'edpæ', 'Opfølgning til egen drift-projekter', 'Follow-up to own-initiative inquiries'],
  ],
};

function resultCodeAlias(code: string | undefined): string[] {
  // ELI result rows spell the routing table's æ as C.
  return code?.includes('æ') ? [code.replaceAll('æ', 'c').toUpperCase()] : [];
}

/** Offline vocabulary in website classification order. */
export const documentTypes: readonly DocumentTypeReference[] = classificationSchema.options.flatMap(
  (classification) =>
    typesByClassification[classification].map(([id, code, name, englishGloss, aliases = []]) => ({
      id,
      ...(code && { code }),
      name,
      english_gloss: englishGloss,
      classification,
      aliases: [...aliases, ...resultCodeAlias(code)],
    })),
);

const byId = new Map(documentTypes.map((entry) => [entry.id, entry]));
const byCode = new Map<string, DocumentTypeReference>();
for (const entry of documentTypes) {
  if (!entry.code) continue;
  byCode.set(entry.code, entry);
  for (const alias of resultCodeAlias(entry.code)) byCode.set(alias.toLowerCase(), entry);
}
const orderTypeIds = documentTypes
  .filter((entry) => entry.code?.startsWith('bek'))
  .map((entry) => entry.id);
const classifications = new Map<number, Classification>([
  [10, 'rules'],
  [20, 'decisions'],
  [30, 'ombudsman'],
  [50, 'folketing'],
  [60, 'folketing'],
]);

/** Look up a known numeric document type. */
export function documentTypeById(id: number): DocumentTypeReference | undefined {
  return byId.get(id);
}

/** Look up an exact type code, ignoring the source's letter case. */
export function documentTypeByCode(code: string): DocumentTypeReference | undefined {
  return byCode.get(code.toLowerCase());
}

/** Map the website's numeric classification, distinct from its numeric document type. */
export function classificationById(id: number): Classification | undefined {
  return classifications.get(id);
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().normalize('NFC').replace(/\s+/gu, ' ');
}

function removeAccents(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '');
}

function resolveType(value: string): number {
  const name = normalizeName(value);
  const code = documentTypeByCode(name);
  if (code) return code.id;

  const findNames = (normalize: (label: string) => string) =>
    documentTypes.filter((entry) =>
      [entry.name, ...entry.aliases].some((label) => normalize(label) === normalize(value)),
    );
  const exact = findNames(normalizeName);
  const matches =
    exact.length > 0 ? exact : findNames((label) => removeAccents(normalizeName(label)));
  const [match] = matches;
  if (match && matches.length === 1) return match.id;

  throw validationError(
    matches.length > 1
      ? 'The document type name is ambiguous. Use an exact type code from dklaw_list_reference.'
      : 'Unknown document type. Use a code or exact Danish name from dklaw_list_reference.',
    {
      reason: 'invalid_filter',
      recovery: {
        hint: 'Call dklaw_list_reference with topic document_types and use an exact type code or unambiguous name.',
      },
    },
  );
}

/** Resolve types to unique search IDs, applying the classification as an intersection. */
export function resolveTypeFilters(
  types?: readonly string[],
  classification?: Classification,
): number[] | undefined {
  const ids = types?.flatMap((value) =>
    normalizeName(value) === 'bek' ? orderTypeIds : resolveType(value),
  );
  if (classification === undefined) return ids && [...new Set(ids)];
  if (ids === undefined) {
    return typesByClassification[classification].map(([id]) => id);
  }
  return [...new Set(ids)].filter((id) => documentTypeById(id)?.classification === classification);
}
