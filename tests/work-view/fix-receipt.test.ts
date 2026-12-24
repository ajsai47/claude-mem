import { describe, expect, it } from 'bun:test';
import { distillPinpointTraceDiff } from '../../src/services/integrations/pinpoint-bridge.js';
import { buildFixReceiptFromBridge, fixReceiptSchema, type FixReceipt } from '../../src/shared/fix-receipt.js';
import type { WorkViewSnapshot } from '../../src/ui/my-work/src/live/work-view-api-types.js';

describe('Work View FixReceipt schema & bridge builder', () => {
  it('validates FixReceipt payloads and rejects invalid counts or missing statuses', () => {
    const valid: FixReceipt = {
      id: 'rcpt-1',
      project: 'mcphub',
      scenarioId: 'v3_02-mcphub-ssrf-redirect-oauth',
      beforeStatus: 'fail',
      afterStatus: 'pass',
      callPath: ['POST /oauth', 'validateRedirectUri'],
      diffSummary: 'Status: fail -> pass',
      filesChanged: ['src/utils/ssrf.ts'],
      redactedCount: 2,
      createdAtEpoch: 1_798_044_000_000,
    };

    expect(fixReceiptSchema.parse(valid)).toEqual(valid);
    expect(() => fixReceiptSchema.parse({ ...valid, redactedCount: -1 })).toThrow();
    expect(() => fixReceiptSchema.parse({ ...valid, beforeStatus: '' })).toThrow();
    expect(() => fixReceiptSchema.parse({ ...valid, beforeStatus: '   ' })).toThrow();
    expect(() => fixReceiptSchema.parse({ ...valid, afterStatus: '' })).toThrow();
    expect(() => fixReceiptSchema.parse({ ...valid, afterStatus: '\t\n ' })).toThrow();
  });

  it('builds a scrubbed, schema-valid FixReceipt directly from distilled Pinpoint bridge output', () => {
    const fakeWebhookSecret = ['whsec', 'secretvalue123456'].join('_');
    const distilled = distillPinpointTraceDiff(
      {
        endpoint: 'POST /webhook',
        status: 500,
        ok: false,
        error: `Failed with X-Webhook-Secret: ${fakeWebhookSecret}`,
        spans: [{ name: 'verifyWebhook', file: 'src/webhook.ts', ok: false }],
      },
      {
        endpoint: 'POST /webhook',
        status: 200,
        ok: true,
        spans: [
          { name: 'verifyWebhook', file: 'src/webhook.ts', ok: true },
          { name: 'dispatchEvent', file: 'src/dispatch.ts', ok: true },
        ],
      },
      { filesChanged: ['src/webhook.ts', 'src/dispatch.ts', 'src/webhook.ts'] },
    );

    const receipt = buildFixReceiptFromBridge(distilled, {
      id: 'rcpt-bridge-1',
      project: 'claude-mem',
      scenarioId: 'webhook-fix',
      createdAtEpoch: 1_798_044_500_000,
    });

    expect(receipt.id).toBe('rcpt-bridge-1');
    expect(receipt.project).toBe('claude-mem');
    expect(receipt.scenarioId).toBe('webhook-fix');
    expect(receipt.beforeStatus).toBe('500');
    expect(receipt.afterStatus).toBe('200');
    expect(receipt.callPath).toEqual(['POST /webhook', 'verifyWebhook', 'dispatchEvent']);
    expect(receipt.filesChanged).toEqual(['src/webhook.ts', 'src/dispatch.ts']);
    expect(receipt.redactedCount).toBeGreaterThanOrEqual(1);
    expect(receipt.diffSummary).not.toContain(fakeWebhookSecret);

    const snapshot: Pick<WorkViewSnapshot, 'version' | 'fixReceipts'> = {
      version: 1,
      fixReceipts: [receipt],
    };
    expect(snapshot.fixReceipts).toHaveLength(1);
  });
});
