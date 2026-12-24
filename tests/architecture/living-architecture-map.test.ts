import { afterEach, describe, expect, it } from 'bun:test';
import express from 'express';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  detectMapStaleness,
  formatLivingArchitectureMapJson,
  formatLivingArchitectureMapMarkdown,
  mergeRuntimeCallPaths,
} from '../../src/services/architecture/living-architecture-map.js';
import { SessionStore } from '../../src/services/sqlite/SessionStore.js';
import { SessionSearch } from '../../src/services/sqlite/SessionSearch.js';
import { SearchManager } from '../../src/services/worker/SearchManager.js';
import { FormattingService } from '../../src/services/worker/FormattingService.js';
import { TimelineService } from '../../src/services/worker/TimelineService.js';
import { SearchRoutes } from '../../src/services/worker/http/routes/SearchRoutes.js';
import { MemoryRoutes } from '../../src/services/worker/http/routes/MemoryRoutes.js';
import { ModeManager } from '../../src/services/domain/ModeManager.js';
import { SettingsDefaultsManager } from '../../src/shared/SettingsDefaultsManager.js';

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cmem-arch-map-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'src', 'routes'), { recursive: true });
  mkdirSync(join(dir, 'src', 'auth'), { recursive: true });
  writeFileSync(join(dir, 'src', 'routes', 'oauth.ts'), 'export function handleOAuth() { return 1; }\n');
  writeFileSync(join(dir, 'src', 'auth', 'redirect.ts'), 'export function validateRedirect() { return true; }\n');

  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Living Architecture Maps', () => {
  it('merges and deduplicates call paths, edges, and files per (project, endpoint/entry) and tags hashes + commitSha', () => {
    const repoDir = makeTempRepo();
    const map1 = mergeRuntimeCallPaths('mcphub', [
      {
        project: 'mcphub',
        endpoint: 'POST /oauth/callback',
        entryPoint: 'handleOAuth',
        hops: ['handleOAuth', 'validateRedirect', 'issueToken'],
        edges: [
          { from: 'handleOAuth', to: 'validateRedirect', file: 'src/routes/oauth.ts', line: 12 },
          { from: 'validateRedirect', to: 'issueToken', file: 'src/auth/redirect.ts', line: 4 },
        ],
        files: ['src/routes/oauth.ts'],
      },
      {
        project: 'mcphub',
        endpoint: 'POST /oauth/callback',
        entryPoint: 'handleOAuth',
        hops: ['handleOAuth', 'validateRedirect', 'auditLog'],
        edges: [
          { from: 'handleOAuth', to: 'validateRedirect', file: 'src/routes/oauth.ts', line: 12 },
          { from: 'validateRedirect', to: 'auditLog', file: 'src/auth/redirect.ts', line: 9 },
        ],
        files: ['src/auth/redirect.ts'],
      },
    ], { repoDir, now: () => '2026-12-23T00:00:00Z' });

    expect(map1.entries).toHaveLength(1);
    const entry = map1.entries[0];
    expect(entry.observationCount).toBe(2);
    expect(entry.hops).toEqual(['handleOAuth', 'validateRedirect', 'issueToken', 'auditLog']);
    expect(entry.files).toEqual(['src/routes/oauth.ts', 'src/auth/redirect.ts']);
    expect(entry.edges.find(e => e.from === 'handleOAuth' && e.to === 'validateRedirect')?.count).toBe(2);
    expect(Object.keys(map1.sourceHashes)).toEqual(['src/auth/redirect.ts', 'src/routes/oauth.ts']);
    expect(map1.sourceHashes['src/routes/oauth.ts']).toMatch(/^[0-9a-f]{64}$/);
    expect(map1.commitSha).toMatch(/^[0-9a-f]{40}$/);

    // Fresh repo should not be stale.
    const fresh = detectMapStaleness(map1, repoDir);
    expect(fresh.stale).toBe(false);
    expect(fresh.reason).toBe('fresh');
    expect(fresh.changedFiles).toEqual([]);

    // Formatters produce valid Markdown and JSON.
    const md = formatLivingArchitectureMapMarkdown(map1);
    expect(md).toContain('# Living Architecture Map: mcphub');
    expect(md).toContain('POST /oauth/callback (handleOAuth) [seen x2]');
    expect(md).toContain('handleOAuth -> validateRedirect -> issueToken -> auditLog');

    const jsonParsed = JSON.parse(formatLivingArchitectureMapJson(map1));
    expect(jsonParsed.project).toBe('mcphub');
    expect(jsonParsed.entries).toHaveLength(1);
  });

  it('detects source hash changes, missing files, and commit SHA advances', () => {
    const repoDir = makeTempRepo();
    const map = mergeRuntimeCallPaths('mcphub', [
      {
        project: 'mcphub',
        entryPoint: 'handleOAuth',
        hops: ['handleOAuth', 'validateRedirect'],
        files: ['src/routes/oauth.ts', 'src/auth/redirect.ts'],
      },
    ], { repoDir });

    // Edit tracked file without committing -> source_hash_changed
    writeFileSync(join(repoDir, 'src', 'routes', 'oauth.ts'), 'export function handleOAuth() { return 2; }\n');
    const hashChanged = detectMapStaleness(map, repoDir);
    expect(hashChanged.stale).toBe(true);
    expect(hashChanged.reason).toBe('source_hash_changed');
    expect(hashChanged.changedFiles).toEqual(['src/routes/oauth.ts']);

    // Commit the change -> both_changed
    execFileSync('git', ['add', '-A'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'update oauth'], { cwd: dirOr(repoDir), stdio: 'ignore' });
    const bothChanged = detectMapStaleness(map, repoDir);
    expect(bothChanged.stale).toBe(true);
    expect(bothChanged.reason).toBe('both_changed');
    expect(bothChanged.currentCommitSha).not.toBe(bothChanged.expectedCommitSha);

    // Re-merge with new commit + delete one tracked file -> source_file_missing
    const refreshed = mergeRuntimeCallPaths('mcphub', [], { repoDir, existingMap: map });
    expect(detectMapStaleness(refreshed, repoDir).stale).toBe(false);
    unlinkSync(join(repoDir, 'src', 'auth', 'redirect.ts'));
    const missing = detectMapStaleness(refreshed, repoDir);
    expect(missing.stale).toBe(true);
    expect(missing.reason).toBe('source_file_missing');
    expect(missing.missingFiles).toEqual(['src/auth/redirect.ts']);
  });

  it('scrubs secrets BEFORE pruning/truncating markdown and preserves Verified Invariants + STALE banner', () => {
    const repoDir = makeTempRepo();
    const fakeTok = ['tok', 'secret_endpoint_111'].join('_');
    const fakeInvariantKey = ['sk', 'secret', 'invariant', '9999'].join('-');
    const fakeWhsecPrefix = ['whsec', 'secret_hop'].join('_');
    const map = mergeRuntimeCallPaths('sec-proj', [
      {
        project: 'sec-proj',
        endpoint: `POST /login?token=${fakeTok}`,
        entryPoint: 'loginHandler',
        hops: ['loginHandler', 'checkUser alice.secret@example.com'],
        files: ['src/routes/oauth.ts'],
        invariant: `Always validate redirect with Bearer ${fakeInvariantKey}`,
        updatedAt: '2026-12-23T01:00:00Z',
      },
      {
        project: 'sec-proj',
        endpoint: 'GET /items',
        entryPoint: 'listItems',
        hops: ['listItems', 'queryDb', 'serializeItems'],
        files: ['src/auth/redirect.ts'],
        invariant: 'Scope cache key by tenant id',
        updatedAt: '2026-12-23T02:00:00Z',
      },
      {
        project: 'sec-proj',
        endpoint: 'POST /webhook',
        entryPoint: 'handleWebhook',
        hops: Array.from({ length: 12 }, (_, i) => `step_${i}_${fakeWhsecPrefix}_${i}999`),
        files: ['src/routes/oauth.ts', 'src/auth/redirect.ts'],
        updatedAt: '2026-12-23T03:00:00Z',
      },
    ], {
      repoDir,
      invariants: Array.from({ length: 10 }, (_, i) => `Invariant #${i + 1}: enforce rule ${i + 1}`),
    });

    // Capped at max 8 unique verifiedInvariants
    expect(map.verifiedInvariants).toHaveLength(8);
    expect(map.verifiedInvariants?.at(-1)).toBe('Invariant #10: enforce rule 10');

    writeFileSync(join(repoDir, 'src', 'routes', 'oauth.ts'), 'export function handleOAuth() { return 99; }\n');
    const staleness = detectMapStaleness(map, repoDir);

    const md = formatLivingArchitectureMapMarkdown(map, 750, staleness);
    expect(md.length).toBeLessThanOrEqual(750);
    expect(md).toContain('[STALE: source_hash_changed; changed: src/routes/oauth.ts]');
    expect(md).toContain('## Verified Invariants');
    expect(md).not.toContain(fakeTok);
    expect(md).not.toContain('alice.secret@example.com');
    expect(md).not.toContain(fakeInvariantKey);
    expect(md).not.toContain(fakeWhsecPrefix);
    expect(md).not.toMatch(/<redacted[^>]*$/);

    // Boundary check: never split <redacted .../> tag across tight character caps
    for (const cap of [140, 145, 150, 155, 160]) {
      const tiny = formatLivingArchitectureMapMarkdown(map, cap, staleness);
      expect(tiny.length).toBeLessThanOrEqual(cap);
      expect(tiny).not.toMatch(/<redacted[^>]*$/);
      expect(tiny).not.toContain(fakeTok);
      expect(tiny).not.toContain(fakeInvariantKey);
    }
  });

  it('persists Living Architecture Maps in SQLite (v78), updates on verified pinpoint-bridge save, and injects at SessionStart', async () => {
    expect(SettingsDefaultsManager.getAllDefaults().CLAUDE_MEM_LIVING_MAP_MAX_TOKENS).toBe('800');

    const repoDir = makeTempRepo();
    const dataDir = mkdtempSync(join(tmpdir(), 'cmem-arch-db-'));
    tempDirs.push(dataDir);

    const prevDataDir = process.env.CLAUDE_MEM_DATA_DIR;
    const prevWelcome = process.env.CLAUDE_MEM_WELCOME_HINT_ENABLED;
    const prevWorkState = process.env.CLAUDE_MEM_WORK_STATE_ENABLED;
    const prevShowLast = process.env.CLAUDE_MEM_CONTEXT_SHOW_LAST_MESSAGE;

    process.env.CLAUDE_MEM_DATA_DIR = dataDir;
    process.env.CLAUDE_MEM_WELCOME_HINT_ENABLED = 'true';
    process.env.CLAUDE_MEM_WORK_STATE_ENABLED = 'false';
    process.env.CLAUDE_MEM_CONTEXT_SHOW_LAST_MESSAGE = 'false';

    ModeManager.getInstance().loadMode('code');
    const store = new SessionStore(join(dataDir, 'claude-mem.db'));
    const dbManager = {
      getConnection: () => store.db,
      getSessionStore: () => store,
      getChromaSync: () => null,
      getCloudSync: () => null,
    };
    const searchManager = new SearchManager(
      new SessionSearch(store.db),
      store,
      null,
      new FormattingService(),
      new TimelineService(),
    );
    const searchRoutes = new SearchRoutes(searchManager, null);
    const memoryRoutes = new MemoryRoutes(dbManager as any, 'arch-e2e-proj');

    const app = express();
    app.use(express.json());
    searchRoutes.setupRoutes(app);
    memoryRoutes.setupRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const project = 'arch-e2e-proj';

      // 1. Unverified save (verified: false) must NOT create a Living Architecture Map
      const unverifiedRes = await fetch(`${baseUrl}/api/memory/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          project,
          cwd: repoDir,
          title: '[UNRESOLVED] Failing attempt',
          text: 'Attempted fix still failing',
          metadata: {
            source: 'pinpoint-bridge',
            verified: false,
            pinpointBridge: {
              source: 'pinpoint-bridge',
              scenarioId: 's1',
              verified: false,
              entryPoint: 'handleOAuth',
              callPath: ['handleOAuth'],
              filesChanged: ['src/routes/oauth.ts'],
              invariant: 'Should not be saved as verified',
            },
          },
        }),
      });
      expect(unverifiedRes.status).toBe(200);
      expect(store.getLivingArchitectureMap(project)).toBeNull();

      // 2. Verified save (verified: true) persists Living Architecture Map and scrubs secrets
      const fakeSaveKey = ['sk', 'secret', '123456'].join('-');
      const verifiedRes = await fetch(`${baseUrl}/api/memory/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          project,
          cwd: repoDir,
          title: 'Pinpoint [s1]: handleOAuth fix',
          text: 'Fixed OAuth redirect validation',
          metadata: {
            source: 'pinpoint-bridge',
            verified: true,
            pinpointBridge: {
              source: 'pinpoint-bridge',
              scenarioId: 's1',
              sessionNum: 1,
              verified: true,
              entryPoint: 'handleOAuth',
              endpoint: 'POST /oauth/callback',
              callPath: ['handleOAuth (src/routes/oauth.ts:1)', 'validateRedirect (src/auth/redirect.ts:1)'],
              edges: [{ from: 'handleOAuth', to: 'validateRedirect', file: 'src/auth/redirect.ts', line: 1 }],
              filesChanged: ['src/routes/oauth.ts', 'src/auth/redirect.ts'],
              invariant: `Reject unverified redirect host for Bearer ${fakeSaveKey}`,
            },
          },
        }),
      });
      expect(verifiedRes.status).toBe(200);

      const stored = store.getLivingArchitectureMap(project);
      expect(stored).not.toBeNull();
      expect(stored?.repoDir).toBe(repoDir);
      expect(stored?.map.entries).toHaveLength(1);
      expect(stored?.map.verifiedInvariants).toHaveLength(1);
      expect(stored?.map.verifiedInvariants?.[0]).not.toContain(fakeSaveKey);

      // 3. SessionStart (/api/context/inject) injects Living Architecture Map for agent (colors=false)
      const injectRes = await fetch(`${baseUrl}/api/context/inject?projects=${encodeURIComponent(project)}&cwd=${encodeURIComponent(repoDir)}`);
      expect(injectRes.status).toBe(200);
      const injectBody = await injectRes.text();
      expect(injectBody).toContain(`# Living Architecture Map: ${project}`);
      expect(injectBody).toContain('## Verified Invariants');
      expect(injectBody).toContain('POST /oauth/callback (handleOAuth)');
      expect(injectBody).not.toContain(fakeSaveKey);
      expect(injectBody).not.toContain('[STALE:');

      // 4. Modify tracked file -> /api/context/inject detects staleness live
      writeFileSync(join(repoDir, 'src', 'routes', 'oauth.ts'), 'export function handleOAuth() { return 42; }\n');
      const staleInjectBody = await (await fetch(`${baseUrl}/api/context/inject?projects=${encodeURIComponent(project)}&cwd=${encodeURIComponent(repoDir)}`)).text();
      expect(staleInjectBody).toContain('[STALE: source_hash_changed; changed: src/routes/oauth.ts]');

      // 5. Even when observations table is empty, Living Architecture Map bypasses WELCOME_HINT_TEMPLATE
      store.db.run('DELETE FROM observations');
      const emptyObsInject = await (await fetch(`${baseUrl}/api/context/inject?projects=${encodeURIComponent(project)}&cwd=${encodeURIComponent(repoDir)}`)).text();
      expect(emptyObsInject).toContain(`# Living Architecture Map: ${project}`);
      expect(emptyObsInject).not.toContain('This project has no memory yet');

      // 6. Human preview (colors=true) omits Living Architecture Map so banner offsets stay untouched
      const humanInject = await (await fetch(`${baseUrl}/api/context/inject?projects=${encodeURIComponent(project)}&cwd=${encodeURIComponent(repoDir)}&colors=true`)).text();
      expect(humanInject).not.toContain('# Living Architecture Map:');
    } finally {
      await new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
      store.close();
      if (prevDataDir === undefined) delete process.env.CLAUDE_MEM_DATA_DIR;
      else process.env.CLAUDE_MEM_DATA_DIR = prevDataDir;
      if (prevWelcome === undefined) delete process.env.CLAUDE_MEM_WELCOME_HINT_ENABLED;
      else process.env.CLAUDE_MEM_WELCOME_HINT_ENABLED = prevWelcome;
      if (prevWorkState === undefined) delete process.env.CLAUDE_MEM_WORK_STATE_ENABLED;
      else process.env.CLAUDE_MEM_WORK_STATE_ENABLED = prevWorkState;
      if (prevShowLast === undefined) delete process.env.CLAUDE_MEM_CONTEXT_SHOW_LAST_MESSAGE;
      else process.env.CLAUDE_MEM_CONTEXT_SHOW_LAST_MESSAGE = prevShowLast;
    }
  });
});

function dirOr(dir: string): string {
  return dir;
}
