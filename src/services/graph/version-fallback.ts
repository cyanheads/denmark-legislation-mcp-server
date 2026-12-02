/**
 * @fileoverview Bounded, resumable discovery of a version chain from ELI links.
 * @module services/graph/version-fallback
 */
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { Eli } from '../eli/document-summary.js';
import { type EliMetadata, metadata } from '../eli/metadata.js';
import { type RequestContext, sourceRevision } from '../retsinformation-http/source.js';
import type { RelationRow } from './website-references.js';
import { consolidationCodes, type VersionRow } from './website-timeline.js';

const maxRows = 4096;
const maxAnchors = 32;
const ttlMs = 15 * 60 * 1000;
const perCall = 12;
const nextAttemptMs = 8_000;
const repeat = 'Repeat dklaw_list_versions with the same document to resume predecessor discovery.';

interface Checkpoint {
  active: boolean;
  candidates: Eli[];
  expiresAtMs: number;
  notes: string[];
  position: number;
  queued: Set<string>;
  revision: number;
  rows: Map<string, VersionRow>;
  sequence?: VersionRow[];
}
const checkpoints = new Map<string, Checkpoint>();

function unavailable(message: string, hint = repeat, cause?: unknown) {
  return serviceUnavailable(
    message,
    { reason: 'source_unavailable', recovery: { hint } },
    { cause },
  );
}

function order(row: VersionRow) {
  const [, year, number] = /\/(\d{4})\/(\d+)$/.exec(row.eli_path) ?? [];
  return { year: Number(year ?? 0), number: BigInt(number ?? '0') };
}

function compare(a: VersionRow, b: VersionRow) {
  const left = order(a);
  const right = order(b);
  return (
    right.year - left.year ||
    (left.number < right.number
      ? 1
      : left.number > right.number
        ? -1
        : a.eli_path.localeCompare(b.eli_path))
  );
}

function collect(
  checkpoint: Checkpoint,
  from: EliMetadata,
  targets: readonly Eli[],
  relation: 'consolidates' | 'changed_by',
  isAnchor: boolean,
) {
  const {
    document: { eli_path, eli_uri },
  } = from;
  for (const target of targets) {
    let row = checkpoint.rows.get(target.eli_path);
    if (!row) {
      if (checkpoint.rows.size >= maxRows) {
        throw unavailable(
          'The ELI fallback reached the maximum supported chain size.',
          'Use dklaw_get_relations with relation consolidates to inspect links for individual versions.',
        );
      }
      row = { ...target };
      checkpoint.rows.set(target.eli_path, row);
    }
    const edge = { eli_path, eli_uri, relation };
    row.linked_from ??= [];
    const links = row.linked_from;
    if (!links.some((item) => item.eli_path === eli_path && item.relation === relation))
      links.push(edge);
    if (isAnchor && relation === 'changed_by' && target.eli_path !== eli_path)
      row.is_pending_amendment = true;
    if (relation === 'consolidates' && !checkpoint.queued.has(target.eli_path)) {
      checkpoint.queued.add(target.eli_path);
      checkpoint.candidates.push(target);
    }
  }
}

function discover(checkpoint: Checkpoint, from: EliMetadata, isAnchor: boolean) {
  collect(checkpoint, from, from.relations.changed_by ?? [], 'changed_by', isAnchor);
  if (consolidationCodes.has(from.document.type?.code?.toUpperCase() ?? ''))
    collect(checkpoint, from, from.relations.consolidates ?? [], 'consolidates', isAnchor);
}

function getCheckpoint(anchor: EliMetadata, later: readonly RelationRow[]) {
  const { eli_path } = anchor.document;
  const existing = checkpoints.get(eli_path);
  const revision = sourceRevision();
  const now = Date.now();
  if (existing?.active)
    throw unavailable('Version discovery for this anchor is already in progress.');
  checkpoints.delete(eli_path);
  if (existing && existing.revision === revision && existing.expiresAtMs > now) {
    checkpoints.set(eli_path, existing);
    return existing;
  }
  const checkpoint: Checkpoint = {
    revision,
    expiresAtMs: now + ttlMs,
    rows: new Map([[eli_path, anchor.document]]),
    candidates: [],
    queued: new Set([eli_path]),
    position: 0,
    notes: [],
    active: false,
  };
  discover(checkpoint, anchor, true);
  collect(checkpoint, anchor, later, 'changed_by', true);
  for (const { relation: _, source: _source, paragraph: _paragraph, ...record } of later) {
    const row = checkpoint.rows.get(record.eli_path);
    if (row) checkpoint.rows.set(record.eli_path, { ...row, ...record });
  }
  if (checkpoints.size >= maxAnchors) {
    const oldest = [...checkpoints].find(([, record]) => !record.active);
    if (!oldest) throw unavailable('Version discovery is busy for several other anchors.');
    checkpoints.delete(oldest[0]);
  }
  checkpoints.set(eli_path, checkpoint);
  return checkpoint;
}

/** Continue a bounded predecessor walk and return a sequence only after membership is known. */
export async function fallbackVersions(
  anchor: EliMetadata,
  later: readonly RelationRow[],
  request: RequestContext,
) {
  const checkpoint = getCheckpoint(anchor, later);
  if (checkpoint.sequence) return { rows: checkpoint.sequence, notes: [...checkpoint.notes] };
  checkpoint.active = true;
  try {
    let candidate = checkpoint.candidates[checkpoint.position];
    for (let read = 0; candidate; read++) {
      request.signal.throwIfAborted();
      if (read >= perCall || request.deadlineAtMs - Date.now() < nextAttemptMs)
        throw unavailable('The ELI version graph is still being discovered.');
      let graph: EliMetadata | null;
      try {
        graph = await metadata(candidate, request);
      } catch (error) {
        request.signal.throwIfAborted();
        if (!(error instanceof McpError) || error.data?.reason !== 'source_unavailable')
          throw error;
        throw unavailable(
          'A linked predecessor could not be read from Retsinformation.',
          repeat,
          error,
        );
      }
      if (checkpoint.revision !== sourceRevision())
        throw unavailable('Retsinformation reported a change during version discovery.');
      if (graph) {
        checkpoint.rows.set(candidate.eli_path, {
          ...checkpoint.rows.get(candidate.eli_path),
          ...graph.document,
        });
        if (consolidationCodes.has(graph.document.type?.code?.toUpperCase() ?? ''))
          discover(checkpoint, graph, false);
      } else {
        checkpoint.notes.push(
          `Linked predecessor ${candidate.eli_path} has no available ELI metadata.`,
        );
      }
      checkpoint.position++;
      candidate = checkpoint.candidates[checkpoint.position];
    }
    checkpoint.sequence = [...checkpoint.rows.values()].sort(compare);
    return { rows: checkpoint.sequence, notes: [...checkpoint.notes] };
  } finally {
    checkpoint.active = false;
  }
}
