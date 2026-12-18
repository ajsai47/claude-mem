// SPDX-License-Identifier: Apache-2.0
import { fuseByReciprocalRank } from '../../shared/reciprocal-rank-fusion.js';
import { projectHistory, revisionDepth, type Evidence } from './handoff.js';
import { focusProject } from './scope.js';

type Hit = Evidence & { id: number };
const historical =
  /\b(?:previous(?:ly)?|prior|before|formerly|superseded|preceding|earlier|predecessor|ago|back|history)\b/i;
const current = /\b(?:current(?:ly)?|now|latest|today|active|in use|in effect|live)\b/i;
const asksAboutProposal = /\b(?:proposal|proposed|alternative|rejection|decline)\b/i;
const negative = /\b(?:rejected|declined|cancelled|canceled|unapproved|never applied|not approved)\b/i;
const text = (row: Hit) => [row.title, row.narrative, row.facts].join(' ').slice(0, 8192);

export function adaptiveRank<T extends Hit>(
  query: string,
  semantic: readonly T[],
  keyword: readonly T[],
): T[] {
  const ranked = fuseByReciprocalRank([semantic, keyword]);
  const question = query.slice(0, 1024);
  const focus = focusProject(ranked, question);
  const local = new Set(focus);
  const ordered = focus.length ? [...focus, ...ranked.filter((r) => !local.has(r))] : ranked;
  const past = historical.test(question);
  if ((!past && !current.test(question)) || negative.test(question) || asksAboutProposal.test(question))
    return ordered;

  // The outer search already applies authorization. Keep every candidate for
  // pagination, and never let demotion promote a different project above local hits.
  const window = (focus.length ? focus : ordered).slice(0, 10);
  const { chains } = projectHistory(window);
  const depthRequested = revisionDepth(question) ?? 1;
  // A relative position needs the complete path from the latest change.
  // For longer paths retain a window around the requested transition.
  const target = depthRequested - 1;
  const priority = new Map<number, number>();
  for (const chain of chains) {
    if (chain.length < 2) continue;
    const subject = chain[0].subject;
    if (!question.toLowerCase().includes(subject) && chains.length > 1) continue;
    chain.forEach((change, depth) => {
      // Newest first for historical context. Leave superseded records
      // available below the rest of the evidence for current-state queries.
      priority.set(
        Number(change.source),
        past
          ? (depth <= target && target < chain.length ? target - depth : depth) - chain.length
          : depth === 0
            ? -1
            : 2,
      );
    });
  }
  const penalty = (row: T) => priority.get(row.id) ?? Number(past && negative.test(text(row)));
  return window.sort((a, b) => penalty(a) - penalty(b)).concat(ordered.slice(window.length));
}
