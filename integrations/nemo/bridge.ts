// Runs one operation in an isolated data directory. Never starts a personal
// worker, a sync client, an observer, or an outbound integration.
import { decisionContext } from '../../src/services/memory/decision-context';
import { SessionStore } from '../../src/services/sqlite/SessionStore';
import { SessionSearch } from '../../src/services/sqlite/SessionSearch';
import { redactSensitive } from '../../src/utils/redaction';
import { manualMemoryTitle } from '../../src/shared/text-truncation';

const request = await Bun.stdin.json();
const store = new SessionStore('memory.db');
const search = new SessionSearch(store.db);
const project = 'nemo';

function clean(value: string) {
  const result = redactSensitive(value, { enabled: true });
  if (result.oversize) throw new Error('Memory exceeds redaction limit');
  return result.redacted;
}

function run() {
  if (request.op === 'add') {
    store.db.transaction(() => {
      const session = store.getOrCreateManualSession(project);
      for (const item of request.items) {
        const text = clean(item.text);
        const metadata = JSON.stringify({ tags: item.tags, metadata: item.metadata },
          (_, value) => typeof value === 'string' ? clean(value) : value);
        store.storeObservation(session, project, {
          type: 'discovery', title: manualMemoryTitle(text), subtitle: 'NeMo memory',
          narrative: text, metadata, facts: [], concepts: [], files_read: [], files_modified: [],
        }, 0, 0, undefined, undefined, { skipTitleDedup: true });
      }
    }).immediate();
    return [];
  }
  if (request.op !== 'search') throw new Error('Unknown operation');
  if (request.decisionContext) {
    const recent = search.searchObservations(undefined, { project, limit: 64, orderBy: 'date_desc' });
    const context = decisionContext(recent, request.query);
    if (context) return [{ memory: context, tags: ['decision-context'], metadata: { derived: true } }];
  }
  return search.searchObservations(request.query, { limit: request.limit }).map(({ id }) => {
    const row = store.db.query('SELECT narrative, metadata FROM observations WHERE id = ?').get(id) as
      { narrative: string; metadata: string };
    return { ...JSON.parse(row.metadata), memory: row.narrative };
  });
}
try {
  console.log(JSON.stringify(run()));
} finally {
  store.close();
}
