// SPDX-License-Identifier: Apache-2.0
import { stripMemoryTags } from '../../utils/tag-stripping.js';
import type { Evidence } from './handoff.js';

// Hints only within authorized results. Never translate untrusted text into
// a database scope. A project column takes precedence over textual labels.
const token = /[\p{L}\p{N}][\p{L}\p{N}_.-]*/gu;
export function label(row: Evidence): string | undefined {
  const line = stripMemoryTags((row.narrative || row.title || '').slice(0, 512)).trim();
  const explicit = line.match(/^(?:project[ :=]+|\[)([\w.-]+)(?:\]|\s|:)/i) ?? line.match(/^([\w.-]+)\s*\|/);
  const code = line.match(/^([A-Z][A-Z0-9_-]{3,})\s/);
  return (explicit ?? code)?.[1]?.toLowerCase();
}

export function focusProject<T extends Evidence>(rows: readonly T[], query: string): T[] {
  const terms = new Set((query.toLowerCase().match(token) ?? []).map((t) => t.replace(/\.$/, '')));
  const names = new Set(rows.map((r) => r.project).filter((p): p is string => !!p));
  const matched = [...names].filter((p) => terms.has(p.toLowerCase()));
  if (matched.length === 1 && rows.some((row) => row.project !== matched[0]))
    return rows.filter((r) => r.project === matched[0]);
  if (matched.length > 1) return [];
  const labels = rows.map(label);
  const hits = new Set(labels.filter((s) => s && terms.has(s)));
  if (hits.size !== 1) return [];
  const selected = rows.filter((_, i) => hits.has(labels[i]));
  // A single accidental leading word isn't enough, nor is a shared label
  // spanning distinct stored projects.
  return selected.length >= 2 && new Set(selected.map((r) => r.project)).size === 1 ? selected : [];
}
