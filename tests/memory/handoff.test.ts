import { test, expect } from 'bun:test';
import { projectHistory, handoff } from '../../src/services/memory/handoff';
import { adaptiveRank } from '../../src/services/memory/adaptive';
import { isRecursiveMemoryTool } from '../../src/shared/memory-retrieval-tools';

const row = (id: number, narrative: string, project = 'one') => ({
  id,
  narrative,
  project,
  created_at_epoch: 1700000000 + id,
});
const first = row(1, 'Ticket SYS-41 applied. Moved the cache from alpha to beta because of latency.');
const next = row(2, 'The cache was switched from beta to gamma due to capacity.');
const no = row(3, 'Proposed change rejected. Switched the cache from gamma to delta.');
test('retain a cited chain with reason and ticket, ignore rejected events', () => {
  const h = projectHistory([no, next, first]);
  expect(h.changes).toHaveLength(2);
  expect(h.changes[0]).toMatchObject({
    subject: 'cache',
    reference: 'SYS-41',
    reason: 'latency',
    value: 'beta',
  });
  expect(h.heads).toHaveLength(1);
  expect(h.heads[0]).toMatchObject({ source: 2, previous: 'beta', value: 'gamma', supersedes: 1 });
  expect(handoff([no, next, first], 'current')).toHaveLength(1);
  expect(handoff([no, next, first], 'previous')).toHaveLength(2);
});
test('do not join projects, unrelated topics, contradictory histories or ties', () => {
  for (const other of [
    { ...next, project: 'two' },
    { ...next, created_at_epoch: first.created_at_epoch },
    row(3, 'Moved queue from beta to gamma.'),
    row(3, 'Moved cache from zeta to gamma.'),
  ]) {
    expect(projectHistory([first, other]).heads).toHaveLength(2);
  }
});
test('require a verified recovery and preserve the failure separately', () => {
  const fix = row(2, 'Restore failed. Operator ran repair-index. Tests passed.');
  expect(projectHistory([fix]).recoveries[0]).toMatchObject({
    source: 2,
    action: 'repair-index',
    verification: 'Tests passed.',
  });
  for (const text of [
    'Restore failed. Operator ran repair-index.',
    'Restore failed. Operator ran repair-index. Fix failed. Tests passed.',
    'Restore failed. Operator tried repair-index. Tests passed.',
    'Restore failed. Operator ran repair-index. Not resolved.',
    'Restore failed. Operator ran repair-index. A separate unrelated build ran. Tests passed.',
  ]) {
    expect(projectHistory([row(1, text)]).recoveries).toEqual([]);
  }
});
test('private fragments are excluded, and tight budgets drop whole records', () => {
  expect(handoff([row(1, '<private>Switched the store from private to secret.</private>')])).toEqual([]);
  expect(handoff([first], '', 10)).toEqual([]);
  expect(handoff([{ ...first, facts: 'malformed' }])).toHaveLength(1);
  expect(isRecursiveMemoryTool('mcp__claude-mem__memory_handoff')).toBe(true);
});
test('current queries demote a superseded record and preserve candidate identity', () => {
  const ids = adaptiveRank('current cache', [first, next], [first, next]).map((r) => r.id);
  expect(ids).toEqual([2, 1]);
  expect(adaptiveRank('cache', [first, next], [first, next])[0].id).toBe(1);
  expect(adaptiveRank('current cache', [], [])).toEqual([]);
});
test('questions, negated switches and multiple candidate remedies are not evidence', () => {
  for (const text of [
    'Was the store changed from blue to red?',
    'We never switched the cache from slow to fast.',
    'Session failed. Ran unsafe then ran safe. Tests passed.',
    'Session failed. Operator ran unsafe. Operator ran safe and tests passed.',
  ]) {
    const h = projectHistory([row(1, text)]);
    expect(h.changes).toEqual([]);
    expect(h.recoveries.some((x) => x.action === 'unsafe')).toBeFalse();
  }
});

test('current-state queries never promote unrelated changes above a relevant match', () => {
  const local = row(8, 'Orchid uses Atlas for storage.');
  const foreign = row(9, 'Changed storage from green to blue.', 'two');
  for (const query of ['current storage for Orchid', 'storage for Orchid now', 'storage']) {
    expect(adaptiveRank(query, [local, foreign], [local, foreign])).toEqual([local, foreign]);
  }
});
test('prior queries keep accepted evidence and retain rejected proposals for explicit review', () => {
  const list = [no, next, first];
  expect(adaptiveRank('previous cache', list, list)).toEqual([next, first, no]);
  expect(adaptiveRank('previous rejected cache change', list, list)).toEqual(list);
  expect(adaptiveRank("prior proposal", list, list)).toEqual(list);
});
test('history reranking stays inside the leading candidate window and preserves ties', () => {
  const list = [no, ...Array.from({ length: 12 }, (_, i) => row(i + 12, 'Background'))];
  const hits = adaptiveRank('prior state', list, list);
  expect(hits.slice(10)).toEqual(list.slice(10));
  expect(hits[9]).toEqual(no);
  expect(new Set(hits)).toEqual(new Set(list));
});
