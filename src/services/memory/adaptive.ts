// SPDX-License-Identifier: Apache-2.0
import { fuseByReciprocalRank } from '../../shared/reciprocal-rank-fusion.js';
import { projectHistory, revisionDepth, type Evidence } from './handoff.js';
import { namedChains, unresolved } from './revision.js';
import { focusProject } from './scope.js';

type Hit = Evidence & { id: number };
const historical =
  /\b(?:previous(?:ly)?|prior|before|formerly|superseded|preceding|preceded|earlier|predecessor|ago|back|history)\b/i;
const current =
  /\b(?:current(?:ly)?|now|latest|today|active|in use|in effect|live|presently|most recent|deployed)\b/i;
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
  const { chains, changes } = projectHistory(window);
  const depthRequested = revisionDepth(question) ?? 1;
  // A relative position needs the complete path from the latest change.
  // For longer paths retain a window around the requested transition.
  const target = depthRequested - 1;
  const priority = new Map<number, number>();
  const named = namedChains(chains, question);
  if (named.length === 1 && (focus.length || named[0].length > 1)) {
    const chain = named[0];
    const index = Math.min(target, chain.length - 1);
    const uncertain = unresolved(window, chain, chain[index].time, changes);
    // Keep the requested event and the intervening transitions together.
    // Outside the chain preserve the fused order, including other settings.
    for (const [i, event] of chain.entries()) {
      const position = past && i <= index ? index - i : i;
      priority.set(Number(event.source), position - chain.length);
    }
    for (const row of uncertain) priority.set(Number(row.id), -chain.length - 1);
  } else if (!named.length && !past) {
    // Unqualified queries retain the existing demotion of obsolete values.
    for (const chain of chains) for (const event of chain.slice(1)) priority.set(Number(event.source), 2);
  }
  const penalty = (row: T) => priority.get(row.id) ?? Number(past && negative.test(text(row)));
  return window.sort((a, b) => penalty(a) - penalty(b)).concat(ordered.slice(window.length));
}
