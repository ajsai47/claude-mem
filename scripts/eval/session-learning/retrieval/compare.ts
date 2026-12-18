// Same stored text, one session vector per record. No labels or answers.
import { Database } from 'bun:sqlite';
import { adaptiveRank } from '../../../../src/services/memory/adaptive';
import { fuseByReciprocalRank } from '../../../../src/shared/reciprocal-rank-fusion';
import { decisionContext } from '../../../../src/services/memory/decision-context';
import { handoff } from '../../../../src/services/memory/handoff';

const read = async <T>(name: string): Promise<Record<string, T>> => Bun.file(name + '.json').json();
const docs = await read<string>('documents'),
  questions = await read<string>('questions');
const vectors = await read<number[]>('documents.vec'),
  qvectors = await read<number[]>('questions.vec');
// Optional frozen checkout for a paired comparison with the previous policy.
const baseline = process.env.CMEM_BASELINE_DIR;
const previous: typeof adaptiveRank | undefined = baseline
  ? (await import(baseline + '/src/services/memory/adaptive.ts')).adaptiveRank
  : undefined;
const previousContext: typeof decisionContext | undefined = baseline && await Bun.file(baseline + '/src/services/memory/decision-context.ts').exists()
  ? (await import(baseline + '/src/services/memory/decision-context.ts')).decisionContext
  : undefined;
const ids = Object.keys(docs);
const db = new Database(':memory:');
db.run('CREATE VIRTUAL TABLE corpus USING fts5(body)');
const add = db.prepare('INSERT INTO corpus(rowid,body) VALUES (?,?)');
const rows = ids.map((key, i) => {
  add.run(i + 1, docs[key]);
  return { id: i + 1, created_at_epoch: i + 1, narrative: docs[key], project: 'pool' };
});
const top = db.prepare('SELECT rowid FROM corpus WHERE corpus MATCH ? ORDER BY rank,rowid LIMIT 100');
const strategies: Record<string, Record<string, string[]>> = {
  sqlite: {},
  rrf: {},
  cmem: {},
  dense: {},
  brief: {},
  decision: {},
};
if (previous) strategies.previous = {};
if (previousContext) strategies.previous_decision = {};
for (const [id, query] of Object.entries(questions)) {
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  const keyword = (top.all(terms.map((t) => '"' + t + '"').join(' OR ')) as { rowid: number }[]).map(
    (x) => rows[x.rowid - 1],
  );
  const vec = qvectors[id];
  const semantic = rows
    .map((row, i) => {
      const v = vectors[ids[i]];
      let score = 0;
      for (let j = 0; j < v.length; j++) score += v[j] * vec[j];
      return { row, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 100)
    .map((x) => x.row);
  if (previous) {
    const prior = previous(query, semantic, keyword).slice(0, 10);
    strategies.previous[id] = prior.map(x => ids[x.id - 1]);
    if (previousContext) {
      const field = previousContext(prior.slice(0, 3), query);
      strategies.previous_decision[id] = field ? [field] : [];
    }
  }
  const ranked = adaptiveRank(query, semantic, keyword);
  for (const [key, list] of Object.entries({
    cmem: ranked,
    rrf: fuseByReciprocalRank([semantic, keyword]),
    sqlite: keyword,
    dense: semantic,
  })) {
    strategies[key][id] = list.slice(0, 10).map((x) => ids[x.id - 1]);
  }
  if (await Bun.file('targets.json').exists()) {
    const context = ranked.slice(0, 3);
    const fact = decisionContext(context, query);
    strategies.decision[id] = fact ? [fact] : [];
    strategies.brief[id] = handoff(context, query, 650);
  }
}
for (const [key, output] of Object.entries(strategies))
  await Bun.write(key + '.json', JSON.stringify(output));
db.close();
