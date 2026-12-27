/**
 * @fileoverview Offline lookup tables for document searches, citations, and source coverage.
 * @module services/reference/reference
 */

import { z } from '@cyanheads/mcp-ts-core';
import { changeReasonReferenceSchema, changeReasons } from './change-reasons.js';
import { documentTypeReferenceSchema, documentTypes } from './document-types.js';
import { mediumReferenceSchema, publicationMedia } from './media.js';
import { ministries, ministryReferenceSchema } from './ministries.js';

const grammarSchema = z.object({
  form: z.string().describe('Accepted identifier or address form.'),
  grammar: z.string().describe('Syntax and interpretation of this form.'),
  examples: z.array(z.string()).describe('Example values in accepted or normalized forms.'),
});
const statusSchema = z.object({
  status: z.string().describe('Published text status or historical cause name.'),
  code: z.int().optional().describe('Verified website historical cause code.'),
  meaning: z.string().describe('Interpretation of this state.'),
});
const coverageSchema = z.object({
  scope: z.string().describe('Corpus category or source capability described by this row.'),
  as_of: z.iso.date().optional().describe('Date of the supplied snapshot.'),
  approximate_count: z
    .int()
    .nonnegative()
    .optional()
    .describe('Approximate number of indexed records on the snapshot date.'),
  meaning: z.string().describe('Source scope or coverage limitation.'),
});

