// SPDX-License-Identifier: Apache-2.0
import { fuseByReciprocalRank } from '../../shared/reciprocal-rank-fusion.js';
import { projectHistory, type Evidence } from './handoff.js';

type Hit = Evidence & { id: number };
const historical = /\b(?:previous(?:ly)?|prior|before|formerly|superseded|preceding|earlier)\b/i;
const current = /\b(?:current(?:ly)?|now|latest|today|active|in use|in effect)\b/i;
const asksAboutProposal = /\b(?:proposal|proposed|alternative|rejection|decline)\b/i;
const negative = /\b(?:rejected|declined|cancelled|canceled|unapproved|never applied|not approved)\b/i;
const text = (row: Hit) => [row.title, row.narrative, row.facts].join(' ').slice(0, 8192);

// Preserve the fused candidate order outside the first page. A generic change
// verb alone cannot move a record from another subject into the context.
export function adaptiveRank<T extends Hit>(
  query: string,
  semantic: readonly T[],
  keyword: readonly T[],
): T[] {
  const ranked = fuseByReciprocalRank([semantic, keyword]);
  const past = historical.test(query);
  if ((!past && !current.test(query)) || negative.test(query) || asksAboutProposal.test(query)) return ranked;
  const window = ranked.slice(0, 10);
  const { changes } = projectHistory(window);
  const stale = new Set(changes.map(c => c.supersedes).filter(id => id !== undefined));
  if (!past && !stale.size) return ranked;

  // Historical questions need the earlier evidence. Rejected alternatives
  // can crowd it out, so retain them after the other candidates.
  const penalty = (row: T) => past ? Number(negative.test(text(row))) : Number(stale.has(row.id));
  return window.sort((a, b) => penalty(a) - penalty(b)).concat(ranked.slice(window.length));
}
