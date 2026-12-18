// Use the already scoped candidate lists. Do not widen access or change
// date-sorted windows. Single-term searches retain the existing RRF behavior.
import { fuseByReciprocalRank, RRF_K } from '../../shared/reciprocal-rank-fusion.js';
import { epochMs } from '../../shared/epoch-ms.js';
import { projectHistory, type Evidence } from './handoff.js';

type Hit = Evidence & { id: number };
export function adaptiveRank<T extends Hit>(
  query: string,
  semantic: readonly T[],
  keyword: readonly T[],
): T[] {
  const ranked = fuseByReciprocalRank([semantic, keyword]);
  const terms = [
    ...new Set(
      query
        .slice(0, 1024)
        .toLowerCase()
        .match(/[\p{L}\p{N}_-]+/gu) ?? [],
    ),
  ];
  const temporal = /\b(?:current|now|latest|today|previous|prior|before|formerly|instead|superseded)\b/i.test(
    query,
  );
  const procedural = /\b(?:fix|failed|retry|resolved|recovery|workaround)\b/i.test(query);
  const exact = /[\p{L}][._-]?\d|[`"]/u.test(query);
  if (!temporal && !procedural && !exact && terms.length < 5) return ranked;
  const semanticWeight = exact ? 0.38 : terms.length >= 5 ? 0.64 : 0.5;
  const score = new Map<number, number>();
  for (const [rows, weight] of [
    [semantic, semanticWeight],
    [keyword, 1 - semanticWeight],
  ] as const) {
    const seen = new Set<number>();
    rows.forEach((row, i) => {
      if (seen.has(row.id)) return;
      seen.add(row.id);
      score.set(row.id, (score.get(row.id) ?? 0) + (weight * RRF_K) / (RRF_K + i + 1));
    });
  }
  if (temporal || procedural) {
    const { changes, heads, recoveries } = projectHistory(ranked);
    const targets = procedural
      ? recoveries
      : /\b(?:previous|prior|before|formerly|superseded)\b/i.test(query)
        ? changes
        : heads;
    for (const entry of targets) {
      const id = Number(entry.source);
      score.set(id, (score.get(id) ?? 0) + 0.25);
    }
    if (temporal && !/\b(?:previous|prior|before|formerly|superseded)\b/i.test(query)) {
      for (const c of changes)
        if (c.supersedes !== undefined) {
          const id = Number(c.supersedes);
          score.set(id, (score.get(id) ?? 0) * 0.45);
        }
    }
  }
  return ranked.sort(
    (a, b) =>
      score.get(b.id)! - score.get(a.id)! ||
      epochMs(b.created_at_epoch) - epochMs(a.created_at_epoch) ||
      b.id - a.id,
  );
}
