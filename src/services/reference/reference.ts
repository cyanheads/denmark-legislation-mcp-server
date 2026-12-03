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
      'Use /eli/{medium}/{year}/{number} for lta, ltb, ltc, mt, retsinfo, and fob. Positive fob numbers can include leading zeroes. Use /eli/ft/{accession} for Folketing documents. Full links and links without a scheme on retsinformation.dk or www.retsinformation.dk accept recognized format suffixes.',
    examples: [
      '/eli/lta/2024/289',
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
      'Use /eli/regel/{type}/{YYYY}/{MM}/{DD}/{number} with lov, lbk, bek, cir, or and. The date is the signing date.',
    examples: ['/eli/regel/lov/2018/05/23/502', '/eli/regel/lbk/2024/03/08/289'],
  },
  {
    form: 'danish_citation',
    grammar:
      'Send a type, number, and signing date. Supported types are lov, LBK or lovbekendtgørelse, bek or bekendtgørelse, cir or cirkulære, and and or anordning. Use a Danish month name, D/M/YYYY, D.M.YYYY, or YYYY-MM-DD. With slashes or dots, either day or month can have a leading zero. Add a terminal § address to retrieve a reusable provision address.',
    examples: [
      'lov nr. 502 af 23. maj 2018',
      'LBK nr 289 af 08/03/2024',
      'LBK nr 289 af 8.3.2024 § 1',
    ],
  },
  {
    form: 'popular_title',
    grammar:
      'Send the exact popular title used by the publisher. Citation lookup searches current texts first and includes historical texts only when no current title matches. To see both, search the exact popular_title with status all in dklaw_search_documents.',
    examples: ['Databeskyttelsesloven', 'Retsplejeloven'],
  },
];
const searchSyntax: z.infer<typeof grammarSchema>[] = [
  {
    form: 'boolean',
    grammar:
      'Space-separated terms match any term by default, as with OR. Use AND to require both terms.',
    examples: ['persondata behandling', 'persondata OR behandling', 'persondata AND behandling'],
  },
  {
    form: 'required_or_excluded_term',
    grammar: 'Prefix a term with + to require it or - to exclude it.',
    examples: ['+persondata +behandling', 'behandling -persondata'],
  },
  {
    form: 'phrase',
    grammar: 'Enclose consecutive words in double quotes to search for a phrase.',
    examples: ['"behandling af persondata"'],
  },
  {
    form: 'prefix',
    grammar: 'Append * to match indexed words that start with the given prefix.',
    examples: ['persondat*'],
  },
];
const provisions: z.infer<typeof grammarSchema>[] = [
  {
    form: 'section',
    grammar:
      'Start with § and a section number, optionally with a letter. Narrow in this order with stk. (subsection), nr. (item), and litra (letter).',
    examples: ['§ 1', '§ 1 a', '§ 4, stk. 2, nr. 1, litra a'],
  },
  {
    form: 'chapter',
    grammar:
      'Send Kapitel followed by its label. If several chapters share the label, use the exact outline selector supplied by dklaw_get_document.',
    examples: ['Kapitel 3'],
  },
  {
    form: 'annex',
    grammar: 'Send Bilag followed by the annex label, or copy an exact outline selector.',
    examples: ['Bilag 1'],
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
