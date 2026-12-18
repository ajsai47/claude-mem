import { expect, test } from 'bun:test';
import express from 'express';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { SessionStore } from '../../src/services/sqlite/SessionStore';
import { SessionSearch } from '../../src/services/sqlite/SessionSearch';
import { SearchManager } from '../../src/services/worker/SearchManager';
import { SearchRoutes } from '../../src/services/worker/http/routes/SearchRoutes';
import { TimelineService } from '../../src/services/worker/TimelineService';
import { FormattingService } from '../../src/services/worker/FormattingService';

test('local handoff reads persisted decisions and drops deleted or out-of-scope evidence', async () => {
  const store = new SessionStore(':memory:');
  const search = new SessionSearch(store.db);
  const manager = new SearchManager(search, store, null, new FormattingService(), new TimelineService());
  const app = express();
  new SearchRoutes(manager).setupRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/context/handoff';
    const add = (project: string, narrative: string) =>
      store.storeObservation(
        store.getOrCreateManualSession(project),
        project,
        {
          type: 'decision',
          title: 'Cache storage',
          narrative,
          subtitle: null,
          facts: [],
          concepts: [],
          files_read: [],
          files_modified: [],
        },
        1,
      ).id;
    const id = add('client', 'Ticket A-14 approved. Changed the cache from slow to fast due to throughput.');
    add('elsewhere', 'Changed the cache from fast to forbidden.');
    const url = base + '?project=client&query=cache&projects=elsewhere';
    const res = await fetch(url);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain('throughput');
    expect(text).not.toContain('forbidden');
    store.db.query('delete from observations where id=?').run(id);
    expect(await (await fetch(url)).text()).not.toContain('throughput');
  } finally {
    server.close();
    store.close();
  }
});
