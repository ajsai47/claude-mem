import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsDefaultsManager } from '../../src/shared/SettingsDefaultsManager.js';
import { shouldSkipObserverForPinpointBridge } from '../../src/shared/hook-constants.js';
import { SessionStore } from '../../src/services/sqlite/SessionStore.js';
import { SessionManager } from '../../src/services/worker/SessionManager.js';
import {
  PINPOINT_BRIDGE_DEFAULT_MAX_CHARS,
  PINPOINT_TRACE_INSPECT_MAX_CHARS,
  capTraceInspectionOutput,
  distillPinpointTraceDiff,
  isPinpointBridgeEnabled,
  parsePinpointTracesJsonl,
  redactSensitiveContent,
  resolvePinpointBridgeConfig,
  scrubAndTruncate,
} from '../../src/services/integrations/pinpoint-bridge.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Pinpoint bridge settings & observer skip gate', () => {
  it('defaults to opt-in off with skip-observer off and 1500 max chars', () => {
    const defaults = SettingsDefaultsManager.getAllDefaults();
    expect(defaults.CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED).toBe('false');
    expect(defaults.CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER).toBe('false');
    expect(defaults.CLAUDE_MEM_PINPOINT_BRIDGE_MAX_CHARS).toBe('1500');

    expect(isPinpointBridgeEnabled({})).toBe(false);
    expect(resolvePinpointBridgeConfig({})).toEqual({
      enabled: false,
      skipObserver: false,
      maxChars: PINPOINT_BRIDGE_DEFAULT_MAX_CHARS,
    });
  });

  it('skips observer only when bridge is enabled, skip-observer is true, and .pinpoint/traces.jsonl exists', () => {
    const untracedRepo = makeTempDir('pinpoint-untraced-');
    const tracedRepo = makeTempDir('pinpoint-traced-');
    mkdirSync(join(tracedRepo, '.pinpoint'), { recursive: true });
    writeFileSync(join(tracedRepo, '.pinpoint', 'traces.jsonl'), '{"traceId":"1","ok":false}\n');

    expect(shouldSkipObserverForPinpointBridge({}, tracedRepo)).toBe(false);
    expect(
      shouldSkipObserverForPinpointBridge(
        { CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED: 'true', CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER: 'false' },
        tracedRepo,
      ),
    ).toBe(false);
    expect(
      shouldSkipObserverForPinpointBridge(
        { CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED: 'false', CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER: 'true' },
        tracedRepo,
      ),
    ).toBe(false);
    expect(
      shouldSkipObserverForPinpointBridge(
        { CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED: 'true', CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER: 'true' },
        untracedRepo,
      ),
    ).toBe(false);
    expect(
      shouldSkipObserverForPinpointBridge(
        { CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED: 'true', CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER: 'true' },
        tracedRepo,
      ),
    ).toBe(true);
  });

  it('SessionManager suppresses passive queueing for traced sessions when opted in and preserves untraced sessions', () => {
    const dbDir = makeTempDir('pinpoint-sm-db-');
    const untracedRepo = makeTempDir('pinpoint-sm-untraced-');
    const tracedRepo = makeTempDir('pinpoint-sm-traced-');
    mkdirSync(join(tracedRepo, '.pinpoint'), { recursive: true });
    writeFileSync(join(tracedRepo, '.pinpoint', 'traces.jsonl'), '{"traceId":"t1"}\n');

    const store = new SessionStore(join(dbDir, 'claude-mem.db'));
    const dbManager = {
      getConnection: () => store.db,
      getSessionStore: () => store,
      getSessionById: (id: number) => store.getSessionById(id),
    };
    const sessionManager = new SessionManager(dbManager as any);
    const sessionDbId = store.createSDKSession('content-pinpoint-sm', 'proj', 'debug bug');

    const prevEnabled = process.env.CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED;
    const prevSkip = process.env.CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER;
    try {
      process.env.CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED = 'true';
      process.env.CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER = 'true';

      const skippedObs = sessionManager.queueObservation(sessionDbId, {
        tool_name: 'Read',
        tool_input: { file_path: 'src/app.ts' },
        tool_response: 'ok',
        prompt_number: 1,
        cwd: tracedRepo,
      });
      const skippedSum = sessionManager.queueSummarize(sessionDbId, 'done', 1, undefined, tracedRepo);
      expect(skippedObs).toBe(0);
      expect(skippedSum).toBe(0);

      const keptObs = sessionManager.queueObservation(sessionDbId, {
        tool_name: 'Read',
        tool_input: { file_path: 'README.md' },
        tool_response: 'ok',
        prompt_number: 1,
        cwd: untracedRepo,
      });
      const keptSum = sessionManager.queueSummarize(sessionDbId, 'done', 1, undefined, untracedRepo);
      expect(keptObs).toBeGreaterThan(0);
      expect(keptSum).toBeGreaterThan(0);
    } finally {
      if (prevEnabled === undefined) delete process.env.CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED;
      else process.env.CLAUDE_MEM_PINPOINT_BRIDGE_ENABLED = prevEnabled;
      if (prevSkip === undefined) delete process.env.CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER;
      else process.env.CLAUDE_MEM_PINPOINT_BRIDGE_SKIP_OBSERVER = prevSkip;
      store.close();
    }
  });
});

