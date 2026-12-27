/**
 * @fileoverview Project official metadata, source relationships and optional parliamentary history.
 * @module services/document/document-metadata
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { ParsedLexDania } from '../document-text/lex-dania.js';
import { parseDanishDate } from '../eli/calendar.js';
import { consolidationLineage } from '../eli/consolidation-lineage.js';
import type { Eli } from '../eli/document-summary.js';
import { parseAccession, parseEli } from '../eli/identifier.js';
import { type EliMetadata, metadata, type Relation, relationSchema } from '../eli/metadata.js';
import type { ResolvedDocument } from '../eli/resolve.js';
import { eliTargetCounts, relationGroups, relationMembership } from '../graph/relations.js';
import { documentTypeById } from '../reference/document-types.js';
import { historicalCauseLabel } from '../reference/reference.js';
import type { RequestContext } from '../retsinformation-http/source.js';
import type { WebsiteDocument } from '../website/document.js';
import { isOptionalDocumentFailure, optionalRead } from './load-document-text.js';

type Match = Extract<ResolvedDocument, { found: true }>;

const isoDate = z.iso.date();
const localDateTime = z.iso.datetime({ local: true, offset: true });
function date(value: string | undefined): string | undefined {
  const result = isoDate.safeParse(value);
  return result.success ? result.data : undefined;
}

function statusDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const ordinary = date(value) ?? parseDanishDate(value, 'search') ?? parseDanishDate(value, 'eli');
  if (ordinary) return ordinary;
  const result = localDateTime.safeParse(value);
  return result.success ? result.data : undefined;
}

/** Add only explicit text status and corroborated source metadata to the resolved identity. */
function documentIdentity(match: Match, parsed?: ParsedLexDania, website?: WebsiteDocument) {
  const { document, resolved_from, notices } = match;
  const source = parsed?.metadata;
  const status = source?.status?.toLowerCase();
  const currentText =
    status === 'valid'
      ? true
      : status === 'historic' || status === 'historical'
        ? false
        : website
          ? !website.isHistorical
          : undefined;
  const accession =
    document.accession ??
    (source?.accession && parseAccession(source.accession)) ??
    website?.accessionNumber;
  const title = document.title ?? source?.title ?? website?.title;
  const ministry = document.ministry ?? source?.ministry;
  const shortName = document.short_name ?? website?.shortName;
  const signedOn = document.signed_on ?? date(source?.signed_on);
  return {
    found: true as const,
    document: {
      ...document,
      ...(accession && { accession }),
      ...(title && { title }),
      ...(ministry && { ministry }),
      ...(shortName && { short_name: shortName }),
      ...(signedOn && { signed_on: signedOn }),
      ...(currentText !== undefined && { current_text: currentText }),
    },
    resolved_from,
    notices: [...notices],
  };
}

/** Preserve graph publication semantics separately from the LexDania edition date. */
function additionalMetadata(
  graph: EliMetadata,
  parsed?: ParsedLexDania,
  website?: WebsiteDocument,
  successor?: Eli,
) {
  const source = parsed?.metadata;
  const signatories = source?.signatories ?? graph.signatories;
  const medium = graph.medium ?? source?.medium;
  const celex = source?.celex ?? graph.celex;
  const stoppedAt =
    statusDate(source?.stopped_being_current_at) ??
    graph.stopped_being_current_at ??
    statusDate(website?.historicalDate ?? undefined);
  const edition = date(source?.published_on);
  return {
    ...(signatories && { signatories }),
    ...(medium && { medium }),
    ...(celex && { celex }),
    ...(graph.in_force !== undefined && { in_force: graph.in_force }),
    ...(source?.status !== undefined && { xml_status: source.status }),
    ...(edition && { xml_edition_on: edition }),
    ...(stoppedAt && { stopped_being_current_at: stoppedAt }),
    ...(graph.date_no_longer_in_force !== undefined && {
      date_no_longer_in_force: graph.date_no_longer_in_force,
    }),
    ...(successor && { superseded_by: successor }),
  };
}

/** Verify a sole raw successor for display without making as-given reads depend on the timeline. */
async function optionalSuccessor(
  graph: EliMetadata,
  request: RequestContext,
): Promise<Eli | 'unverified' | undefined> {
  const successors = graph.relations.consolidated_by ?? [];
  const [successor] = successors;
  if (successors.length !== 1 || !successor) return undefined;
  if (successor.eli_path === graph.document.eli_path) return 'unverified';
  const lineage = await optionalRead(
    request,
    async (optional) => {
      const next = await metadata(successor, optional);
      return next ? consolidationLineage(optional)(graph, next) : null;
    },
    4000,
  );
  if (lineage === null || lineage === 'empty') return 'unverified';
  return lineage ? successor : undefined;
}

const ungroupedNotice =
  'Website reference groups were unavailable. Relation counts use the original ELI predicates, so basis_for can include targets that dklaw_get_relations lists under subordinate, decision, or ombudsman.';

