import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FixReceipt, WorkViewSnapshot } from './work-view-api-types.ts'

test('WorkViewSnapshot accepts optional fixReceipts and preserves backward compatibility when omitted', () => {
  const receipt: FixReceipt = {
    id: 'fix-1',
    project: 'mcphub',
    scenarioId: 'v3_02-mcphub-ssrf-redirect-oauth',
    beforeStatus: '500',
    afterStatus: '200',
    callPath: ['POST /oauth/callback', 'validateRedirectUri'],
    diffSummary: 'Status: 500 -> 200 | Added spans: validateRedirectUri',
    filesChanged: ['src/utils/ssrf.ts'],
    redactedCount: 1,
    createdAtEpoch: 1_798_044_000_000,
  }

  const withReceipts: Pick<WorkViewSnapshot, 'version' | 'generatedAt' | 'revision' | 'fixReceipts'> = {
    version: 1,
    generatedAt: '2026-12-23T00:00:00Z',
    revision: 'rev-1',
    fixReceipts: [receipt],
  }

  const withoutReceipts: Pick<WorkViewSnapshot, 'version' | 'generatedAt' | 'revision' | 'fixReceipts'> = {
    version: 1,
    generatedAt: '2026-12-23T00:00:00Z',
    revision: 'rev-0',
  }

  assert.equal(withReceipts.fixReceipts?.length, 1)
  assert.equal(withReceipts.fixReceipts?.[0]?.beforeStatus, '500')
  assert.equal(withReceipts.fixReceipts?.[0]?.afterStatus, '200')
  assert.equal(withReceipts.fixReceipts?.[0]?.redactedCount, 1)
  assert.equal(withoutReceipts.fixReceipts, undefined)
})
