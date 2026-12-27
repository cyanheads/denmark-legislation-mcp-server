/**
 * @fileoverview Reject known malformed full-text operators before website search.
 * @module services/website/search-operators
 */

/** The website treats an unclosed double quote as a phrase through the end of the query. */
export function hasInvalidSearchOperators(query: string): boolean {
  let previousTerm: string | undefined;
  for (const match of query.matchAll(/"[^"]*"?|[^\p{White_Space}"]+/gu)) {
    const raw = match[0];
    const end = match.index + raw.length;
    const beforePhrase = query[end] === '"';
    // After a tilde the next tilde prefixes a fresh term. Check its operators too.
    const repeated = previousTerm?.endsWith('~') && raw.startsWith('~');
    const token = repeated ? raw.replace(/^~+/u, '') : raw;
    if (repeated) {
      if (!token && !beforePhrase) return true;
      // A lone opening quote has no term, but the site accepts even a pair of empty quotes.
      if (beforePhrase && end + 1 === query.length && /^[+-]?$/u.test(token)) return true;
    }
    if (token === 'AND' || token === 'OR' || token === '&&' || token === '||') {
      if (!previousTerm) return true;
      previousTerm = undefined;
      continue;
    }

    // The website accepts NOT next to a quoted phrase but rejects a separate NOT word.
    if (token === 'NOT') {
      if (end === query.length || (query[match.index - 1] !== '"' && query[end] !== '"')) {
        return true;
      }
    }
    // A tilde attached to a quoted phrase behaves like one attached to a word.
    if (!beforePhrase && (token === '+~' || token === '-~')) return true;
    if (!beforePhrase && token === '~') {
      if (!previousTerm) return true;
      if (end === query.length && /^[+-]{1,2}$/u.test(previousTerm)) return true;
    }
    if (/^[+-](?:NOT|AND|OR|&&|\|\|)$/u.test(token)) return true;

    // A detached pair in "a +- b" works, but a doubled prefix or trailing sign fails.
    if (/^[+-]{2}/u.test(token) && (token.length > 2 || beforePhrase)) return true;
    if (end === query.length && /^~?[+-]+$/u.test(token)) return true;
    previousTerm = token;
  }
  return !previousTerm;
}