function countEntries(counts: Map<Relation, number>) {
  return [...counts].flatMap(([relation, count]) =>
    count === 0
      ? []
      : [
          {
            relation,
            count,
            source: 'eli_jsonld' as const,
            tool:
              relation === 'consolidates' || relation === 'consolidated_by'
                ? ('dklaw_list_versions' as const)
                : ('dklaw_get_relations' as const),
          },
        ],
  );
}

type Groups = Awaited<ReturnType<typeof relationGroups>>;

function relationCounts(graph: EliMetadata, groups: Groups, notices: string[]) {
  if (graph.relations.basis_for?.length) {
    if (groups)
      return countEntries(
        eliTargetCounts(graph, relationMembership(graph.document, graph, groups)),
      );
    notices.push(ungroupedNotice);
  }
  return countEntries(
    new Map(
      relationSchema.options.map((relation) => [
        relation,
        new Set((graph.relations[relation] ?? []).map(({ eli_path }) => eli_path)).size,
      ]),
    ),
  );
}

/** Merge exact identified XML amendments with graph references without guessing ELI identities. */
async function pendingAmendments(
  graph: EliMetadata,
  targets: Eli[],
  parsed: ParsedLexDania | undefined,
  request: RequestContext,
  notices: string[],
) {
  const graphTargets = new Map(targets.map((target) => [target.eli_path, target]));
  const backwards = new Set(
    [...(graph.relations.changes ?? []), ...(graph.relations.consolidates ?? [])].map(
      (target) => target.eli_path,
    ),
  );
  const sourceAmendments = parsed?.changes ?? [];
  const selectedAccession = graph.document.accession ?? parsed?.metadata.accession;
  const signedOn = graph.document.signed_on ?? date(parsed?.metadata.signed_on);
  const lookupByAccession = new Map<string, Awaited<ReturnType<typeof metadata>>>();
  const pending = new Map<
    string,
    {
      eli_path?: string;
      eli_uri?: string;
      accession?: string;
      signed_on?: string;
      title?: string;
    }
  >(graphTargets);
  let unresolvedMatches = false;
  for (const change of sourceAmendments) {
    const accession = change.accession && parseAccession(change.accession);
    const signed = date(change.signed_on);
    if (accession && accession === selectedAccession) continue;
    if (signedOn && signed && signed < signedOn) continue;
    let verified: Awaited<ReturnType<typeof metadata>> = null;
    if (accession && (graphTargets.size || backwards.size)) {
      if (!lookupByAccession.has(accession)) {
        try {
          lookupByAccession.set(accession, await metadata(accession, request));
        } catch (error) {
          if (!isOptionalDocumentFailure(error, request)) throw error;
          lookupByAccession.set(accession, null);
        }
      }
      verified = lookupByAccession.get(accession) ?? null;
      if (!verified && graphTargets.size) unresolvedMatches = true;
    }
    const identity = verified?.document;
    if (identity?.eli_path === graph.document.eli_path) continue;
    if (identity && backwards.has(identity.eli_path) && !graphTargets.has(identity.eli_path))
      continue;
    if (!accession && !signed && !change.title) continue;
    const key = identity?.eli_path ?? (accession || JSON.stringify([signed, change.title]));
    const title = change.title ?? identity?.title;
    const signedDate = signed ?? identity?.signed_on;
    pending.set(key, {
      ...(identity && { eli_path: identity.eli_path, eli_uri: identity.eli_uri }),
      ...(accession && { accession }),
      ...(signedDate && { signed_on: signedDate }),
      ...(title && { title }),
    });
  }
  if (unresolvedMatches)
    notices.push('Some XML amendment accessions could not be matched to graph links.');
  if (pending.size) {
    notices.push(
      'Pending amendments are absent from the selected text. Check each amendment’s commencement provisions and relations before determining when it applies.',
    );
  }
  if (!parsed || parsed.kind === 'unavailable') {
    notices.push(
      'Pending-amendment coverage includes the available source references for this revision.',
    );
  }
  return [...pending.values()];
}

