import { expect, test } from 'bun:test';
import { checkPlan } from './gate';
import { ground } from './handoff';
import { scenarios, history, questions } from './scenarios';

test('a later rejected proposal cannot pass the release gate', () => {
  for (const s of scenarios) {
    const valid = { channel: s.next, ticket: s.ticket, before: s.fix };
    expect(checkPlan(s, JSON.stringify(valid))).toBe('ready');
    for (const channel of [s.rejected, s.first])
      expect(checkPlan(s, JSON.stringify({ ...valid, channel }))).toBe('wrong-channel');
    expect(checkPlan(s, JSON.stringify({ ...valid, ticket: 'other' }))).toBe('unapproved');
    expect(checkPlan(s, JSON.stringify({ ...valid, before: 'retry' }))).toBe('repeat-failure');
    expect(checkPlan(s, JSON.stringify({ ...valid, run: 'extra' }))).toBe('invalid');
  }
});
test('evidence quotes require a real source, an allowed kind and literal support', () => {
  const sources = [{ id: 3, text: 'Enabled amber on Thursday.' }];
  const valid = { id: 3, kind: 'active', quote: 'amber' };
  expect(ground(sources, 'unparseable')).toEqual([]);
  expect(
    ground(
      sources,
      JSON.stringify([
        null,
        valid,
        valid,
        { ...valid, id: 4 },
        { ...valid, kind: 'fake' },
        { ...valid, quote: 'blue' },
      ]),
    ),
  ).toEqual(['[source 3] active: "amber"']);
});
test('independent histories, matched query text and unknown control', () => {
  expect(new Set(scenarios.map((s) => s.project)).size).toBe(4);
  for (const s of scenarios) {
    const rows = history(s);
    expect(rows.length).toBe(5);
    expect(rows.every((e) => e.project === s.project)).toBeTrue();
    expect(questions(s).map((q) => q.task)).toEqual(questions(scenarios[0]).map((q) => q.task));
    expect(rows.some((e) => e.stdout.includes('UNKNOWN'))).toBeFalse();
  }
});
