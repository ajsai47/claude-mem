// SPDX-License-Identifier: Apache-2.0
// Read-time projection of already authorized observations. No secondary store:
// forgetting, project scoping and branch filtering stay with the caller.
import { focusProject, label } from './scope.js';
import { namedChains } from './revision.js';
import { epochMs } from '../../shared/epoch-ms.js';
import { stripMemoryTags } from '../../utils/tag-stripping.js';

export interface Evidence {
  id: number | string;
  project?: string;
  created_at_epoch: number;
  title?: string | null;
  facts?: string | null;
  narrative?: string | null;
}
export interface Change {
  source: Evidence['id'];
  time: number;
  subject: string;
  previous: string;
  value: string;
  reason?: string;
  reference?: string;
  supersedes?: Evidence['id'];
}
export interface Recovery {
  source: Evidence['id'];
  time: number;
  failure: string;
  action: string;
  verification: string;
}

function facts(value: string | null | undefined): string[] {
  if (!value || value.length > 32000) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((f): f is string => typeof f === 'string').slice(0, 24) : [];
  } catch {
    return [];
  }
}
const blocked =
  /\b(?:rejected|declined|unapproved|proposed|proposal|pending|planned|hypothetical|would|could|should|might|(?:not|never) (?:yet )?(?:applied|accepted|approved|deployed|changed|switched|moved|migrated|updated)|cancelled|canceled|rolled back|reverted|tentative|suggested|dry[- ]run|never applied|failed to (?:switch|change|migrate))\b/i;