describe('Pinpoint bridge deterministic scrubber & trace diff distillation', () => {
  it('scrubs headers, Bearer, JWTs, prefixed keys, raw/encoded query params, and emails', () => {
    // Construct synthetic credential fixtures dynamically so static secret scanners do not flag test literals.
    const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1c2VyXzEyMyJ9', 'sigSecretXYZ123'].join('.');
    const fakeOpenAiKey = ['sk', 'test', 'openai', 'secret', '999999'].join('-');
    const fakeStripeKey = ['pk', 'live', 'stripePublicOrSecret9999'].join('_');
    const fakeWebhookKey = ['whsec', 'webhookSigningSecret123456'].join('_');
    const fakeTokKey = ['tok', 'sessionTokenSecret12345'].join('_');
    const fakeGhPat = ['ghp', 'githubPersonalAccessToken1234567890abcd'].join('_');
    const fakeGoogleKey = ['AIza', 'SyFakeGoogleApiKey1234567890abcdef'].join('');
    const fakeSlackToken = ['xoxb', '1234567890', 'slackbotsecret'].join('-');

    const sampleSecrets = [
      'authHeaderValSecret123',
      'sessionid=cookieSecret999',
      'sid=setCookieSecret888',
      'apiKeySecret777',
      'webhookSecret666',
      'authTokenSecret555',
      'standaloneBearerSecret444',
      fakeJwt,
      fakeOpenAiKey,
      fakeStripeKey,
      fakeWebhookKey,
      fakeTokKey,
      fakeGhPat,
      fakeGoogleKey,
      fakeSlackToken,
      'rawQuerySecretToken111',
      'rawQueryApiKey222',
      'encodedTokenSecret333',
      'encodedApiKey444',
      'alice.dev@example.com',
      'bob.ops%40corp.example.org',
    ];

    const payload = [
      'Authorization: Bearer authHeaderValSecret123',
      'Cookie: sessionid=cookieSecret999; theme=dark',
      'Set-Cookie: sid=setCookieSecret888; HttpOnly',
      'X-API-Key: apiKeySecret777',
      'X-Webhook-Secret: webhookSecret666',
      'X-Auth-Token: authTokenSecret555',
      'Header note: Bearer standaloneBearerSecret444',
      `JWT: ${fakeJwt}`,
      `Keys: ${[fakeOpenAiKey, fakeStripeKey, fakeWebhookKey, fakeTokKey, fakeGhPat, fakeGoogleKey, fakeSlackToken].join(' ')}`,
      'Raw URL: https://api.test/cb?token=rawQuerySecretToken111&api_key=rawQueryApiKey222&page=1',
      'Encoded URL: https://api.test/cb%3Ftoken%3DencodedTokenSecret333%26api_key%3DencodedApiKey444%26ok%3D1',
      'Contacts: alice.dev@example.com and bob.ops%40corp.example.org',
    ].join('\n');

    const res = redactSensitiveContent(payload);
    expect(res.totalCount).toBeGreaterThanOrEqual(15);
    for (const secret of sampleSecrets) {
      expect(res.redacted).not.toContain(secret);
    }
    expect(res.redacted).toContain('&page=1');
    expect(res.redacted).toContain('%26ok%3D1');
  });

  it('scrubs BEFORE truncation so trailing secrets never leak past maxChars', () => {
    const padding = 'step_ok '.repeat(350); // ~2800 chars
    const leadingSecret = ['sk', 'test', 'leading', 'secret', '999'].join('-');
    const input = `start ${leadingSecret} ${padding} tail_secret https://app.test/oauth%3Ftoken%3DtrailingEncodedSecret999%26api_key%3DtrailingKey888 alice@tail.example.com`;
    const result = scrubAndTruncate(input, 1500);

    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(1500);
    expect(result.redactedCount).toBeGreaterThanOrEqual(3);
    expect(result.text).not.toContain(leadingSecret);
    expect(result.text).not.toContain('trailingEncodedSecret999');
    expect(result.text).not.toContain('trailingKey888');
    expect(result.text).not.toContain('alice@tail.example.com');
  });

  it('scrubs JSON set-cookie arrays, mixed query params, multi-line Set-Cookie without double counting, and boundary prefixed keys without partial <redacted tags', () => {
    const cookieJson = JSON.stringify({
      headers: {
        'set-cookie': ['sid=cookie_one', 'csrf=cookie_two', 'prefs=cookie_three'],
      },
    });
    const scrubbedCookieJson = redactSensitiveContent(cookieJson);
    expect(scrubbedCookieJson.redacted).not.toContain('cookie_one');
    expect(scrubbedCookieJson.redacted).not.toContain('cookie_two');
    expect(scrubbedCookieJson.redacted).not.toContain('cookie_three');
    expect(scrubbedCookieJson.totalCount).toBe(3);
    expect(() => JSON.parse(scrubbedCookieJson.redacted)).not.toThrow();

    const multiLineCookies = 'Set-Cookie: sid=cookie_one; Path=/\nSet-Cookie: csrf=cookie_two; HttpOnly';
    const scrubbedMultiLine = redactSensitiveContent(multiLineCookies);
    expect(scrubbedMultiLine.redacted).not.toContain('cookie_one');
    expect(scrubbedMultiLine.redacted).not.toContain('cookie_two');
    expect(scrubbedMultiLine.totalCount).toBe(2);

    const mixedUrl = 'https://cb.test?token%3Dsecret_mixed_123&api_key%3Dkey_mixed_456&other=1';
    const scrubbedMixed = redactSensitiveContent(mixedUrl);
    expect(scrubbedMixed.redacted).not.toContain('secret_mixed_123');
    expect(scrubbedMixed.redacted).not.toContain('key_mixed_456');
    expect(scrubbedMixed.redacted).toContain('&other=1');
    expect(scrubbedMixed.totalCount).toBe(2);

    const boundaryKey = ['sk', 'secretBoundaryKey9876543210'].join('-');
    for (const padLen of [1490, 1493, 1496]) {
      const boundaryInput = `${'A'.repeat(padLen)}${boundaryKey} tail`;
      const boundaryRes = scrubAndTruncate(boundaryInput, 1500);
      expect(boundaryRes.redactedCount).toBe(1);
      expect(boundaryRes.text.length).toBeLessThanOrEqual(1500);
      expect(boundaryRes.text).not.toContain('sk-');
      expect(boundaryRes.text).not.toContain('secretBoundaryKey');
      expect(boundaryRes.text).not.toMatch(/<redacted[^>]*$/);
      expect(boundaryRes.text).not.toMatch(/<r(?:e(?:d(?:a(?:c(?:t(?:ed?)?)?)?)?)?)?\.\.\.$/);
    }

    // Benign lowercase kebab-case words remain untouched.
    const benign = redactSensitiveContent('task-runner ask-question disk-usage');
    expect(benign.totalCount).toBe(0);
    expect(benign.redacted).toBe('task-runner ask-question disk-usage');
  });

  it('parses JSONL traces and distills a compact <=1500-char before/after trace diff', () => {
    const fakeTraceJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'abc123456'].join('.');
    const jsonl = [
      JSON.stringify({
        traceId: 't-fail',
        endpoint: 'POST /oauth/callback',
        status: 500,
        ok: false,
        error: `Invalid redirect with Bearer ${fakeTraceJwt}`,
        durationMs: 42,
        spans: [
          { name: 'handleCallback', file: 'src/oauth.ts', caller: 'router', ok: false, error: 'redirect mismatch for user@example.com' },
        ],
      }),
      'not-valid-json',
      JSON.stringify({
        traceId: 't-pass',
        endpoint: 'POST /oauth/callback',
        status: 200,
        ok: true,
        durationMs: 18,
        spans: [
          { name: 'handleCallback', file: 'src/oauth.ts', caller: 'router', ok: true, output: { ok: true } },
          { name: 'validateRedirectUri', file: 'src/redirect.ts', ok: true },
        ],
      }),
    ].join('\n');

    const traces = parsePinpointTracesJsonl(jsonl);
    expect(traces).toHaveLength(2);

    const distilled = distillPinpointTraceDiff(traces[0], traces[1], {
      scenarioId: 'v3_02-mcphub-ssrf-redirect-oauth',
      filesChanged: ['src/oauth.ts', 'src/redirect.ts'],
    });

    expect(distilled.enabled).toBe(true);
    expect(distilled.beforeStatus).toBe('500');
    expect(distilled.afterStatus).toBe('200');
    expect(distilled.callPath).toEqual([
      'POST /oauth/callback',
      'router',
      'handleCallback',
      'validateRedirectUri',
    ]);
    expect(distilled.filesChanged).toEqual(['src/oauth.ts', 'src/redirect.ts']);
    expect(distilled.charCount).toBeLessThanOrEqual(1500);
    expect(distilled.redactedCount).toBeGreaterThanOrEqual(2);
    expect(distilled.text).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(distilled.text).not.toContain('user@example.com');
    expect(distilled.diffSummary).toContain('Added spans: validateRedirectUri');
    expect(distilled.diffSummary).toContain('42ms -> 18ms');
  });

  it('ranks gitDiff-matched spans + caller/callee above CancelledError outer wrapper and normalizes root prefixes', () => {
    const beforeTrace = {
      traceId: 't-v3-03-fail',
      entryPoint: 'Agent.invoke',
      status: 'fail',
      ok: false,
      error: 'CancelledError: outer timeout aborted run',
      spans: [
        { name: 'emitMetric', file: 'telemetry/emitter.ts', line: 5, ok: true },
        { name: '_throwIfCancelled', file: 'agent/agent.ts', line: 1058, caller: 'invoke', ok: false, error: 'CancelledError: Aborted' },
        { name: 'retryModel', file: 'retry/model-retry-strategy.ts', line: 45, caller: 'runTurn', callee: 'sleep', ok: true },
        { name: 'sleep', file: 'retry/model-retry-strategy.ts', line: 88, caller: 'retryModel', ok: true },
      ],
    };
    const afterTrace = {
      traceId: 't-v3-03-pass',
      entryPoint: 'Agent.invoke',
      status: 'pass',
      ok: true,
      spans: [
        { name: 'retryModel', file: 'retry/model-retry-strategy.ts', line: 45, caller: 'runTurn', callee: 'sleep', ok: true },
        { name: 'sleep', file: 'retry/model-retry-strategy.ts', line: 88, caller: 'retryModel', ok: true },
      ],
    };

    const distilled = distillPinpointTraceDiff(beforeTrace, afterTrace, {
      scenarioId: 'v4_04-strands-retry-agent',
      gitDiff: {
        filesChanged: ['src/retry/model-retry-strategy.ts'],
        changedSymbols: ['retryModel', 'sleep'],
        changedHunks: {
          'src/retry/model-retry-strategy.ts': [{ startLine: 40, endLine: 92 }],
        },
      },
    });

    expect(distilled.callPath).toContain('runTurn');
    expect(distilled.callPath).toContain('retryModel');
    expect(distilled.callPath).toContain('sleep');
    expect(distilled.callPath).not.toContain('_throwIfCancelled');
    expect(distilled.callPath).not.toContain('emitMetric');
    expect(distilled.callPath.indexOf('retryModel')).toBeLessThan(distilled.callPath.indexOf('sleep'));
    expect(distilled.diffSummary).toContain('retryModel [trace error:');
    expect(distilled.diffSummary).toContain('CancelledError');

    // Also verify packages/ prefix normalization for monorepo spans
    const monorepoDistilled = distillPinpointTraceDiff(
      {
        traceId: 't-mono-fail',
        ok: false,
        error: 'CancelledError',
        spans: [
          { name: 'dispatch', file: 'core/dispatch.ts', line: 10, ok: false, error: 'CancelledError' },
          { name: 'readCacheWithAuth', file: 'client/src/client/client.ts', line: 52, caller: 'request', ok: true },
        ],
      },
      {
        traceId: 't-mono-pass',
        ok: true,
        spans: [
          { name: 'readCacheWithAuth', file: 'client/src/client/client.ts', line: 52, caller: 'request', ok: true },
        ],
      },
      {
        gitDiff: {
          filesChanged: ['packages/client/src/client/client.ts'],
          changedHunks: {
            'packages/client/src/client/client.ts': [{ startLine: 48, endLine: 60 }],
          },
        },
      },
    );
    expect(monorepoDistilled.callPath).toContain('request');
    expect(monorepoDistilled.callPath).toContain('readCacheWithAuth');
    expect(monorepoDistilled.callPath).not.toContain('dispatch');
  });

  it('capTraceInspectionOutput scrubs 30KB output before slicing to <= 6000 chars and handles 5990..6000 boundaries', () => {
    expect(PINPOINT_TRACE_INSPECT_MAX_CHARS).toBe(6000);

    const inspectSecretPrefix = ['sk', 'test', 'inspect', 'secret', ''].join('-');
    const inspectTrailingTok = ['tok', 'inspect_trailing_9988'].join('_');
    const inspectTrailingWhsec = ['whsec', 'inspect_trailing_11223344'].join('_');
    const lines = [
      '1 POST /api/oauth/callback -> 500 (42 calls, 120ms)',
      ...Array.from(
        { length: 450 },
        (_, i) => `  #${i + 1} step_${i} Authorization: Bearer ${inspectSecretPrefix}${i}999 -> ok`,
      ),
      'threw: Error at callback (src/oauth.ts:88) for alice.ops@example.org',
      'slowest: fetchToken (src/oauth.ts:44) 98.4ms',
      `io: POST https://auth.example.test/token?token=${inspectTrailingTok} -> 401`,
      `trailing ${inspectTrailingWhsec}`,
    ];
    const raw30k = lines.join('\n');
    expect(raw30k.length).toBeGreaterThan(30_000);

    const capped = capTraceInspectionOutput(raw30k);
    expect(capped.truncated).toBe(true);
    expect(capped.text.length).toBeLessThanOrEqual(6000);
    expect(capped.redactedCount).toBeGreaterThanOrEqual(400);
    expect(capped.text).toContain('1 POST /api/oauth/callback');
    expect(capped.text).toContain('threw:');
    expect(capped.text).toContain('slowest:');
    expect(capped.text).toContain('io:');
    expect(capped.text).toContain('--under <n> or --fn <name>');
    expect(capped.text).not.toContain(inspectSecretPrefix);
    expect(capped.text).not.toContain('alice.ops@example.org');
    expect(capped.text).not.toContain(inspectTrailingTok);
    expect(capped.text).not.toContain(inspectTrailingWhsec);

    const boundary6kKey = ['sk', 'secretBoundary6000Key987654'].join('-');
    for (const padLen of [5988, 5992, 5996]) {
      const boundaryInput = `${'A'.repeat(padLen)}${boundary6kKey} tail`;
      const boundaryRes = capTraceInspectionOutput(boundaryInput, 6000);
      expect(boundaryRes.text.length).toBeLessThanOrEqual(6000);
      expect(boundaryRes.text).not.toContain('sk-');
      expect(boundaryRes.text).not.toContain('secretBoundary6000Key');
      expect(boundaryRes.text).not.toMatch(/<redacted[^>]*$/);
    }
  });

  it('scrubs multi-line pretty-printed JSON set-cookie arrays and never splits surrogate pairs at 1500/6000 boundaries', () => {
    const prettyCookieJson = JSON.stringify(
      {
        headers: {
          'set-cookie': [
            'sid=multiline_cookie_secret_1; HttpOnly',
            'csrf=multiline_cookie_secret_2; Path=/',
          ],
          'content-type': 'application/json',
        },
      },
      null,
      2,
    );
    const scrubbed = redactSensitiveContent(prettyCookieJson);
    expect(scrubbed.redacted).not.toContain('multiline_cookie_secret_1');
    expect(scrubbed.redacted).not.toContain('multiline_cookie_secret_2');
    expect(scrubbed.totalCount).toBe(2);
    expect(() => JSON.parse(scrubbed.redacted)).not.toThrow();

    const loneSurrogateRe = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    for (const limit of [1500, 6000]) {
      for (let delta = -4; delta <= 4; delta++) {
        const raw = `${'A'.repeat(Math.max(0, limit - 4 + delta))}🚀${'Z'.repeat(500)}`;
        const truncRes = scrubAndTruncate(raw, limit);
        expect(truncRes.text.length).toBeLessThanOrEqual(limit);
        expect(truncRes.text).not.toMatch(loneSurrogateRe);

        const hint = `\n...[truncated to <= ${limit} chars (~${Math.round(limit / 4)} tokens); narrow with --under <n> or --fn <name>]`;
        const inspectRaw = `${'B'.repeat(Math.max(0, limit - hint.length - 1 + delta))}🚀${'Z'.repeat(500)}`;
        const inspectRes = capTraceInspectionOutput(inspectRaw, limit);
        expect(inspectRes.text.length).toBeLessThanOrEqual(limit);
        expect(inspectRes.text).not.toMatch(loneSurrogateRe);
      }
    }
  });

  it('scrubs multi-line JSON set-cookie array items containing escaped quotes', () => {
    const nastyCookieJson = JSON.stringify(
      {
        headers: {
          'set-cookie': [
            'sid="escaped_cmem_1"; HttpOnly',
            'meta=val[with]brackets_cmem_2; Path=/',
            'csrf=cmem_3',
          ],
          'content-type': 'application/json',
        },
      },
      null,
      2,
    );
    const scrubbed = redactSensitiveContent(nastyCookieJson);
    expect(scrubbed.redacted).not.toContain('escaped_cmem_1');
    expect(scrubbed.redacted).not.toContain('val[with]brackets_cmem_2');
    expect(scrubbed.redacted).not.toContain('cmem_3');
    expect(() => JSON.parse(scrubbed.redacted)).not.toThrow();
  });
});
