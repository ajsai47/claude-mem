import type { DatabaseManager } from '../worker/DatabaseManager.js';
import { logger } from '../../utils/logger.js';
import { logChromaWriteFailure } from '../worker/search/errors.js';
import { notifyGrokBotIndex } from '../integrations/GrokBotIndexWriter.js';
import { notifyNotion } from '../integrations/NotionExporter.js';
import { DEFAULT_PLATFORM_SOURCE, normalizePlatformSource } from '../../shared/platform-source.js';
import { retainTextHeadTail } from '../../shared/text-truncation.js';
import { LOOKUP_ONLY_ALTERNATIVE_FINGERPRINT_KEY } from '../../shared/memory-save-replay.js';
import { emitContextInvalidation } from '../../shared/context-invalidation.js';
import { redactSensitiveContent } from '../integrations/pinpoint-bridge.js';
import {
  mergeRuntimeCallPaths,
  type RuntimeCallEdge,
  type RuntimeCallPathInput,
} from '../architecture/living-architecture-map.js';

export interface SaveMemoryInput {
  text: string;
  title?: string;
  project?: string;
  metadata?: Record<string, unknown>;
  cwd?: string;
}

/** Shared by explicit MCP notes and the opt-in file bridge; no LLM call. */
export function saveMemory(dbManager: DatabaseManager, defaultProject: string, input: SaveMemoryInput) {
  const persist = () => persistMemory(dbManager, defaultProject, input);
  // Take the write lock BEFORE the replay lookup, including across processes.
  const result = typeof input.metadata?.sourceFingerprint === 'string'
    ? dbManager.getConnection().transaction(persist).immediate()
    : persist();
  if (!result.duplicate) {
    emitContextInvalidation({ projects: [result.project] }, 'saveMemory', 'removal');
  }
  return result;
}

function persistMemory(dbManager: DatabaseManager, defaultProject: string, input: SaveMemoryInput) {
  const text = input.text.trim();
  if (!text) throw new Error('Memory text must not be empty');
  const { title, metadata } = input;
  const metadataProject = typeof metadata?.project === 'string' && metadata.project.trim() ? metadata.project : '';
  const project = (input.project?.trim() ? input.project : '') || metadataProject || defaultProject;
  const platformSource = typeof metadata?.platformSource === 'string' ? metadata.platformSource : undefined;
  const sourceFingerprint = typeof metadata?.sourceFingerprint === 'string' ? metadata.sourceFingerprint : undefined;
  if (sourceFingerprint) {
    // Exact replay dedupe includes the project and source. It survives process crashes
    // between committing a note and saving the watcher's local checkpoint.
    const replayLookup = dbManager.getConnection().query(`SELECT o.id, o.title FROM observations o
      LEFT JOIN sdk_sessions s ON s.memory_session_id = o.memory_session_id
      WHERE o.project = ? AND COALESCE(NULLIF(s.platform_source, ''), '${DEFAULT_PLATFORM_SOURCE}') = ?
        AND CASE WHEN json_valid(o.metadata) THEN json_extract(o.metadata, '$.sourceFingerprint') END = ?
      ORDER BY o.id DESC LIMIT 1`);
    const platform = normalizePlatformSource(platformSource);
    // A client whose fingerprint for a source record changed between versions also names
    // the one an earlier version saved (src/shared/memory-save-replay.ts), so a record that
    // version saved is not saved again. Same query, so the same project and platform scoping.
    const alternativeValue = metadata?.[LOOKUP_ONLY_ALTERNATIVE_FINGERPRINT_KEY];
    const alternative = typeof alternativeValue === 'string' ? alternativeValue : undefined;
    const existing = (replayLookup.get(project, platform, sourceFingerprint)
      ?? (alternative ? replayLookup.get(project, platform, alternative) : null)) as { id: number; title: string } | null;
    if (existing) return { success: true, id: existing.id, title: existing.title, project, duplicate: true, message: `Memory already saved as observation #${existing.id}` };
  }
  // The alternative fingerprint is for the lookup above only; it is not saved with the note.
  const storedMetadata = metadata && Object.hasOwn(metadata, LOOKUP_ONLY_ALTERNATIVE_FINGERPRINT_KEY)
    ? Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== LOOKUP_ONLY_ALTERNATIVE_FINGERPRINT_KEY))
    : metadata;
  const store = dbManager.getSessionStore();
  const sessionId = store.getOrCreateManualSession(project, platformSource);
  const observation = {
    type: 'discovery', title: title?.trim() || retainTextHeadTail(text, 60, 0).head.trim() + (text.length > 60 ? '...' : ''),
    subtitle: 'Manual memory', facts: [] as string[], narrative: text, concepts: [] as string[],
    files_read: [] as string[], files_modified: [] as string[], metadata: storedMetadata ? JSON.stringify(storedMetadata) : null,
  };
  // A person can reuse a note title while changing its facts. Keep exact
  // content replay detection, but never discard an explicit save by title.
  const result = store.storeObservation(sessionId, project, observation, 0, 0, undefined, undefined, { skipTitleDedup: true });
  logger.info('HTTP', 'Manual observation saved', { id: result.id, project, title: observation.title });
  dbManager.getCloudSync()?.notify();
  notifyGrokBotIndex();
  // A merged row keeps its original text and vector; never index the proposed
  // replacement content under the existing id.
  if (!result.mergedIntoExisting) dbManager.getChromaSync()?.syncObservation(result.id, sessionId, project, observation, 0, result.createdAtEpoch, platformSource).catch(error => {
      logChromaWriteFailure('CHROMA', 'Manual memory sync failed', { id: result.id }, error);
    });
  if (!result.mergedIntoExisting) notifyNotion({ observations: [observation], observationIds: [result.id], project, memorySessionId: sessionId, createdAtEpoch: result.createdAtEpoch });
  maybeUpdateLivingArchitectureMap(store, project, input);
  return { success: true, id: result.id, title: observation.title, project,
    message: result.mergedIntoExisting ? `Memory matches existing observation #${result.id} (counted as a repeat)` : `Memory saved as observation #${result.id}` };
}

