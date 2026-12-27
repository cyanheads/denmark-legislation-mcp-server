/**
 * @fileoverview Public document metadata, outline and text result schemas.
 * @module services/document/document-result
 */

import { z } from '@cyanheads/mcp-ts-core';
import { documentTypeSchema, eliSchema } from '../eli/document-summary.js';
import { eliLinkSchema, relationSchema } from '../eli/metadata.js';
import { resolutionMissSchema, resolutionSuccessSchema } from '../eli/resolve.js';

/** Shared document input and applied-version fields. */
export const documentInput = z
  .string()
  .refine((value) => Boolean(value.trim()), 'Document must not be blank.')
  .describe(
    'ELI URL or path, accession number, dated or number/year citation such as LBK 289/2024, bill such as 2024/1 LSF 141, Ombudsman citation such as FOU nr 2026.2, or exact popular title.',
  );
export const documentVersion = z.enum(['as_given', 'current']);

const optionalText = (description: string) => z.string().optional().describe(description);
const stringList = (description: string) => z.array(z.string()).describe(description);
const count = (description: string) => z.int().nonnegative().describe(description);
const guidance = z.string().describe('How to continue from this result.');
const selector = z.string().describe('Versioned text selector for dklaw_get_provisions.');
const label = z.string().describe('Source text label.');
const address = z.string().describe('Danish address supplied by the caller.');
const amendment = eliSchema
  .partial()
  .extend({
    accession: optionalText('Source accession number of the later amendment.'),
    signed_on: z.iso.date().optional().describe('Source signing date of the amendment.'),
    title: optionalText('Source title of the amendment.'),
    paragraph: optionalText(
      'Amending sections in source order, where reported. Pass each address separately in provisions on the later document, for example ["§ 3", "§ 7"] for "§ 3, § 7".',
    ),
  })
  .describe('Source citation for an amendment absent from the selected text.');
const common = resolutionSuccessSchema.extend({
  version: documentVersion.describe('Applied version selection.'),
  editorial_notes: stringList('Publisher editorial notes in source order.')
    .optional()
    .describe(
      'Verbatim editorial notes for this revision, when supplied. A notice indicates if the check failed.',
    ),
  pending_amendments: z
    .array(amendment)
    .describe(
      'Later amendments absent from the selected text, with commencement to be checked separately.',
    ),
  links: z
    .array(eliLinkSchema)
    .describe('Canonical Retsinformation page and available source formats.'),
});

function flatResult<Shape extends z.ZodRawShape>(success: z.ZodObject<Shape>) {
  return success.partial().extend({
    ...resolutionMissSchema.omit({ found: true }).partial().shape,
    found: z
      .boolean()
      .describe(
        'Whether the document was resolved. True supplies document data, false supplies the miss reason and guidance.',
      ),
  });
}

const part = z
  .object({
    label,
    title: optionalText('Title of the selected source section, where present.'),
    selector,
    characters: count('Normalized Unicode code points in the text.'),
  })
  .describe('One selectable source text section.');
const addressPart = part
  .extend({
    label: z
      .string()
      .describe(
        'Address that reads this part with dklaw_get_provisions, the heading path of an ambiguous candidate, or the source label where no address reaches the part.',
      ),
  })
  .describe('One selectable part of a long or ambiguous address.');
const legacyKind = z.literal('legacy_text').describe('A website HTML body stream.');
const unavailable = z
  .object({
    kind: z.literal('unavailable').describe('Applicable source text is unavailable.'),
    guidance,
  })
  .describe('Unavailable text with recovery guidance.');
const outline = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('lex_dania').describe('Structured LexDania outline.'),
      sections: z
        .array(
          part
            .extend({
              kind: z.string().describe('LexDania element name of this heading or body group.'),
              first_provision: optionalText('First nested provision label.'),
              last_provision: optionalText('Last nested provision label.'),
            })
            .describe('One ordered section or heading.'),
        )
        .optional()
        .describe(
          'Ordered headings and ordinary body groups, present in section mode and on the first unscoped provision page.',
        ),
      provisions: z
        .array(
          part
            .extend({
              headings: stringList('Source heading path, outermost first.'),
              paragraph_count: count('Number of direct paragraphs in the provision.'),
            })
            .describe('One addressable provision.'),
        )
        .optional()
        .describe('Page of ordered main-text provisions, present only in provision mode.'),
      annexes: z.array(part).describe('Ordered source annexes.'),
      commencement: z.array(part).describe('Ordered commencement blocks.'),
      body_selector: selector,
    })
    .describe('Outline of a structured LexDania revision.'),
  z.object({ kind: legacyKind, guidance }).describe('Legacy document with body-stream guidance.'),
  unavailable,
  z
    .object({
      kind: z.literal('none').describe('The outline was omitted at the caller’s request.'),
      guidance,
    })
    .describe('Omitted outline with how to request one.'),
]);

