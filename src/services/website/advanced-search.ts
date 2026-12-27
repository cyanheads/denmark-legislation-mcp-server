/**
 * @fileoverview Retsinformation's advanced search tree for title and parliamentary case filters.
 * @module services/website/advanced-search
 */
import type { SearchFilters } from './search-filters.js';

const caseStatuses = {
  pending: 60,
  passed: 80,
  rejected: [10, 50], // Afvist and Forkastet
  lapsed: 30,
  withdrawn: 70,
  split: 40,
  report: 20,
} satisfies Record<NonNullable<SearchFilters['bill_status']>, number | number[]>;

/** Advanced search treats Boolean syntax and prefix operators differently from ordinary search. */
export function validAdvancedTerm(input: string, field: 'title' | 'query'): boolean {
  if (input.startsWith('"')) {
    return (
      input.length > 2 &&
      input.indexOf('"', 1) === input.length - 1 &&
      /[\p{L}\p{N}]/u.test(input) &&
      !input.includes('*')
    );
  }
  const word = field === 'title' && input.endsWith('*') ? input.slice(0, -1) : input;
  return (
    !['AND', 'OR', 'NOT'].includes(word) &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-‐‑'’][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u.test(word)
  );
}

function rule(
  field: string,
  value: string | number,
  operator: 'like' | 'starts_with' | 'select_equals' | 'greater' | 'less' | 'equal',
  type: 'text' | 'select' | 'number' | 'date' = 'text',
) {
  return {
    type: 'rule',
    properties: { field, operator, value: [value], valueType: [type], valueSrc: ['value'] },
  };
}

function select(field: string, value: number | string | boolean) {
  return rule(field, String(value), 'select_equals', 'select');
}

function text(field: 'titel' | 'content', value: string) {
  return value.startsWith('"')
    ? rule(field, value.slice(1, -1), 'starts_with')
    : rule(field, value, 'like');
}

type Rule = ReturnType<typeof rule>;
type Group = {
  type: 'group';
  properties: { conjunction: 'AND' | 'OR' };
  children1: Record<string, Rule | Group>;
};

/** Compile once per search so page recovery changes only the page number and size. */
export function advancedSearch(filters: SearchFilters) {
  // The API requires GUID keys. Stable keys let identical concurrent reads share a flight.
  let index = 0;
  function group(conjunction: 'AND' | 'OR', children: (Rule | Group)[]): Group {
    return {
      type: 'group',
      properties: { conjunction },
      children1: Object.fromEntries(
        children.map((child) => [
          `00000000-0000-4000-8000-${String(++index).padStart(12, '0')}`,
          child,
        ]),
      ),
    };
  }
  const rules: (Rule | Group)[] = [];
  if (filters.title) rules.push(text('titel', filters.title));
  if (filters.query) rules.push(text('content', filters.query));
  if (filters.bill_status) {
    const ids = caseStatuses[filters.bill_status];
    const status = (id: number) => select('styreDokumentStatusId', id);
    rules.push(Array.isArray(ids) ? group('OR', ids.map(status)) : status(ids));
  }
  if (filters.popular_title) rules.push(rule('populaerTitel', filters.popular_title, 'equal'));
  if (filters.document_type_ids)
    rules.push(
      group(
        'OR',
        filters.document_type_ids.map((id) => select('dokumentTypeId', `SortIndicator_${id}`)),
      ),
    );
  if (filters.ministry_id !== undefined) rules.push(select('ressortId', filters.ministry_id));
  if (filters.celex) rules.push(rule('dokumentCelex_celexNummer', filters.celex, 'equal'));
  if (filters.year_from !== undefined)
    rules.push(rule('aar', filters.year_from - 1, 'greater', 'number'));
  if (filters.year_to !== undefined) rules.push(rule('aar', filters.year_to + 1, 'less', 'number'));
  if (filters.published_from) {
    const date = `${filters.published_from}T00:00:00`;
    rules.push(
      group('OR', [
        rule('offentliggoerelsesDato', date, 'equal', 'date'),
        rule('offentliggoerelsesDato', date, 'greater', 'date'),
      ]),
    );
  }
  if (filters.status === 'current') rules.push(select('erHistoriskFlag', false));
  return {
    orderBy: filters.order === 'relevance' ? 60 : 80,
    orderDirection: 20,
    tree: group('AND', rules),
  };
}
