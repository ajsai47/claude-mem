// SPDX-License-Identifier: Apache-2.0
import { epochMs } from '../../shared/epoch-ms.js';
import { stripMemoryTags } from '../../utils/tag-stripping.js';
import type { Change, Evidence } from './handoff.js';

export function phrase(text: string) {
  return ' ' + (text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).join(' ') + ' ';
}

// Resolve overlapping setting names by keeping the most specific match.
// Multiple independent matches are ambiguous. Each change remains identified
// by its observation, even when a deployment returns to a previous value.
export function namedChains(chains: Change[][], question: string) {
  const q = phrase(question);
  const candidates = chains.filter(([head]) => q.includes(phrase(head.subject)));
  return candidates.filter(
    ([head]) =>
      !candidates.some(
        ([other]) =>
          other.subject.length > head.subject.length && phrase(other.subject).includes(phrase(head.subject)),
      ),
  );
}

// Keep unexplained same-setting updates visible to the reader. Do not turn
// a confident parse of an older record into a claim about the latest state.
export function unresolved(
  rows: readonly Evidence[],
  chain: Change[],
  since: number,
  parsed: readonly Change[],
) {
  const sources = new Set(parsed.map((c) => c.source));
  const subject = phrase(chain[0].subject);
  return rows.filter((row) => {
    if (sources.has(row.id) || epochMs(row.created_at_epoch) < since) return false;
    const text = stripMemoryTags([row.narrative, row.title, row.facts].join(' ').slice(0, 8192));
    return (
      phrase(text).includes(subject) &&
      !/\b(?:rejected|declined|cancelled|canceled|never applied|not approved)\b/i.test(text)
    );
  });
}
