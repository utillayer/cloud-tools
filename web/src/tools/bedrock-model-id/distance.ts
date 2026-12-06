// Closest catalog matches for a misspelled ID (Levenshtein edit distance).

import { allIds, type Catalog, catalog } from "./catalog.ts";

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = cur;
  }
  return prev[b.length]!;
}

export interface Suggestion {
  id: string;
  distance: number;
}

/**
 * Up to `limit` catalog IDs closest to `query`. A candidate qualifies when its edit distance
 * is at most 40% of the longer string, or when it contains the query (5+ characters).
 */
export function closestMatches(query: string, limit = 3, cat: Catalog = catalog): Suggestion[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const seen = new Set<string>();
  const scored: Suggestion[] = [];
  for (const id of allIds(cat)) {
    if (seen.has(id)) continue;
    seen.add(id);
    let d = editDistance(q, id);
    if (q.length >= 5 && id.includes(q)) d = Math.min(d, Math.max(1, Math.floor((id.length - q.length) / 4)));
    if (d <= Math.ceil(Math.max(q.length, id.length) * 0.4)) scored.push({ id, distance: d });
  }
  scored.sort((a, b) => a.distance - b.distance || a.id.length - b.id.length || a.id.localeCompare(b.id));
  return scored.slice(0, limit);
}