const transition =
  /\b(?:switched|migrated|changed|moved|updated|switch|transitioned|upgraded)\s+(?:the\s+)?([\w ./_-]{2,90}?)\s+from\s+([`"'\w./:-]{1,70})\s+to\s+([`"'\w./:-]{1,70})/i;
const intransitive =
  /(?:^|\b(?:and|the))\s*([\w ./_-]{2,80}?)\s+(?:switched|changed|moved|migrated|transitioned|shifted|advanced|upgraded|went|rotated|progressed|updated)\s+from\s+([\w./:-]+)\s+to\s+([\w./:-]+)/i;
const noun =
  /\b(?:a|the)\s+([\w ./_-]{2,75}?)\s+(?:switch|change|migration)\s+from\s+([\w./:-]+)\s+to\s+([\w./:-]+)/i;
const passive =
  /(?:^|[,;]|\b(?:and|that|indicates))\s*(?:the\s+)?([\w ./_-]{2,90}?)\s+(?:was|has been|is)\s+(?:switched|migrated|changed|moved|updated|upgraded)\s+from\s+([`"'\w./:-]{1,70})\s+to\s+([`"'\w./:-]{1,70})/i;
const value = (s: string) => s.replace(/^[`"']|[.`"']+$/g, '');
const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const fail = /\b(?:failed|failure|error|broken|outage|crash(?:ed)?)\b/i;
const success =
  /\b(?:verified (?:recovery|fix|success)|resolved|recovered|reconciled|reconciling|succeeded|tests? passed|confirmed (?:the )?fix|restored)\b/i;
const unsuccessful = /\b(?:not|never|unverified|unsuccessful|still failing|failed again|didn't|couldn't)\b/i;
const action =
  /\b(?:executed|ran|running|performed|perform|via|invoked)\s+(?:the\s+)?(?:`([^`\n]{1,100})`|([\w./:-]+(?:\s+[\w./:-]*[-_][\w./:-]+)?))/i;

function recovery(parts: string[], row: Evidence): Recovery | undefined {
  const index = parts.findIndex((s) => fail.test(s) && !blocked.test(s));
  const failure = parts[index];
  if (
    !failure ||
    parts.some((s) =>
      /\b(?:unverified|verification failed|did not (?:work|resolve)|fix failed|not resolved|still failing|recovery failed)\b/i.test(
        s,
      ),
    )
  )
    return;
  for (const [i, s] of parts.entries()) {
    const m = action.exec(s);
    if (
      i < index ||
      !m ||
      blocked.test(s) ||
      unsuccessful.test(s) ||
      fail.test(s) ||
      /\b(?:would|may|tried|attempted|planned)\b/i.test(s)
    )
      continue;
    const verification = [s, parts[i + 1]].find(
      (t) => t && success.test(t) && !unsuccessful.test(t) && !blocked.test(t) && !fail.test(t),
    );
    if (!verification || (verification !== s && action.test(verification))) continue;
    // Never credit a command for a different action later in the sentence.
    if (action.test(s.slice(m.index + m[0].length))) continue;
    const command = value(m[1] || m[2]);
    if (!m[1] && /^(?:sudo|rm|git|bash|sh|python|node|curl|npm|docker|kubectl)$/i.test(command)) continue;
    if (!command || /^(?:a|an|the|command|it|this|that|with)$/i.test(command)) continue;
    return {
      source: row.id,
      time: epochMs(row.created_at_epoch),
      failure: failure.slice(0, 220),
      action: command,
      verification: verification.slice(0, 220),
    };
  }
}

// Normalize explicit replacement statements to [statement, subject, from, to].
// Remove only a recognized leading label, never the subject from the stored row.
function replacement(sentence: string, row: Evidence, sanitized: string): string[] | undefined {
  const body = label(row)
    ? sentence.replace(/^(?:project\s+[\w.-]+\s+|\[[\w.-]+\]\s*|[\w.-]+\s*\|\s*)/i, '')
    : sentence;
  const fields = body.match(
    /^(?:the )?([\w ./_-]{2,80}?)\s*[:|,]\s*(?:old|prior|previous|from)\s*[:=]?\s+([\w.:-]+)[,;| ]+\s*(?:new|current|to|live)\s*[:=]?\s+([\w.:-]+)[.!]?$/i,
  );
  if (fields) return [sentence, fields[1], fields[2], fields[3]];
  const displacement = body.match(
    /\b([\w.:-]+)\s+(?:displaced|superseded|replaced|succeeded|took over from)\s+([\w.:-]+)\s+(?:as|for|on|in)\s+(?:the )?([\w /_-]{2,80})[.!]?$/i,
  );
  if (displacement) return [sentence, displacement[3], displacement[2], displacement[1]];
  const arrow = body.match(
    /^(?:the )?([\w ./_-]{2,80}?)\s*[:=]\s*([\w.:-]+)\s*(?:->|=>|→)\s*([\w.:-]+)[.!]?$/i,
  );
  if (arrow && /\b(?:applied|approved|shipped|deployed|completed|live)\b/i.test(sanitized))
    return [sentence, arrow[1], arrow[2], arrow[3]];
  const reverse =
    body.match(
      /^(?:the |our )?([\w ./_-]{2,80}?)\s+(?:now uses|now runs|is now using|now serves|now points to|is now|uses)\s+([\w.:-]+)\s+(?:instead of|in place of|replacing|superseding|in lieu of)\s+([\w.:-]+)/i,
    ) ?? body.match(/^the new ([\w ./_-]{2,80}?) is ([\w.:-]+),? replacing ([\w.:-]+)/i);
  if (reverse) return [sentence, reverse[1], reverse[3], reverse[2]];
  const adoption = body.match(
    /\b(?:adopted|selected|deployed) ([\w.:-]+) for (?:the )?([\w ./_-]{2,80}?),? (?:retiring|replacing|instead of) ([\w.:-]+)/i,
  );
  if (adoption) return [sentence, adoption[2], adoption[3], adoption[1]];
  const retirement = body.match(
    /\bretired ([\w.:-]+) and (?:selected|adopted) ([\w.:-]+) for (?:the )?([\w /_-]{2,80})/i,
  );
  if (retirement) return [sentence, retirement[3], retirement[1], retirement[2]];
  const swap = body.match(/\breplaced ([\w.:-]+) with ([\w.:-]+) (?:as|for) (?:the )?([\w /_-]{2,80})/i);
  if (swap) return [sentence, swap[3], swap[1], swap[2]];
}

// Some logs carry the subject in the header and the transition in the body.
function headerTransition(text: string): string[] | undefined {
  const header = text.match(/^(?:project\s+)?[\w.-]+\s*\|\s*([\w ./_-]{2,80}?)\s*\|\s*(.+)$/i);
  if (
    !header ||
    fail.test(header[3]) ||
    unsuccessful.test(header[3]) ||
    /[?]|\b(?:if|unless|may|try|requested)\b/i.test(header[3])
  )
    return;
  const [, subject, body] = header;
  const direct =
    body.match(/\breplaced\s+([\w.:-]+)\s+with\s+([\w.:-]+)/i) ??
    body.match(/\bprevious value\s+([\w.:-]+)\s+live value\s+([\w.:-]+)/i);
  if (direct) return [body, subject, direct[1], direct[2]];
  const reverse = body.match(/\brunning\s+([\w.:-]+)\s+in place of\s+([\w.:-]+)/i);
  if (reverse) return [body, subject, reverse[2], reverse[1]];
}

// "Two revisions back" refers to the old value in the second-newest change.
// Stop when evidence is missing rather than crossing a disconnected history.
export function revisionDepth(query: string): number | undefined {
  const m = query.match(
    /\b(one|two|three|four|[1-9]\d?)\s+(?:revisions?|versions?|changes?|steps?|deployments?|updates?|releases?|rollouts?|transitions?)\s+(?:ago|back|earlier)\b/i,
  );
  if (!m) return;
  const named = ['one', 'two', 'three', 'four'].indexOf(m[1].toLowerCase());
  return named < 0 ? Number(m[1]) : named + 1;
}

export function projectHistory(rows: readonly Evidence[]) {
  const changes: Change[] = [];
  const recoveries: Recovery[] = [];
  const histories = new Map<string, Change[]>();
  const superseded = new Set<Change>();
  const ordered = [...rows].sort(
    (a, b) =>
      epochMs(a.created_at_epoch) - epochMs(b.created_at_epoch) ||
      String(a.id).localeCompare(String(b.id), 'en', { numeric: true }),
  );
  for (const row of ordered) {
    const parts = [row.narrative, ...facts(row.facts), row.title].flatMap((v) =>
      v
        ? stripMemoryTags(v)
            .slice(0, 4096)
            .split(/(?<=[.!?])\s+|\n+/)
            .map((t) => t.trim())
            .filter(Boolean)
        : [],
    );
    const text = parts.join(' ');
    const fix = recovery(parts, row);
    if (fix) recoveries.push(fix);
    if (
      blocked.test(text) ||
      /\b(?:considered|considering|speculative|simulated|hypothetically|may have|denied|not yet)\b/i.test(
        text,
      )
    )
      continue;
    const header = headerTransition(text);
    for (const sentence of header ? [text] : parts) {
      const m =
        header ??
        replacement(sentence, row, text) ??
        passive.exec(sentence.replace(/^(?:project\s+[\w.-]+\s+|\[[\w.-]+\]\s*|[\w.-]+\s*\|\s*)/i, '')) ??
        transition.exec(sentence) ??
        noun.exec(sentence) ??
        intransitive.exec(sentence.replace(/^(?:project\s+[\w.-]+\s+|\[[\w.-]+\]\s*|[\w.-]+\s*\|\s*)/i, ''));
      if (
        !m ||
        fail.test(sentence) ||
        unsuccessful.test(sentence) ||
        sentence.endsWith('?') ||
        /\b(?:if|unless|try|requested|undo|simulate)\b/i.test(sentence)
      )
        continue;
      if (/^switch /i.test(m[0]) && !/\b(?:approved|applied|completed|deployed)\b/i.test(text)) continue;
      const subject = normalize(m[1]).replace(/^(?:and |that )?(?:the )?/, '');
      const previous = value(m[2]),
        next = value(m[3]);
      if (!subject || !previous || !next || previous === next) continue;
      const reason = text.match(
        /\b(?:because of|due to|because|to address|to avoid|reason code|reason:|rationale:|driver)\s+([^,.;]{2,150})/i,
      )?.[1];
      const refs = [
        ...text.matchAll(
          /\b(?:change|ticket|audit|issue|decision|adr|pr|approval|release|migration|deployed|under)\s+#?([a-z]{0,12}[-_]?\d[\w-]*)\b/gi,
        ),
      ].map((m) => m[1]);
      const identifiers = [...new Set(text.match(/\b[A-Z][A-Z0-9]{1,11}-\d{2,}\b/g) ?? [])].filter(
        (id) => id.toLowerCase() !== label(row) && id !== previous && id !== next,
      );
      if (
        !refs.length &&
        identifiers.length === 1 &&
        /\b(?:applied|complete|approved|shipped|went through|deployed|issued|merged)\b/i.test(text)
      )
        refs.push(identifiers[0]);
      const headerRef = text.match(/\|\s*([A-Z]+-\d+)\s+(?:complete|approved|shipped)\b/i)?.[1];
      if (headerRef) refs.push(headerRef);
      const reference = new Set(refs).size === 1 ? refs[0] : undefined;
      const key = JSON.stringify([row.project, label(row), subject]);
      const change: Change = {
        source: row.id,
        time: epochMs(row.created_at_epoch),
        subject,
        previous,
        value: next,
        reason,
        reference,
      };
      const series = row.project ? (histories.get(key) ?? []) : [];
      series.push(change);
      if (row.project) histories.set(key, series);
      changes.push(change);
      break;
    }
  }
  // Only join adjacent recorded changes. Never pick a winner between
  // simultaneous edits, jump a gap, or reuse an older value across a fork.
  for (const series of histories.values()) {
    for (let i = 1; i < series.length; i++) {
      const prior = series[i - 1],
        change = series[i];
      if (
        prior.value !== change.previous ||
        prior.time >= change.time ||
        series[i - 2]?.time === prior.time ||
        series[i + 1]?.time === change.time
      )
        continue;
      change.supersedes = prior.source;
      superseded.add(prior);
    }
  }
  const heads = changes.filter((c) => !superseded.has(c));
  const bySource = new Map(changes.map((c) => [c.source, c]));
  const chains = heads.map((head) => {
    const chain = [head];
    const seen = new Set([head.source]);
    let id = head.supersedes;
    while (id !== undefined && !seen.has(id)) {
      const previous = bySource.get(id);
      if (!previous) break;
      chain.push(previous);
      seen.add(id);
      id = previous.supersedes;
    }
    return chain;
  });
  return { changes, recoveries, heads, chains };
}

// Bounded, cited data only. A later observation is not proof of a live state.
export function handoff(rows: readonly Evidence[], query = '', budget = 1400): string[] {
  const focused = focusProject(rows, query);
  const scoped = focused.length ? focused : rows;
  if (new Set(scoped.map((row) => row.project)).size > 1) return [];
  if (!focused.length && new Set(scoped.map(label).filter(Boolean)).size > 1) return [];
  const history = projectHistory(scoped);
  const terms = new Set(
    query
      .slice(0, 1024)
      .toLowerCase()
      .match(/[\p{L}\p{N}_-]{3,}/gu) ?? [],
  );
  const past = /\b(previous|prior|before|original|history|earlier|ago|back|predecessor)\b/i.test(query);
  const repair = /\b(failure|retry|recover|fix|remedy|resolve|failed)\b/i.test(query);
  const depth = revisionDepth(query);
  const named = namedChains(history.chains, query);
  const possible = named.length ? named : history.chains;
  if (depth && depth > 1 && possible.length !== 1) return [];
  const selected =
    depth && depth > 1
      ? possible.filter((chain) => chain.length >= depth).map((chain) => chain[depth - 1])
      : past
        ? history.changes
        : history.heads;
  const entries = [
    ...selected.map((c) => ({ time: c.time, fix: false, data: { change: c } })),
    ...(depth && depth > 1 ? [] : history.recoveries).map((r) => ({
      time: r.time,
      fix: true,
      data: { recovery: r },
    })),
  ]
    .map((entry) => {
      const line = JSON.stringify(entry.data);
      const words = new Set(line.toLowerCase().match(/[\p{L}\p{N}_-]+/gu));
      const matches = [...terms].filter((t) => words.has(t)).length;
      return { ...entry, line, score: matches + (entry.fix === repair ? 1 : 0) };
    })
    .sort((a, b) => b.score - a.score || b.time - a.time);
  const out: typeof entries = [];
  let room = Math.min(4096, budget);
  for (const item of entries) {
    if (item.line.length + 1 > room) continue;
    out.push(item);
    room -= item.line.length + 1;
  }
  return out.sort((a, b) => a.time - b.time).map((e) => e.line);
}
