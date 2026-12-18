import { test, expect } from 'bun:test';
import { decisionContext } from '../../src/services/memory/decision-context';
import { projectHistory } from '../../src/services/memory/handoff';

const note = (id: number, text: string, owner = 'acme-1') => ({
  id,
  created_at_epoch: 1700000000 + id,
  project: 'work',
  narrative: '[' + owner + '] ' + text,
});
const rows = [
  note(1, 'Ticket A-11 shipped. Changed the cache from red to green.'),
  note(2, 'Adopted blue for the cache, retiring green. Approval A-12.'),
  note(3, 'The cache now uses purple instead of blue. Issue A-13 closed.'),
  note(4, 'Proposed change rejected. Changed the cache from purple to black.'),
  note(5, 'Changed the cache from purple to forbidden.', 'acme-10'),
];

test('selects one cited field at a requested depth, without sibling identifiers', () => {
  for (const [q, value, ids] of [
    ['current cache', 'purple', [3]],
    ['prior cache', 'blue', [3]],
    ['cache two changes ago', 'green', [3, 2]],
    ['cache three revisions back', 'red', [3, 2, 1]],
    ['latest cache ticket', 'A-13', [3]],
    ['previous cache ticket', 'A-12', [3, 2]],
  ] as const) {
    const line = decisionContext([...rows].reverse(), 'acme-1 ' + q)!;
    expect(JSON.parse(line)).toMatchObject({ recorded: value, sources: ids });
    expect(line).not.toContain('forbidden');
  }
});
test('no derived field when identity, subject or chain is ambiguous', () => {
  for (const q of [
    'acme-1 cache four revisions back',
    'acme-1 current queue',
    'current cache',
    'acme-10 current cache',
    'acme-1 rejected cache',
    'acme-1 cache history',
  ])
    expect(decisionContext(rows, q)).toBeUndefined();
  expect(decisionContext([rows[0], rows[2]], 'acme-1 cache two revisions back')).toBeUndefined();
  expect(
    decisionContext([rows[0], { ...rows[1], project: 'elsewhere' }], 'acme-1 current cache'),
  ).toBeUndefined();
});
test('never project tentative or contradictory replacement text', () => {
  for (const s of [
    'If the cache now uses red instead of blue.',
    'We considered adopting red for the cache, retiring blue.',
    'The cache now uses red instead of blue?',
    'We never adopted red for the cache, retiring blue.',
    'Planned change. Adopted red for the cache, retiring blue.',
  ])
    expect(projectHistory([note(1, s)]).changes).toEqual([]);
});

test('a three-result window retains the head and intermediate evidence for a third revision lookup', async () => {
  const { adaptiveRank } = await import('../../src/services/memory/adaptive');
  const events = [...rows, note(6, 'Changed the cache from purple to gold.')];
  const query = 'acme-1 cache three revisions ago';
  const top = adaptiveRank(query, events, events).slice(0, 3);
  expect(top.map((row) => row.id)).toEqual([2, 3, 6]);
  expect(JSON.parse(decisionContext(top, query)!).recorded).toBe('green');
});

test('a repeated value is a new event and must not collapse earlier revisions', () => {
  const events = [
    note(11, 'The storage tier transitioned from A to B.'),
    note(12, 'C displaced B as the storage tier.'),
    note(13, 'D replaced C for the storage tier.'),
    note(14, 'The storage tier shifted from D to B.'),
    note(15, 'Changed the storage tier backup from B to E.'),
  ];
  const result = decisionContext(events.reverse(), 'acme-1 storage tier three updates ago');
  expect(JSON.parse(result!)).toMatchObject({ recorded: 'B', sources: [14, 13, 12] });
  expect(JSON.parse(decisionContext(events, 'acme-1 current storage tier backup')!)).toMatchObject({
    recorded: 'E',
    sources: [15],
  });
  expect(JSON.parse(decisionContext(events, 'acme-1 current storage tier')!)).toMatchObject({
    recorded: 'B',
    sources: [14],
  });
});
test('unknown newer wording prevents stale confidence, including between otherwise continuous updates', () => {
  const update = note(9, 'The cache is under different management with silver now.');
  expect(decisionContext([...rows, update], 'acme-1 current cache')).toBeUndefined();
  const last = note(10, 'Changed cache from purple to silver.');
  expect(decisionContext([...rows, update, last], 'acme-1 cache two changes ago')).toBeUndefined();
  expect(JSON.parse(decisionContext([...rows, update, last], 'acme-1 current cache')!).recorded).toBe(
    'silver',
  );
});
test('explicit fields and applied arrows preserve direction without promoting a proposal', () => {
  const events = [
    note(1, 'Storage: old A, new B.'),
    note(2, 'Applied. Storage: B → C.'),
    note(3, 'Rejected. Storage: C → D.'),
  ];
  expect(projectHistory(events).chains[0].map((c) => c.value)).toEqual(['C', 'B']);
  expect(projectHistory([note(4, 'Storage: C → D?')]).changes).toHaveLength(0);
});
