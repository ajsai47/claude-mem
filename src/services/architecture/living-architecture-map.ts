import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { isAbsolute, relative, resolve, sep } from 'path';
import { redactSensitiveContent } from '../integrations/pinpoint-bridge.js';

export interface RuntimeCallEdge {
  from: string;
  to: string;
  file?: string;
  line?: number;
  count?: number;
}

export interface RuntimeCallPathInput {
  project: string;
  entryPoint: string;
  endpoint?: string;
  hops: string[];
  edges?: RuntimeCallEdge[];
  files?: string[];
  invariant?: string;
  updatedAt?: string;
}

export interface ArchitectureEntryMap {
  key: string;
  project: string;
  entryPoint: string;
  endpoint?: string;
  hops: string[];
  edges: RuntimeCallEdge[];
  files: string[];
  observationCount: number;
  lastSeenAt: string;
}

export interface LivingArchitectureMap {
  version: 1;
  project: string;
  entries: ArchitectureEntryMap[];
  sourceHashes: Record<string, string>;
  verifiedInvariants?: string[];
  commitSha?: string;
  generatedAt: string;
}

export type MapStalenessReason =
  | 'fresh'
  | 'source_hash_changed'
  | 'source_file_missing'
  | 'commit_sha_changed'
  | 'both_changed';

export interface MapStalenessResult {
  stale: boolean;
  reason: MapStalenessReason;
  changedFiles: string[];
  missingFiles: string[];
  expectedCommitSha?: string;
  currentCommitSha?: string;
}

export interface MergeArchitectureMapOptions {
  repoDir?: string;
  existingMap?: LivingArchitectureMap;
  commitSha?: string;
  invariants?: string[];
  now?: () => string;
}

function normalizePosixPath(filePath: string, repoDir?: string): string {
  let target = filePath.trim();
  if (repoDir && isAbsolute(target)) {
    target = relative(resolve(repoDir), resolve(target));
  }
  return target.split(sep).join('/').replace(/^\.\//, '');
}

function entryKey(project: string, entryPoint: string, endpoint?: string): string {
  const target = (endpoint?.trim() || entryPoint.trim()).toLowerCase();
  return `${project.trim().toLowerCase()}::${target}`;
}

function appendUniqueStrings(target: string[], additions: Iterable<string>): void {
  const seen = new Set(target);
  for (const item of additions) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    target.push(trimmed);
  }
}

function mergeEdges(existing: RuntimeCallEdge[], incoming: RuntimeCallEdge[], repoDir?: string): RuntimeCallEdge[] {
  const byKey = new Map<string, RuntimeCallEdge>();
  for (const edge of [...existing, ...incoming]) {
    const from = edge.from.trim();
    const to = edge.to.trim();
    if (!from || !to) continue;
    const key = `${from}->${to}`;
    const normalizedFile = edge.file ? normalizePosixPath(edge.file, repoDir) : undefined;
    const count = edge.count && edge.count > 0 ? edge.count : 1;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, {
        from,
        to,
        ...(normalizedFile ? { file: normalizedFile } : {}),
        ...(edge.line !== undefined ? { line: edge.line } : {}),
        count,
      });
    } else {
      prev.count = (prev.count ?? 1) + count;
      if (!prev.file && normalizedFile) prev.file = normalizedFile;
      if (prev.line === undefined && edge.line !== undefined) prev.line = edge.line;
    }
  }
  return [...byKey.values()];
}