const eliDocumentation = 'https://www.retsinformation.dk/static/eli-parameters-documentation.json';
const origin = 'https://www.retsinformation.dk';
const identifiers: z.infer<typeof grammarSchema>[] = [
  {
    form: 'canonical_eli',
    grammar:
      'Use /eli/{medium}/{year}/{number} for lta, ltb, ltc, mt, retsinfo, and fob. The initial slash is optional on all eli/ paths, including aliases. Positive fob numbers can include leading zeroes. Use /eli/ft/{accession} for Folketing documents. Full links and links without a scheme on retsinformation.dk or www.retsinformation.dk accept recognized format suffixes.',
    examples: [
      '/eli/lta/2024/289',
      'eli/lta/2018/502',
      'https://www.retsinformation.dk/eli/lta/2024/289',
      '/eli/ft/202312L00079',
      '/eli/fob/2026/10',
      '/eli/fob/2019/0501',
    ],
  },
  {
    form: 'accession',
    grammar:
      'Use an accession number or /eli/accn/{accession}. Letters are normalized to uppercase.',
    examples: ['A20240028929', '20171XX00134', '/eli/accn/A20240028929'],
  },
  {
    form: 'exact_date_eli',
    grammar:
      'Use /eli/regel/{type}/{YYYY}/{MM}/{DD}/{number} for rules and /eli/afgoerelse/{type}/{YYYY}/{MM}/{DD}/{number} for decisions. Rule types are lov, lbk, bek, cir, and and, which each cover related types, and lovh, lovc, lbkh, bekh, bekc, beki, andh, andc, andi, cirh, cir1h, circ, cir1c, angi, abk, abr, vej, skr, cis, bki, fin, ltb, and dskh. Decision types are ken, afg, udt, and dom. Month and day can omit the leading zero. The date is the signing date.',
    examples: [
      '/eli/regel/lov/2018/05/23/502',
      '/eli/regel/lbk/2024/03/08/289',
      '/eli/regel/lovh/2015/5/4/573',
      '/eli/afgoerelse/ken/2026/11/17/10354',
    ],
  },
  {
    form: 'danish_citation',
    grammar:
      'Send a type, number, and signing date. Rule types are lov, LBK or lovbekendtgørelse, bek or bekendtgørelse, cir or cirkulære, CIR1H, CIR1Æ, and or anordning, ABK or anordningsbekendtgørelse, CIS or cirkulæreskrivelse, VEJ or vejledning, SKR or skrivelse, ANG, ÅBR, BKI, FIN, LTB, and DSK. Decision types are KEN, AFG, UDT, and DOM. Use a Danish month name, D/M/YYYY, D.M.YYYY, D-M-YYYY, or YYYY-MM-DD. In day-first dates, either day or month can have a leading zero. Use the same separator throughout. Add a terminal § address to retrieve a reusable provision address.',
    examples: [
      'lov nr. 502 af 23. maj 2018',
      'LBK nr 289 af 08/03/2024',
      'LBK nr 289 af 8-3-2024',
      'LBK nr 289 af 8.3.2024 § 1',
      'VEJ nr 9538 af 02/07/2018',
      'KEN nr 10354 af 17/11/2026',
    ],
  },
  {
    form: 'number_and_year',
    grammar:
      'Give the rule or decision type, its number and year. Use a slash, af or fra before the year. Choose a canonical ELI if several records match.',
    examples: ['LBK 289/2024', 'lov nr. 502 af 2018', 'LOV nr 502 fra 2018'],
  },
  {
    form: 'bill_session',
    grammar:
      'For an introduced bill, use the session and LSF number from short_name, including the letter for a split bill. A parliamentary year alone can span two sessions and return candidates.',
    examples: ['2024/1 LSF 141', 'L 141 (2024-25)', '2022/2 LSF 30', '1995/1 LSF 267 A'],
  },
  {
    form: 'ombudsman_citation',
    grammar:
      'Send FOU for opinions, ISP for inspections, or EDP for own-initiative inquiries, followed by nr and the number as printed, {YYYY}.{number}, keeping its leading zeroes. It resolves to /eli/fob/{YYYY}/{number} only when that document has the cited type, follow-ups included.',
    examples: ['FOU nr 2026.2', 'ISP nr 2012.0330', 'EDP nr 2008.507'],
  },
  {
    form: 'popular_title',
    grammar:
      'Send the exact popular title used by the publisher. Citation lookup searches current texts first and includes historical texts only when no current title matches. To see both, search the exact popular_title with status all in dklaw_search_documents. For a citation, put the address after the title or before i and the identifier. A genitive title before § is tried without its final s only after an exact title miss.',
    examples: [
      'Databeskyttelsesloven',
      'Retsplejeloven',
      'databeskyttelseslovens § 12',
      '§ 12 i databeskyttelsesloven',
    ],
  },
];
const searchSyntax: z.infer<typeof grammarSchema>[] = [
  {
    form: 'boolean',
    grammar:
      'Space-separated terms match any term by default, as with OR. Use AND to require both terms. Put uppercase AND or OR between terms or phrases. Standalone uppercase NOT is unsupported. Use -term to exclude a word.',
    examples: ['persondata behandling', 'persondata OR behandling', 'persondata AND behandling'],
  },
  {
    form: 'required_or_excluded_term',
    grammar:
      'Prefix a term with + to require it or - to exclude it. Use a single sign attached to the term.',
    examples: ['+persondata +behandling', 'behandling -persondata'],
  },
  {
    form: 'phrase',
    grammar:
      'Enclose consecutive words in double quotes to search for a phrase. Straight quotes, typographic double quotes and guillemets in either order are accepted.',
    examples: ['"behandling af persondata"', '»behandling af persondata«'],
  },
  {
    form: 'prefix',
    grammar:
      'In ordinary query searches without title or bill_status, append * to match indexed words that start with the given prefix.',
    examples: ['persondat*'],
  },
  {
    form: 'advanced_search',
    grammar:
      'With title or bill_status, each of title and query takes one word or a double-quoted phrase. A trailing * on a title word does not guarantee prefix expansion. Remove both filters for Boolean queries. Parliamentary status also covers documents other than bills. For introduced bills, combine bill_status with document_types ["lsfl"].',
    examples: ['gebyr*', '"behandling af persondata"'],
  },
];
const provisions: z.infer<typeof grammarSchema>[] = [
  {
    form: 'section',
    grammar:
      'Start with § and a section number, optionally with a letter. Narrow in this order with stk. (subsection), nr. (item), and litra (letter). A terminal period, as in outline labels, is ignored. A section the source publishes only inside a repealed §§ range returns that range.',
    examples: ['§ 1', '§ 1 a', '§ 21 b.', '§ 4, stk. 2, nr. 1, litra a'],
  },
  {
    form: 'section_range',
    grammar:
      'Use § or §§ for a range the source publishes as one element. Either bound can have a letter. A pair joined by og covers only the two named sections. A grouped section or subsection returns the shared text for any member.',
    examples: ['§§ 166-167', '§§ 745-745 b.', '§ 328-337.', '§§ 15 c og 15 d.'],
  },
  {
    form: 'sentence',
    grammar:
      'End a section, subsection, item or letter address with a sentence qualifier. Citation lookup keeps it. The reader returns the containing unit without splitting or verifying individual sentences.',
    examples: ['§ 12, stk. 1, 2. pkt.', '§ 2, 1. og 2. pkt.', '§ 2, 1.-3. pkt.'],
  },
  {
    form: 'chapter',
    grammar:
      'Send Kapitel followed by its number, optionally with a letter, or by its Roman numeral or single letter. If several chapters share the label, use the exact outline selector supplied by dklaw_get_document.',
    examples: ['Kapitel 3', 'Kapitel 3 a'],
  },
  {
    form: 'annex',
    grammar:
      'Send Bilag followed by its number, optionally with a letter, or by its Roman numeral or single letter. You can also copy an exact outline selector.',
    examples: ['Bilag 1', 'Bilag A'],
  },
  {
    form: 'selector',
    grammar:
      'Copy a versioned selector from dklaw_get_document or dklaw_get_provisions. In dklaw_get_document, use outline provisions to page exact provision selectors and section_selector to narrow the list. To read text with dklaw_get_provisions, use the result’s canonical ELI as document and version as_given. Send next_offset as offset to continue a text page. For the first page of the whole text, use selector body.',
    examples: ['body'],
  },
];
const status: z.infer<typeof statusSchema>[] = [
  {
    status: 'current',
    meaning:
      'Search includes only documents the publisher does not flag as historical. The current-text flag describes the published document version.',
  },
  {
    status: 'all',
    meaning:
      'Search also includes historical versions. A historical document may have been superseded by a consolidation. Read the metadata and commencement provisions to assess legal effect.',
  },
  {
    status: 'own_validity_provision',
    code: 30,
    meaning: 'Historical under the document’s own validity provision.',
  },
  { status: 'desuetude', code: 40, meaning: 'Historical due to desuetude.' },
  {
    status: 'cause_note',
    code: 50,
    meaning: 'The publisher records the cause in the historical cause note.',
  },
  { status: 'sunset_clause', code: 70, meaning: 'Historical under a sunset clause.' },
  {
    status: 'unlabeled',
    meaning:
      'Other codes, including 20, have no verified website label. The integer supplied by the publisher is retained.',
  },
];
const corpusDate = '2026-11-29';
/** The website defines four historical causes and leaves other numeric codes unlabeled. */
export function historicalCauseLabel(code: number): string | undefined {
  return status.find((entry) => entry.code === code)?.status;
}
const coverage: z.infer<typeof coverageSchema>[] = [
  {
    scope: 'rules',
    as_of: corpusDate,
    approximate_count: 112_036,
    meaning: 'Acts, consolidated acts, executive orders, and related rules or guidance.',
  },
  {
    scope: 'decisions',
    as_of: corpusDate,
    approximate_count: 38_080,
    meaning:
      'Decisions including final administrative decisions and other source-selected records.',
  },
  {
    scope: 'folketing',
    as_of: corpusDate,
    approximate_count: 41_855,
    meaning: 'Bills, motions, committee reports, and other Folketing documents.',
  },
  {
    scope: 'ombudsman',
    as_of: corpusDate,
    approximate_count: 2_872,
    meaning: 'Published Ombudsman opinions, inspections, and own-initiative inquiries.',
  },
  {
    scope: 'lex_dania',
    meaning:
      'LexDania XML content is available for publications after 2007-09-24. Earlier documents may have only XML metadata and can be read as legacy HTML when available.',
  },
  {
    scope: 'change_feed',
    meaning:
      'The Atom feed holds each document’s latest source change within its rolling coverage. Change dates describe source loads. For publication dates and historical windows, use dklaw_track_changes with kind published.',
  },
  {
    scope: 'court_case_law',
    meaning:
      'Danish court case law belongs to the separate Domsdatabasen corpus. Retsinformation includes some individual records classed as judgments.',
  },
];