const historyGroup = z
  .object({
    heading: z.string().describe('Danish heading of the parliamentary history group.'),
    state_label: optionalText('Source label of the parliamentary state.'),
    references: z
      .array(
        eliSchema
          .partial()
          .extend({
            short_name: z.string().describe('Short name of the parliamentary step.'),
            title: z.string().describe('Danish title of the parliamentary step.'),
            presentation_name: z
              .string()
              .describe('Source display name of the parliamentary step.'),
            type: documentTypeSchema.optional().describe('Source document type.'),
            external_url: optionalText('External parliamentary link from the source.'),
          })
          .describe('One website parliamentary step.'),
      )
      .describe('Parliamentary steps in source order.'),
  })
  .describe('One group of source parliamentary steps.');

/** Successful metadata and outline result or an ordinary resolution miss. */
export const getDocumentResult = flatResult(
  common.extend({
    metadata: z
      .object({
        signatories: stringList('Reported document signatories.')
          .optional()
          .describe('Reported document signatories.'),
        medium: optionalText('Source publication medium.'),
        celex: stringList('Reported CELEX identifiers.')
          .optional()
          .describe('Reported CELEX identifiers.'),
        in_force: optionalText('ELI in-force term supplied by the source.'),
        xml_status: optionalText('Explicit status in the LexDania metadata.'),
        xml_edition_on: z.iso
          .date()
          .optional()
          .describe('LexDania DiesEdicti calendar date, separate from graph publication date.'),
        stopped_being_current_at: optionalText(
          'Date or source-local date-time when the record became historical.',
        ),
        date_no_longer_in_force: optionalText(
          'ELI date when the record was reported as no longer in force.',
        ),
        superseded_by: eliSchema
          .optional()
          .describe('Sole corroborated same-act successor, when verified.'),
      })
      .describe('Additional verified Retsinformation metadata.'),
    outline: outline.describe('Source text structure or coverage guidance.'),
    offset: count('Applied provision row offset.'),
    limit: z.int().positive().describe('Applied provision page size.'),
    total: count('Total provisions in the selected scope.'),
    next_offset: count('Next provision row offset.')
      .nullable()
      .describe('Next provision row offset, or null at the end.'),
    relation_counts: z
      .array(
        z
          .object({
            relation: relationSchema.describe(
              'Relation dklaw_get_relations lists the counted targets under.',
            ),
            count: count('Distinct ELI JSON-LD targets listed under this relation.'),
            source: z
              .literal('eli_jsonld')
              .describe('Count provenance: targets from the ELI JSON-LD graph.'),
            tool: z
              .enum(['dklaw_get_relations', 'dklaw_list_versions'])
              .describe('Tool used to inspect the referenced records.'),
          })
          .describe('Distinct ELI targets counted for one relation.'),
      )
      .describe(
        'Distinct ELI JSON-LD targets grouped as in dklaw_get_relations. Typed groups claim basis_for links, including Ombudsman records under /eli/fob/. Website-only rows are excluded. A notice indicates when counts follow the original predicates instead.',
      ),
    bill_history: z
      .object({
        groups: z
          .array(historyGroup)
          .optional()
          .describe(
            'Source groups, including an explicit empty list when the source supplies one.',
          ),
        coverage: z
          .enum(['exact', 'unavailable'])
          .describe('Whether the website supplied its parliamentary history groups.'),
      })
      .optional()
      .describe('Website parliamentary history, when requested.'),
    historical_cause: z
      .object({
        id: z.int().describe('Source historical cause ID.'),
        label: optionalText('Known source label of the historical cause.'),
        note: optionalText('Historical cause note supplied by the source.'),
      })
      .optional()
      .describe('Reason the website marked the record historical.'),
    parliamentary_metadata: z
      .object({
        session: optionalText('Folketing session.'),
        introduced_on: optionalText('Source introduction date.'),
        first_reading_on: optionalText('Source first reading date.'),
        second_reading_on: optionalText('Source second reading date.'),
        third_reading_on: optionalText('Source third reading date.'),
        introduced_by: optionalText('Source text identifying the introducer.'),
        spokespeople: optionalText('Source text identifying parliamentary spokespeople.'),
      })
      .optional()
      .describe('Available LexDania parliamentary metadata.'),
  }),
);

