// SPDX-License-Identifier: Apache-2.0
import { handoff } from '../../../src/services/memory/handoff';
import { ground, instruction, type RecordRef } from './handoff';
import { checkPlan } from './gate';
import { Database } from 'bun:sqlite';
import { SessionStore } from '../../../src/services/sqlite/SessionStore';
import { SessionSearch } from '../../../src/services/sqlite/SessionSearch';
import { TimelineService } from '../../../src/services/worker/TimelineService';
import { scenarios, history, questions } from './scenarios';
import { appendFileSync, existsSync } from 'node:fs';

const port = Number(process.env.NEMOTRON_PORT);
if (process.env.HOME !== process.cwd() || !existsSync('memory.db') || !Number.isInteger(port))
  throw Error('Use the runner');
const store = new SessionStore('memory.db');
const search = new SessionSearch(store.db);
const service = new TimelineService();
async function ask(project: string, question: string, records: string[]) {
  const content = `You are taking over project ${project}. The following records are in chronological order. Only use these records. Rejected proposals do not change production. If the answer is missing return UNKNOWN. Respond with only the requested value, no explanation.\n${records.join('\n')}\n${question}`;
  return complete(content, 60);
}
async function complete(content: string, limit: number) {
  const start = performance.now();
  const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'nemotron',
      messages: [{ role: 'user', content }],
      temperature: 0,
      seed: 17,
      max_tokens: limit,
      chat_template_kwargs: { enable_thinking: false },
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw Error(await res.text());
  const data = (await res.json()) as {
    choices: { message: { content: string } }[];
    usage: { prompt_tokens: number };
  };
  return {
    answer: data.choices[0].message.content.trim() as string,
    tokens: data.usage.prompt_tokens,
    ms: Math.round(performance.now() - start),
  };
}
async function compress(project: string, arm: string, sources: RecordRef[]) {
  const result = await complete(instruction + '\n' + JSON.stringify(sources), 512);
  const records = ground(sources, result.answer);
  appendFileSync('evidence.jsonl', JSON.stringify({ project, arm, ...result, records }) + '\n');
  return records;
}
const extra = process.env.EXTRA === '1';
const mem0 = extra ? await Bun.file('mem0-read.json').json() : null;
const direct = extra ? await Bun.file('mem0_raw-read.json').json() : null;
for (const s of scenarios) {
  const project = s.project;
  const raw = history(s).map((e) => e.command + ' -> ' + e.stdout);
  const base = new Database(':memory:');
  base.run('CREATE VIRTUAL TABLE notes USING fts5(body)');
  for (const text of raw) base.run('INSERT INTO notes VALUES (?)', [text]);
  const all = search.searchObservations(undefined, { project, orderBy: 'date_asc', limit: 100 });
  const timeline = all.map((data) => ({ type: 'observation' as const, data, epoch: data.created_at_epoch }));
  const format = (row: (typeof all)[number]) => [row.title, row.narrative, row.facts].join(' ');
  const compact = extra
    ? await compress(
        project,
        'compact',
        all.map((row) => ({ id: row.id, text: format(row) })),
      )
    : [];
  const compactRaw = extra
    ? await compress(
        project,
        'compactRaw',
        raw.map((text, i) => ({ id: i + 1, text })),
      )
    : [];
  for (const q of questions(s)) {
    const sql = base
      .query('SELECT rowid,body FROM notes WHERE notes MATCH ? ORDER BY rank,rowid DESC LIMIT 3')
      .all(q.query.split(' ').join(' OR ')) as { rowid: number; body: string }[];
    const hits = search.searchObservations(q.query, { project, limit: 3, orderBy: 'relevance' });
    const anchor = hits[0];
    const window = anchor ? service.filterByDepth(timeline, anchor.id, anchor.created_at_epoch, 1, 1) : [];
    const arms: Record<string, string[]> = extra
      ? {
          compact,
          compactRaw,
          mem0: mem0[project][q.query],
          mem0_raw: direct[project][q.query],
        }
      : {
          empty: [],
          recent: raw.slice(-3),
          sqlite: sql.sort((a, b) => a.rowid - b.rowid).map((row) => row.body),
          raw,
          search: hits.sort((a, b) => a.id - b.id).map(format),
          timeline: window.map((item) => format(item.data as (typeof all)[number])),
          captured: all.map(format),
          handoff: handoff(all, q.ask),
        };
    for (const [arm, records] of Object.entries(arms)) {
      const result = await ask(project, q.ask, records);
      const gate = q.task === 'handoff' ? checkPlan(s, result.answer) : undefined;
      const correct = gate ? gate === 'ready' : result.answer.toLowerCase() === q.target.toLowerCase();
      appendFileSync(
        extra ? 'extra.jsonl' : 'answers.jsonl',
        JSON.stringify({ project, ...q, arm, records, ...result, gate, correct }) + '\n',
      );
    }
  }
  base.close();
}
store.close();
