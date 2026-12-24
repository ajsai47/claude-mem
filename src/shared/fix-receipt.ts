import { z } from 'zod';

export interface FixReceipt {
  id?: string;
  project?: string;
  scenarioId?: string;
  beforeStatus: string;
  afterStatus: string;
  callPath: string[];
  diffSummary: string;
  filesChanged: string[];
  redactedCount: number;
  createdAtEpoch?: number;
}

export const fixReceiptSchema = z.object({
  id: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  scenarioId: z.string().min(1).optional(),
  beforeStatus: z.string().trim().min(1),
  afterStatus: z.string().trim().min(1),
  callPath: z.array(z.string()),
  diffSummary: z.string(),
  filesChanged: z.array(z.string()),
  redactedCount: z.number().int().nonnegative(),
  createdAtEpoch: z.number().int().nonnegative().optional(),
});

export interface BuildFixReceiptInput {
  beforeStatus: string;
  afterStatus: string;
  callPath: readonly string[];
  diffSummary: string;
  filesChanged: readonly string[];
  redactedCount: number;
  id?: string;
  project?: string;
  scenarioId?: string;
  createdAtEpoch?: number;
}

export interface BuildFixReceiptMeta {
  id?: string;
  project?: string;
  scenarioId?: string;
  createdAtEpoch?: number;
}

function dedupeTrimmed(values: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function buildFixReceiptFromBridge(
  source: BuildFixReceiptInput,
  meta: BuildFixReceiptMeta = {},
): FixReceipt {
  const id = meta.id ?? source.id;
  const project = meta.project ?? source.project;
  const scenarioId = meta.scenarioId ?? source.scenarioId;
  const createdAtEpoch = meta.createdAtEpoch ?? source.createdAtEpoch;

  const candidate: FixReceipt = {
    ...(id ? { id } : {}),
    ...(project ? { project } : {}),
    ...(scenarioId ? { scenarioId } : {}),
    beforeStatus: source.beforeStatus.trim() || 'unknown',
    afterStatus: source.afterStatus.trim() || 'unknown',
    callPath: dedupeTrimmed(source.callPath),
    diffSummary: source.diffSummary.trim(),
    filesChanged: dedupeTrimmed(source.filesChanged),
    redactedCount: Math.max(0, Math.trunc(source.redactedCount)),
    ...(createdAtEpoch !== undefined ? { createdAtEpoch: Math.trunc(createdAtEpoch) } : {}),
  };

  return fixReceiptSchema.parse(candidate);
}