function scrubString(value: unknown): string {
  if (typeof value !== 'string') return '';
  return redactSensitiveContent(value).redacted.trim();
}

function scrubStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map(item => redactSensitiveContent(item).redacted.trim())
    .filter(Boolean);
}

function maybeUpdateLivingArchitectureMap(
  store: ReturnType<DatabaseManager['getSessionStore']>,
  project: string,
  input: SaveMemoryInput,
): void {
  const metadata = input.metadata;
  if (!metadata || metadata.source !== 'pinpoint-bridge') return;

  const bridgePayload = (
    metadata.pinpointBridge &&
    typeof metadata.pinpointBridge === 'object' &&
    !Array.isArray(metadata.pinpointBridge)
  )
    ? metadata.pinpointBridge as Record<string, unknown>
    : metadata;

  const verifiedFlag = bridgePayload.verified !== undefined ? bridgePayload.verified : metadata.verified;
  if (verifiedFlag === false) return;

  if (
    typeof store.getLivingArchitectureMap !== 'function' ||
    typeof store.upsertLivingArchitectureMap !== 'function'
  ) {
    return;
  }

  const hops = scrubStringArray(bridgePayload.callPath ?? bridgePayload.hops);
  const files = scrubStringArray(bridgePayload.filesChanged ?? bridgePayload.files);
  const endpoint = scrubString(bridgePayload.endpoint) || undefined;
  const entryPoint =
    scrubString(bridgePayload.entryPoint) ||
    hops[0] ||
    endpoint ||
    scrubString(bridgePayload.scenarioId) ||
    scrubString(input.title);
  if (!entryPoint && !endpoint) return;

  const rawEdges = Array.isArray(bridgePayload.edges) ? bridgePayload.edges : [];
  const edges: RuntimeCallEdge[] = [];
  for (const rawEdge of rawEdges) {
    if (!rawEdge || typeof rawEdge !== 'object' || Array.isArray(rawEdge)) continue;
    const edgeObj = rawEdge as Record<string, unknown>;
    const from = scrubString(edgeObj.from);
    const to = scrubString(edgeObj.to);
    if (!from || !to) continue;
    const file = scrubString(edgeObj.file) || undefined;
    const line = typeof edgeObj.line === 'number' && Number.isFinite(edgeObj.line)
      ? Math.trunc(edgeObj.line)
      : undefined;
    const count = typeof edgeObj.count === 'number' && edgeObj.count > 0
      ? Math.trunc(edgeObj.count)
      : undefined;
    edges.push({
      from,
      to,
      ...(file ? { file } : {}),
      ...(line !== undefined ? { line } : {}),
      ...(count !== undefined ? { count } : {}),
    });
  }

  const invariant = scrubString(bridgePayload.invariant) || undefined;
  const commitSha = scrubString(bridgePayload.commitSha) || undefined;
  const repoDir = input.cwd?.trim() ? input.cwd.trim() : undefined;

  const existing = store.getLivingArchitectureMap(project);
  const effectiveRepoDir = repoDir ?? existing?.repoDir;
  const pathInput: RuntimeCallPathInput = {
    project,
    entryPoint: entryPoint || endpoint!,
    ...(endpoint ? { endpoint } : {}),
    hops,
    ...(edges.length > 0 ? { edges } : {}),
    ...(files.length > 0 ? { files } : {}),
    ...(invariant ? { invariant } : {}),
  };

  const updatedMap = mergeRuntimeCallPaths(project, [pathInput], {
    repoDir: effectiveRepoDir,
    existingMap: existing?.map,
    ...(commitSha ? { commitSha } : {}),
  });

  store.upsertLivingArchitectureMap(project, updatedMap, effectiveRepoDir);
}