export function computeFileSha256(filePath: string): string {
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

export function collectSourceHashes(repoDir: string, files: Iterable<string>): Record<string, string> {
  const root = resolve(repoDir);
  const normalizedFiles = [...new Set([...files].map(f => normalizePosixPath(f, root)).filter(Boolean))].sort();
  const hashes: Record<string, string> = {};
  for (const relPath of normalizedFiles) {
    if (relPath.startsWith('..')) continue;
    const fullPath = resolve(root, relPath);
    if (!existsSync(fullPath)) continue;
    try {
      hashes[relPath] = computeFileSha256(fullPath);
    } catch {
      // Unreadable entry (e.g. directory); omit from sourceHashes
    }
  }
  return hashes;
}

export function readGitHeadSha(repoDir: string): string | undefined {
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoDir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return /^[0-9a-f]{7,64}$/i.test(out) ? out : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Merges distilled runtime call paths per `(project, endpoint/entry)` into a
 * compact, deduplicated architecture map tagged with SHA-256 `sourceHashes`
 * and `commitSha`.
 */
export function mergeRuntimeCallPaths(
  project: string,
  paths: RuntimeCallPathInput[],
  options: MergeArchitectureMapOptions = {},
): LivingArchitectureMap {
  const nowIso = (options.now ?? (() => new Date().toISOString()))();
  const entriesByKey = new Map<string, ArchitectureEntryMap>();

  if (options.existingMap) {
    for (const existing of options.existingMap.entries) {
      entriesByKey.set(existing.key, {
        ...existing,
        hops: [...existing.hops],
        edges: existing.edges.map(e => ({ ...e })),
        files: [...existing.files],
      });
    }
  }

  for (const input of paths) {
    const effectiveProject = input.project.trim() || project;
    const entryPoint = input.entryPoint.trim();
    const endpoint = input.endpoint?.trim() || undefined;
    if (!entryPoint && !endpoint) continue;

    const key = entryKey(effectiveProject, entryPoint || endpoint!, endpoint);
    const derivedFiles = [
      ...(input.files ?? []),
      ...(input.edges ?? []).map(e => e.file).filter((f): f is string => Boolean(f)),
    ].map(f => normalizePosixPath(f, options.repoDir));

    const existing = entriesByKey.get(key);
    if (!existing) {
      const hops: string[] = [];
      appendUniqueStrings(hops, input.hops);
      const files: string[] = [];
      appendUniqueStrings(files, derivedFiles);
      entriesByKey.set(key, {
        key,
        project: effectiveProject,
        entryPoint: entryPoint || endpoint!,
        ...(endpoint ? { endpoint } : {}),
        hops,
        edges: mergeEdges([], input.edges ?? [], options.repoDir),
        files,
        observationCount: 1,
        lastSeenAt: input.updatedAt ?? nowIso,
      });
    } else {
      appendUniqueStrings(existing.hops, input.hops);
      existing.edges = mergeEdges(existing.edges, input.edges ?? [], options.repoDir);
      appendUniqueStrings(existing.files, derivedFiles);
      existing.observationCount += 1;
      existing.lastSeenAt = input.updatedAt ?? nowIso;
    }
  }

  const entries = [...entriesByKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  const allFiles = new Set<string>();
  if (options.existingMap) {
    for (const f of Object.keys(options.existingMap.sourceHashes)) allFiles.add(f);
  }
  for (const entry of entries) {
    for (const f of entry.files) allFiles.add(f);
  }

  const sourceHashes = options.repoDir
    ? collectSourceHashes(options.repoDir, allFiles)
    : { ...(options.existingMap?.sourceHashes ?? {}) };

  const commitSha = options.commitSha
    ?? (options.repoDir ? readGitHeadSha(options.repoDir) : undefined)
    ?? options.existingMap?.commitSha;

  const mergedInvariants: string[] = [];
  appendUniqueStrings(mergedInvariants, options.existingMap?.verifiedInvariants ?? []);
  for (const input of paths) {
    if (input.invariant) appendUniqueStrings(mergedInvariants, [input.invariant]);
  }
  if (options.invariants) {
    appendUniqueStrings(mergedInvariants, options.invariants);
  }
  const verifiedInvariants = mergedInvariants.slice(-8);

  return {
    version: 1,
    project,
    entries,
    sourceHashes,
    ...(verifiedInvariants.length > 0 ? { verifiedInvariants } : {}),
    ...(commitSha ? { commitSha } : {}),
    generatedAt: nowIso,
  };
}

/**
 * Recomputes SHA-256 hashes for tracked source files and current git HEAD
 * commit SHA to detect whether a living architecture map is stale.
 */
export function detectMapStaleness(
  map: LivingArchitectureMap,
  repoDir: string,
): MapStalenessResult {
  const root = resolve(repoDir);
  const changedFiles: string[] = [];
  const missingFiles: string[] = [];

  for (const [relPath, expectedHash] of Object.entries(map.sourceHashes)) {
    const fullPath = resolve(root, relPath);
    if (!existsSync(fullPath)) {
      changedFiles.push(relPath);
      missingFiles.push(relPath);
      continue;
    }
    try {
      const currentHash = computeFileSha256(fullPath);
      if (currentHash !== expectedHash) {
        changedFiles.push(relPath);
      }
    } catch {
      changedFiles.push(relPath);
    }
  }

  const currentCommitSha = readGitHeadSha(root);
  const commitChanged = Boolean(
    map.commitSha && currentCommitSha && map.commitSha !== currentCommitSha,
  );
  const hashMismatchCount = changedFiles.length - missingFiles.length;
  const filesChanged = changedFiles.length > 0;

  let reason: MapStalenessReason = 'fresh';
  if (filesChanged && commitChanged) {
    reason = 'both_changed';
  } else if (commitChanged) {
    reason = 'commit_sha_changed';
  } else if (missingFiles.length > 0 && hashMismatchCount === 0) {
    reason = 'source_file_missing';
  } else if (filesChanged) {
    reason = 'source_hash_changed';
  }

  return {
    stale: filesChanged || commitChanged,
    reason,
    changedFiles: changedFiles.sort(),
    missingFiles: missingFiles.sort(),
    ...(map.commitSha ? { expectedCommitSha: map.commitSha } : {}),
    ...(currentCommitSha ? { currentCommitSha } : {}),
  };
}

function scrubText(value: string): string {
  return redactSensitiveContent(value).redacted;
}

function safeTruncateMarkdown(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  let cut = text.slice(0, maxChars - 3);
  const lastLt = cut.lastIndexOf('<');
  if (lastLt !== -1 && cut.indexOf('>', lastLt) === -1) {
    const tail = cut.slice(lastLt);
    if ('<redacted '.startsWith(tail) || tail.startsWith('<redacted')) {
      cut = cut.slice(0, lastLt);
    }
  }
  const lastCode = cut.length > 0 ? cut.charCodeAt(cut.length - 1) : 0;
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}...`;
}

export function formatLivingArchitectureMapMarkdown(
  map: LivingArchitectureMap,
  maxChars: number = 3200,
  staleness?: MapStalenessResult,
): string {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : 3200;

  const safeProject = scrubText(map.project);
  const safeCommit = map.commitSha ? scrubText(map.commitSha.slice(0, 12)) : undefined;

  const headerLines: string[] = [
    `# Living Architecture Map: ${safeProject}`,
    ...(safeCommit ? [`- commit: \`${safeCommit}\``] : []),
    `- entries: ${map.entries.length}, tracked files: ${Object.keys(map.sourceHashes).length}`,
  ];

  if (staleness?.stale) {
    const changedAll = [...new Set([...staleness.changedFiles, ...staleness.missingFiles])]
      .map(f => scrubText(f))
      .slice(0, 6);
    const changedPart = changedAll.length > 0 ? `; changed: ${changedAll.join(', ')}` : '';
    headerLines.push(`> [STALE: ${staleness.reason}${changedPart}]`);
  }

  const scrubbedInvariants = (map.verifiedInvariants ?? [])
    .map(inv => scrubText(inv).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (scrubbedInvariants.length > 0) {
    headerLines.push('', '## Verified Invariants');
    for (const inv of scrubbedInvariants) {
      headerLines.push(`- ${inv}`);
    }
  }

  const renderedEntries = map.entries.map((entry, idx) => {
    const safeEndpoint = entry.endpoint ? scrubText(entry.endpoint) : undefined;
    const safeEntry = scrubText(entry.entryPoint);
    const label = safeEndpoint ? `${safeEndpoint} (${safeEntry})` : safeEntry;
    const entryLines: string[] = [`\n## ${label} [seen x${entry.observationCount}]`];
    if (entry.hops.length > 0) {
      entryLines.push(`- path: ${entry.hops.map(h => scrubText(h)).join(' -> ')}`);
    }
    if (entry.edges.length > 0) {
      const edgeText = entry.edges
        .map(e => `${scrubText(e.from)}->${scrubText(e.to)}${e.count && e.count > 1 ? `(x${e.count})` : ''}`)
        .join(', ');
      entryLines.push(`- edges: ${edgeText}`);
    }
    if (entry.files.length > 0) {
      entryLines.push(`- files: ${entry.files.map(f => scrubText(f)).join(', ')}`);
    }
    return {
      idx,
      observationCount: entry.observationCount,
      lastSeenAt: entry.lastSeenAt,
      block: entryLines.join('\n'),
    };
  });

  const assemble = (keptIndices: Set<number>): string => {
    const blocks = renderedEntries
      .filter(e => keptIndices.has(e.idx))
      .map(e => e.block);
    const omittedCount = renderedEntries.length - blocks.length;
    const parts = [...headerLines, ...blocks];
    if (omittedCount > 0) {
      parts.push(`\n- (${omittedCount} older/low-frequency map entries omitted to fit budget)`);
    }
    return parts.join('\n');
  };

  const kept = new Set(renderedEntries.map(e => e.idx));
  let output = assemble(kept);

  if (output.length > limit && renderedEntries.length > 0) {
    // Prune lowest-frequency / oldest entries first so Verified Invariants and [STALE: ...] remain intact
    const pruneOrder = [...renderedEntries].sort((a, b) => {
      if (a.observationCount !== b.observationCount) {
        return a.observationCount - b.observationCount;
      }
      const timeCmp = a.lastSeenAt.localeCompare(b.lastSeenAt);
      if (timeCmp !== 0) return timeCmp;
      return a.idx - b.idx;
    });
    for (const candidate of pruneOrder) {
      if (output.length <= limit) break;
      kept.delete(candidate.idx);
      output = assemble(kept);
    }
  }

  return output.length <= limit ? output : safeTruncateMarkdown(output, limit);
}

export function formatLivingArchitectureMapJson(map: LivingArchitectureMap): string {
  return JSON.stringify(map, null, 2);
}
