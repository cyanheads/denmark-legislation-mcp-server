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
import { isOptionalDocumentFailure } from './load-document-text.js';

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
export function documentIdentity(match: Match, parsed?: ParsedLexDania, website?: WebsiteDocument) {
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
export function additionalMetadata(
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
export async function optionalSuccessor(
  graph: EliMetadata,
  request: RequestContext,
): Promise<Eli | 'unverified' | undefined> {
  const successors = graph.relations.consolidated_by ?? [];
  const [successor] = successors;
  if (successors.length !== 1 || !successor) return undefined;
  if (successor.eli_path === graph.document.eli_path) return 'unverified';
  const deadlineAtMs = Math.min(Date.now() + 4000, request.deadlineAtMs - 500);
  const remainingMs = deadlineAtMs - Date.now();
  if (remainingMs <= 0) return 'unverified';
  const timeout = AbortSignal.timeout(remainingMs);
  const optional = { signal: AbortSignal.any([request.signal, timeout]), deadlineAtMs };
  try {
    const next = await metadata(successor, optional);
    if (!next) return 'unverified';
    const lineage = await consolidationLineage(optional)(graph, next);
    return lineage === 'empty' ? 'unverified' : lineage ? successor : undefined;
  } catch (error) {
    request.signal.throwIfAborted();
    if (error !== timeout.reason && !isOptionalDocumentFailure(error, request)) throw error;
    return 'unverified';
  }
}

const referencesBudgetMs = 10_000;
const ungroupedNotice =
  'Relation counts follow the ELI predicates because the website reference groups were unavailable, so basis_for can include rules and decisions that dklaw_get_relations lists as subordinate, decision, or ombudsman.';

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

/**
 * Count the distinct ELI targets under the relation dklaw_get_relations lists each in. Website
 * groups move only `basis_for` targets, so their one cached read runs only when the graph has
 * some. Any failure of that bounded read other than the caller's cancellation, or an unknown
 * website ID, keeps the per-predicate counts with a notice.
 */
export async function relationCounts(
  graph: EliMetadata,
  websiteId: number | undefined,
  request: RequestContext,
) {
  const ungrouped = () =>
    countEntries(
      new Map(
        relationSchema.options.map((relation) => [
          relation,
          new Set((graph.relations[relation] ?? []).map(({ eli_path }) => eli_path)).size,
        ]),
      ),
    );
  if (!graph.relations.basis_for?.length) return { relation_counts: ungrouped(), notices: [] };
  const deadlineAtMs = Math.min(Date.now() + referencesBudgetMs, request.deadlineAtMs - 500);
  const remainingMs = deadlineAtMs - Date.now();
  if (websiteId !== undefined && remainingMs > 0) {
    const budget = new AbortController();
    const timer = setTimeout(() => budget.abort(), remainingMs);
    try {
      const website = await relationGroups(graph, websiteId, {
        signal: AbortSignal.any([request.signal, budget.signal]),
        deadlineAtMs,
      });
      if (website) {
        const membership = relationMembership(graph.document, graph, website);
        return { relation_counts: countEntries(eliTargetCounts(graph, membership)), notices: [] };
      }
    } catch (error) {
      request.signal.throwIfAborted();
      if (!budget.signal.aborted && !isOptionalDocumentFailure(error, request)) throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  return { relation_counts: ungrouped(), notices: [ungroupedNotice] };
}

/** Merge exact identified XML amendments with graph references without guessing ELI identities. */
export async function pendingAmendments(
  graph: EliMetadata,
  parsed: ParsedLexDania | undefined,
  request: RequestContext,
  notices: string[],
) {
  const targets = graph.document.eli_path.startsWith('/eli/fob/')
    ? []
    : (graph.relations.changed_by ?? []).filter(
        (target) => target.eli_path !== graph.document.eli_path,
      );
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

/** Project optional website history without following parliamentary or external links. */
export function parliamentaryHistory(website: WebsiteDocument | null, notices: string[]) {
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