/** Derive the same warnings and amendment addresses for every resolved reader outcome. */
export async function documentContext(
  match: Match,
  source: { parsed?: ParsedLexDania; website?: WebsiteDocument; notices: string[] },
  version: 'current' | 'as_given',
  reader: 'document' | 'provisions',
  request: RequestContext,
) {
  const { website, parsed } = source;
  const graph = match.metadata;
  const identity = documentIdentity(match, parsed, website);
  const { notices } = identity;
  notices.push(...source.notices);
  const historical = identity.document.current_text === false;
  // A current traversal has already checked every link on its terminal record.
  const [successor, relations] = await Promise.all([
    version === 'as_given' && (reader === 'document' || historical)
      ? optionalSuccessor(graph, request)
      : undefined,
    documentRelations(graph, parsed, website, reader === 'document', request, notices),
  ]);
  request.signal.throwIfAborted();
  const metadata = additionalMetadata(
    graph,
    parsed,
    website,
    successor === 'unverified' ? undefined : successor,
  );
  if (historical) {
    const date = metadata.stopped_being_current_at;
    const guidance =
      successor === 'unverified' || (graph.relations.consolidated_by?.length ?? 0) > 1
        ? 'Use dklaw_list_versions to inspect the consolidation history.'
        : successor
          ? `The next consolidation of this act is ${successor.eli_path}.`
          : 'Retsinformation identifies no later consolidation of this act.';
    notices.unshift(
      `This is historical text.${date ? ` It stopped being current on ${date}.` : ''} ${guidance}`,
    );
  } else if (successor === 'unverified') {
    notices.push(
      'Retsinformation lists a consolidation link, but the server could not verify whether it supersedes this document. Call dklaw_get_relations on this document with relation consolidated_by to inspect the source link.',
    );
  }
  const notes = website?.editorialNotes;
  if (!notes)
    notices.push('Retsinformation editorial notes could not be checked for this revision.');
  else if (notes.length)
    notices.push('See editorial_notes for Retsinformation’s notes on this revision.');
  return {
    common: {
      ...identity,
      version,
      links: graph.links,
      ...(notes?.length && { editorial_notes: notes }),
      pending_amendments: relations.amendments,
    },
    metadata,
    relation_counts: relations.counts,
  };
}

async function documentRelations(
  graph: EliMetadata,
  parsed: ParsedLexDania | undefined,
  website: WebsiteDocument | undefined,
  count: boolean,
  request: RequestContext,
  notices: string[],
) {
  const xmlId = parsed?.metadata.website_id;
  const id = xmlId && xmlId > 0 ? xmlId : website?.id;
  const readGroups = () =>
    id ? optionalRead(request, (bounded) => relationGroups(graph, id, bounded)) : null;
  const targets = graph.document.eli_path.startsWith('/eli/fob/')
    ? []
    : (graph.relations.changed_by ?? []).filter(
        (target) => target.eli_path !== graph.document.eli_path,
      );
  /** Overlap known reference reads with accession lookup. XML may identify further targets. */
  const knownTargets = targets.length || (count && graph.relations.basis_for?.length);
  const [amendments, initialGroups] = await Promise.all([
    pendingAmendments(graph, targets, parsed, request, notices),
    knownTargets ? readGroups() : null,
  ]);
  const needsSections = amendments.some((row) => row.eli_path);
  const groups = needsSections && !knownTargets ? await readGroups() : initialGroups;
  const counts = count ? relationCounts(graph, groups, notices) : undefined;
  if (!needsSections) return { amendments, counts };
  if (!groups) {
    notices.push('Website references were unavailable. Amending sections could not be checked.');
    return { amendments, counts };
  }
  const sections = new Map<string, Set<string>>();
  for (const { relation, eli_path, paragraph } of groups.rows) {
    if (relation !== 'changed_by' || paragraph == null) continue;
    const label = String(paragraph).trim();
    if (!label) continue;
    const addresses = sections.get(eli_path) ?? new Set<string>();
    addresses.add(label.startsWith('§') ? label : `§ ${label}`);
    sections.set(eli_path, addresses);
  }
  return {
    counts,
    amendments: amendments.map((row) => {
      const addresses = row.eli_path && sections.get(row.eli_path);
      return addresses ? { ...row, paragraph: [...addresses].join(', ') } : row;
    }),
  };
}

/** Project optional website history without following parliamentary or external links. */
export function parliamentaryHistory(website: WebsiteDocument | undefined, notices: string[]) {
  const groups = website?.caseHistoryReferenceGroup;
  if (!groups)
    notices.push('Retsinformation did not supply parliamentary history groups for this document.');
  const id = website?.historicalCauseId;
  const label = id == null ? undefined : historicalCauseLabel(id);
  const note = website?.historicalCauseNote ?? undefined;
  return {
    bill_history: groups
      ? {
          coverage: 'exact' as const,
          groups: groups.map((group) => ({
            heading: group.heading,
            ...(group.stateLabel != null && { state_label: group.stateLabel }),
            references: group.references.map((reference) => {
              const eli = reference.eliUri && parseEli(reference.eliUri);
              const typeId = reference.documentTypeId;
              const type =
                typeId !== undefined && typeId > 0 ? documentTypeById(typeId) : undefined;
              return {
                short_name: reference.shortName,
                title: reference.title,
                presentation_name: reference.presentationName,
                ...eli,
                ...(typeId !== undefined &&
                  typeId > 0 && {
                    type: {
                      id: typeId,
                      ...(type?.code && { code: type.code }),
                      ...(type && { name: type.name }),
                    },
                  }),
                ...(reference.externalLink && { external_url: reference.externalLink }),
              };
            }),
          })),
        }
      : { coverage: 'unavailable' as const },
    ...(id != null && {
      historical_cause: { id, ...(label && { label }), ...(note !== undefined && { note }) },
    }),
  };
}