const topics = {
  document_types: {
    entries: [...documentTypes],
    source: `${origin}/api/documentClassificationfilter`,
  },
  media: { entries: publicationMedia, source: `${origin}/api/eli/routing-data` },
  ministries: { entries: ministries, source: `${origin}/api/ressort` },
  identifiers: { entries: identifiers, source: eliDocumentation },
  search_syntax: { entries: searchSyntax, source: `${origin}/documents` },
  provisions: { entries: provisions, source: eliDocumentation },
  status: { entries: status, source: origin },
  change_reasons: {
    entries: changeReasons,
    source: 'https://api.retsinformation.dk/swagger/v1/swagger.json',
  },
  coverage: { entries: coverage, source: `${origin}/eli/about` },
};

/** Topics supported by the offline vocabulary lookup. */
export const referenceTopicSchema = z.enum(
  Object.keys(topics) as [keyof typeof topics, ...(keyof typeof topics)[]],
);

/** The strongly shaped rows from all offline reference topics. */
export const referenceEntrySchema = z
  .union([
    documentTypeReferenceSchema.describe('Document type filter vocabulary.'),
    mediumReferenceSchema.describe('Publication medium vocabulary.'),
    ministryReferenceSchema.describe('Ministry or authority filter vocabulary.'),
    grammarSchema.describe('Identifier, provision address, or search syntax form.'),
    statusSchema.describe('Published text status or historical cause.'),
    changeReasonReferenceSchema.describe('Change-feed reason.'),
    coverageSchema.describe('Source or corpus coverage.'),
  ])
  .describe('Reference entry for the selected topic.');

/** Read the offline entries for one topic, with the applicable upstream reference URL. */
export function reference(topic: z.infer<typeof referenceTopicSchema>) {
  return { topic, ...topics[topic] };
}
