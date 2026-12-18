// SPDX-License-Identifier: Apache-2.0
import { projectHistory, revisionDepth, type Evidence } from './handoff.js';
import { namedChains, unresolved } from './revision.js';
import { focusProject, label } from './scope.js';

// Present only the requested field and its evidence path. A small reader
// otherwise has to distinguish several competing identifiers in its prompt.
// An empty result lets the caller retain its normal search behavior.
export function decisionContext(rows: readonly Evidence[], query: string): string | undefined {
  if (
    !query.trim() ||
    query.length > 1024 ||
    /\b(?:reject\w*|proposal|proposed|hypothetical|instead|failed|failure|fix\w*|repair|recover\w*|if|compare|planned|would|could|should)\b/i.test(
      query,
    )
  )
    return;
  const focus = focusProject(rows, query);
  const local = focus.length ? focus : rows;
  if (
    !local[0]?.project ||
    new Set(local.map((r) => r.project)).size !== 1 ||
    new Set(local.map(label)).size !== 1
  )
    return;
  const owner = label(local[0]);
  const words =
    query
      .toLowerCase()
      .match(/[\p{L}\p{N}_.-]+/gu)
      ?.map((x) => x.replace(/\.$/, '')) ?? [];
  if (owner && !words.includes(owner)) return;
  const { chains, changes } = projectHistory(local);
  const matches = namedChains(chains, query);
  if (matches.length !== 1) return;
  const chain = matches[0];
  const reference = /\b(?:ticket|reference|issue|approval|change id|adr)\b/i.test(query);
  const reason = /\b(?:why|reason|rationale)\b/i.test(query);
  if (reference && reason) return;
  if (/\b(?:and|versus|vs)\b/i.test(query) && /\b(?:previous|prior|earlier|before)\b/i.test(query)) return;
  const depth = revisionDepth(query);
  const previous = /\b(?:prior|previous|before|predecessor|formerly|preceding|preceded)\b/i.test(query);
  if (!depth && /\b(?:ago|back|earlier|original|initial|first|since|history)\b/i.test(query)) return;
  if (
    !depth &&
    !previous &&
    !reference &&
    !reason &&
    !/\b(?:current|currently|live|in use|in effect|active|latest|now|today|presently|most recent|deployed)\b/i.test(
      query,
    )
  )
    return;
  const steps = depth ?? Number(previous);
  const index = reference || reason ? steps : Math.max(0, steps - 1);
  const event = chain[index];
  if (!event || unresolved(local, chain, event.time, changes).length) return;
  const field = reference ? 'reference' : reason ? 'reason' : steps ? 'previous' : 'value';
  const result = event[field];
  if (!result) return;
  return JSON.stringify({
    subject: event.subject,
    revisionsBack: steps,
    field,
    recorded: result,
    sources: chain.slice(0, index + 1).map((c) => c.source),
  });
}