const attachment = z
  .object({
    kind: z
      .enum(['link', 'image'])
      .describe('Whether the source embeds an image or links to another resource.'),
    url: z.string().describe('Attachment URL or source-relative link.'),
    label: optionalText('Source link label or image alternative text.'),
  })
  .describe('Source link or image attachment.');
const textFields = {
  text: z.string().describe('Danish publisher text with preserved line breaks.'),
  footnotes: z
    .array(
      z
        .object({
          label,
          text: z.string().describe('Source footnote text.'),
        })
        .describe('One source footnote.'),
    )
    .describe('Footnotes attached to this text.'),
  attachments: z.array(attachment).describe('Source links and images in text order.'),
};
const page = z
  .object({
    offset: count('Requested Unicode code point offset.'),
    limit: z.int().positive().describe('Maximum Unicode code points requested.'),
    total: count('Total Unicode code points in this selection.'),
    next_offset: count('Next Unicode code point offset.')
      .nullable()
      .describe('Next offset, or null at the end.'),
  })
  .describe('Pagination for the pinned text selection.');
const result = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('invalid_address').describe('The supplied address has invalid syntax.'),
        address,
        guidance,
      })
      .describe('Malformed address with syntax guidance.'),
    z
      .object({
        kind: z.literal('found').describe('The requested address was found.'),
        address,
        label,
        headings: stringList('Source heading path.'),
        ...textFields,
      })
      .describe('Text at the requested Danish address.'),
    z
      .object({
        kind: z.literal('not_found').describe('The address or selector was not found.'),
        address: address.optional().describe('Address that was not found.'),
        selector: selector.optional().describe('Selector that was not found.'),
        guidance,
      })
      .describe('A text lookup miss with recovery guidance.'),
    z
      .object({
        kind: z
          .literal('outline')
          .describe('The address has multiple candidates or a long selection.'),
        address,
        ...part.shape,
        label: z
          .string()
          .describe(
            'The containing unit’s address or the source label of a chapter, annex, grouped section or grouped subsection.',
          ),
        title: optionalText('Title of the selected chapter or section, where present.'),
        parts: z
          .array(addressPart)
          .describe(
            'Parts in source order: a long chapter lists its provisions, a long section its subsections or numbered changes, and an ambiguous address its candidates.',
          ),
      })
      .describe('Selectable parts for a long or ambiguous address.'),
    z
      .object({
        kind: z.literal('text').describe('Page of source text for the selector.'),
        selector,
        label,
        ...textFields,
        page,
      })
      .describe('One page of the selected LexDania text.'),
    z
      .object({
        kind: legacyKind,
        selector,
        text: textFields.text,
        page,
        guidance,
        attachments: textFields.attachments,
      })
      .describe('One page of the legacy HTML body stream.'),
    unavailable,
  ])
  .describe('The outcome of reading one address or selector.');

/** Successful text selection result or an ordinary resolution miss. */
export const getProvisionsResult = flatResult(
  common.extend({
    matches: z
      .array(
        z
          .object({
            label,
            headings: stringList('Headings containing this part.'),
            selector,
            occurrences: z
              .int()
              .positive()
              .describe('Non-overlapping phrase occurrences assigned to this part.'),
            excerpt: z
              .string()
              .describe('Source text around the first occurrence, with original spelling.'),
            offset: count(
              'Unicode code point offset of the first occurrence within this selector.',
            ),
          })
          .describe('One part containing the phrase.'),
      )
      .describe('Matching parts in order of first occurrence.'),
    total: count('Number of matching parts in the selected revision.'),
    next_offset: count('Next row offset for the same find phrase.')
      .nullable()
      .describe('Next find offset, or null at the end.'),
    results: z
      .array(result)
      .describe('Requested addresses in input order or one body or selector result.'),
    remaining_provisions: stringList(
      'Unprocessed addresses in input order, present when the batch exceeds ten.',
    ),
    batch_guidance: guidance,
    has_more: z
      .boolean()
      .describe(
        'Whether addresses remain, a text or match page has a next offset, or an address returned a continuation outline.',
      ),
  }),
);
