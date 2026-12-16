#!/usr/bin/env bun
/**
 * Splits the root bun suite (everything `bun test tests` finds) into two lanes:
 *
 *   fast         unit tests: the default `npm test`, run on every save
 *   integration  real Chrome, tree-sitter grammar builds, end-to-end installs
 *                and other files that need real wall-clock time
 *
 * Usage: bun scripts/test-lanes.ts <fast|integration|all|check> [bun test args]
 *
 * `all` runs both lanes (each in its own `bun test` process, as CI does).
 * `check` proves the lanes are disjoint and together cover every test file.
 */
import { Glob } from 'bun';

const INTEGRATION_PATH_PATTERNS: RegExp[] = [
  /\.browser\.test\.ts$/,
  /^tests\/integration\//,
  /^tests\/services\/smart-file-read\//,
];

// Unit-test locations that build or run external tools, or wait on real timers.
const INTEGRATION_TIMER_HEAVY_FILES = new Set<string>([
  'tests/infrastructure/context-reader-packaging.test.ts',
  'tests/infrastructure/plugin-distribution.test.ts',
  'tests/launcher/claude-mem-launcher.test.ts',
  'tests/launcher/dependency-recovery.test.ts',
  'tests/launcher/install-launcher.test.ts',
  'tests/npx-cli/browser-setup-install.test.ts',
  'tests/services/auto-update/auto-update-installer-npx.test.ts',
  'tests/services/vector/local-embedder-encode.test.ts',
  'tests/work-view/skill-scripts-python.test.ts',
]);

// The same names `bun test` treats as test files.
const BUN_TEST_FILE_NAME = /\.test|_test_|\.spec|_spec_/;
const BUN_TEST_FILE_EXTENSION = /\.(c|m)?[jt]sx?$/;

function listAllTestFiles(): string[] {
  const files: string[] = [];
  for (const root of ['tests', 'src/ui/my-work/src/live', 'src/ui/my-work/src/setup', 'src/ui/my-work/src/store']) {
  for (const scannedPath of new Glob(`${root}/**/*`).scanSync({ onlyFiles: true })) {
    // On Windows the scan yields `tests\integration\…`. The lane patterns,
    // the node_modules check and the file name below all split on `/`.
    const path = scannedPath.replaceAll('\\', '/');
    if (path.includes('/node_modules/')) continue;
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (BUN_TEST_FILE_NAME.test(name) && BUN_TEST_FILE_EXTENSION.test(name)) files.push(path);
  }
  }
  return files.sort();
}

function isIntegrationFile(path: string): boolean {
  return INTEGRATION_TIMER_HEAVY_FILES.has(path) || INTEGRATION_PATH_PATTERNS.some(pattern => pattern.test(path));
}

export function filesForLane(lane: 'fast' | 'integration'): string[] {
  return listAllTestFiles().filter(path => isIntegrationFile(path) === (lane === 'integration'));
}

export interface ShardSpec {
  index: number;
  total: number;
}

/**
 * Parses an optional `--shard=<index>/<total>` flag (1-based) and returns the
 * remaining arguments to forward to `bun test`.
 */
export function extractShardArg(args: string[]): { shard: ShardSpec | null; rest: string[] } {
  let shard: ShardSpec | null = null;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    let rawValue: string | null = null;
    if (arg === '--shard') {
      rawValue = args[++i] ?? '';
    } else if (arg.startsWith('--shard=')) {
      rawValue = arg.slice('--shard='.length);
    }
    if (rawValue !== null) {
      if (shard !== null) throw new Error('[test-lanes] duplicate --shard argument');
      const match = /^(\d+)\/(\d+)$/.exec(rawValue);
      if (!match) throw new Error(`[test-lanes] invalid --shard value "${rawValue}" (expected <index>/<total>)`);
      const index = Number.parseInt(match[1], 10);
      const total = Number.parseInt(match[2], 10);
      if (total < 1 || index < 1 || index > total) {
        throw new Error(`[test-lanes] invalid --shard range "${rawValue}" (expected 1 <= index <= total)`);
      }
      shard = { index, total };
    } else {
      rest.push(arg);
    }
  }
  return { shard, rest };
}

/**
 * Deterministically partitions sorted test files across `total` shards using
 * contiguous slicing so each shard preserves the exact unsharded file order
 * and the union across shards 1..total equals `files` with zero overlap and
 * zero dropped files.
 */
export function selectShardFiles(files: string[], shard: ShardSpec): string[] {
  if (shard.total < 1 || shard.index < 1 || shard.index > shard.total) {
    throw new Error(`[test-lanes] invalid shard ${shard.index}/${shard.total}`);
  }
  const start = Math.floor(((shard.index - 1) * files.length) / shard.total);
  const end = Math.floor((shard.index * files.length) / shard.total);
  return files.slice(start, end);
}

/**
 * Deterministic runtime weight estimate for integration-lane files so slow
 * Playwright `.browser.test.ts` and deep-search E2E suites are balanced evenly
 * across shards instead of clustering in the last alphabetical shard.
 */
export function estimateIntegrationFileWeight(file: string): number {
  if (file.endsWith('.browser.test.ts')) {
    if (file.includes('setup-flow')) return 115;
    if (file.includes('focus-area-page')) return 72;
    if (
      file.includes('feed-scroll-commands') ||
      file.includes('rules-areas-past') ||
      file.includes('request-page') ||
      file.includes('board-views')
    ) {
      return 38;
    }
    return 18;
  }
  if (file.includes('deep-search-') || file.includes('large-query-batch')) return 27;
  return 1.5;
}

/**
 * Longest-Processing-Time (LPT) deterministic shard packer for the integration
 * lane. Assigns heaviest files first to the lightest shard, then restores the
 * original alphabetical order inside each shard. Union across 1..total equals
 * `files` with zero overlap and zero dropped files.
 */
export function selectBalancedShardFiles(files: string[], shard: ShardSpec): string[] {
  if (shard.total < 1 || shard.index < 1 || shard.index > shard.total) {
    throw new Error(`[test-lanes] invalid shard ${shard.index}/${shard.total}`);
  }
  const buckets: string[][] = Array.from({ length: shard.total }, () => []);
  const loads = new Array<number>(shard.total).fill(0);
  const ranked = [...files].sort((a, b) => {
    const diff = estimateIntegrationFileWeight(b) - estimateIntegrationFileWeight(a);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
  for (const file of ranked) {
    let best = 0;
    for (let i = 1; i < shard.total; i++) {
      if (loads[i] < loads[best]) best = i;
    }
    buckets[best].push(file);
    loads[best] += estimateIntegrationFileWeight(file);
  }
  return buckets[shard.index - 1].sort();
}

/** Proves that sharding `files` across `total` shards is disjoint and complete. */
export function verifyShardParity(
  files: string[],
  total: number,
  selector: (files: string[], shard: ShardSpec) => string[] = selectShardFiles,
): { ok: boolean; sizes: number[]; missing: number; duplicates: number } {
  const seen = new Set<string>();
  let duplicates = 0;
  const sizes: number[] = [];
  for (let index = 1; index <= total; index++) {
    const part = selector(files, { index, total });
    sizes.push(part.length);
    for (const file of part) {
      if (seen.has(file)) duplicates++;
      seen.add(file);
    }
  }
  const missing = files.filter(file => !seen.has(file)).length;
  return {
    ok: missing === 0 && duplicates === 0 && seen.size === files.length && sizes.every(s => s > 0),
    sizes,
    missing,
    duplicates,
  };
}

/**
 * Windows' CreateProcess caps lpCommandLine at 32,767 characters including the
 * terminating null, so 32,766 are usable. The fast lane's ~900 paths come to
 * ~44k characters, so one `bun test` call per lane cannot start on Windows.
 */
export const WINDOWS_COMMAND_LINE_CHARACTER_LIMIT = 32_766;

/**
 * Upper bound on the Windows command line for these arguments: each one may be
 * wrapped in two quotes and is followed by one space. Test paths and bun flags
 * contain no quote characters, so escaping adds nothing more.
 */
export function commandLineLength(args: string[]): number {
  return args.reduce((total, arg) => total + arg.length + 3, 0);
}

/** Splits `files` into ordered batches whose full command line stays within the Windows limit. */
export function splitTestFilesIntoCommandLineBatches(commandPrefix: string[], files: string[]): string[][] {
  // `bun test` with no paths runs every test file, so an empty lane must never reach it.
  if (files.length === 0) throw new Error('[test-lanes] no test files to run');
  const prefixLength = commandLineLength(commandPrefix);
  const batches: string[][] = [];
  let currentBatch: string[] = [];
  let currentLength = prefixLength;
  for (const file of files) {
    const fileLength = commandLineLength([file]);
    if (prefixLength + fileLength > WINDOWS_COMMAND_LINE_CHARACTER_LIMIT) {
      throw new Error(`[test-lanes] ${file} does not fit on one command line (limit ${WINDOWS_COMMAND_LINE_CHARACTER_LIMIT} characters)`);
    }
    if (currentLength + fileLength > WINDOWS_COMMAND_LINE_CHARACTER_LIMIT) {
      batches.push(currentBatch);
      currentBatch = [];
      currentLength = prefixLength;
    }
    currentBatch.push(file);
    currentLength += fileLength;
  }
  batches.push(currentBatch);
  return batches;
}

/** Runs every batch (one failure doesn't hide the rest) and returns the first non-zero exit code. */
export async function runTestFilesInBatches(batches: string[][], runBatch: (batch: string[]) => Promise<number>): Promise<number> {
  let firstFailingExitCode = 0;
  for (const batch of batches) {
    const exitCode = await runBatch(batch);
    if (exitCode !== 0 && firstFailingExitCode === 0) firstFailingExitCode = exitCode;
  }
  return firstFailingExitCode;
}

async function runLane(lane: 'fast' | 'integration', extraArgs: string[]): Promise<number> {
  const { shard, rest } = extractShardArg(extraArgs);
  const laneFiles = filesForLane(lane);
  const commandPrefix = [process.execPath, 'test', ...rest];
  // Compute unsharded command-line batches first. When there are at least as
  // many batches as shards (e.g. fast lane's 3 command-line batches across 3
  // shards), sharding at the batch boundary guarantees every `bun test`
  // invocation receives the exact same file list and order as unsharded CI.
  const allFormatted = laneFiles.map(path => `./${path}`);
  const unshardedBatches = splitTestFilesIntoCommandLineBatches(commandPrefix, allFormatted);
  let batches: string[][];
  if (!shard) {
    batches = unshardedBatches;
  } else if (unshardedBatches.length >= shard.total) {
    const start = Math.floor(((shard.index - 1) * unshardedBatches.length) / shard.total);
    const end = Math.floor((shard.index * unshardedBatches.length) / shard.total);
    batches = unshardedBatches.slice(start, end);
  } else {
    const selected = lane === 'integration'
      ? selectBalancedShardFiles(laneFiles, shard)
      : selectShardFiles(laneFiles, shard);
    // `./` makes bun treat each entry as an exact path, not a substring filter.
    batches = splitTestFilesIntoCommandLineBatches(commandPrefix, selected.map(path => `./${path}`));
  }
  const filesCount = batches.reduce((sum, batch) => sum + batch.length, 0);
  const shardLabel = shard ? ` shard ${shard.index}/${shard.total}` : '';
  console.log(`[test-lanes] ${lane}${shardLabel}: ${filesCount} files in ${batches.length} bun test run(s)`);
  const exitCode = await runTestFilesInBatches(batches, async batch => {
    const child = Bun.spawn([...commandPrefix, ...batch], { stdio: ['inherit', 'inherit', 'inherit'] });
    return await child.exited;
  });
  if (exitCode !== 0) console.error(`[test-lanes] ${lane}${shardLabel}: a bun test run failed (exit ${exitCode})`);
  return exitCode;
}

function checkLanes(): number {
  const all = listAllTestFiles();
  const fast = filesForLane('fast');
  const integration = filesForLane('integration');
  const overlap = fast.filter(path => integration.includes(path));
  const covered = new Set([...fast, ...integration]);
  const missing = all.filter(path => !covered.has(path));
  const staleTimerHeavy = [...INTEGRATION_TIMER_HEAVY_FILES].filter(path => !all.includes(path));
  const fastShardParity = verifyShardParity(fast, 3);
  const integrationShardParity = verifyShardParity(integration, 3, selectBalancedShardFiles);
  console.log(`all test files: ${all.length}`);
  console.log(`fast lane: ${fast.length} (3-shard parity: ${fastShardParity.ok}, sizes=${fastShardParity.sizes.join(',')})`);
  console.log(`integration lane: ${integration.length} (3-shard parity: ${integrationShardParity.ok}, sizes=${integrationShardParity.sizes.join(',')})`);
  console.log(`in both lanes: ${overlap.length}`);
  console.log(`in neither lane: ${missing.length}`);
  console.log(`timer-heavy entries that match no file: ${staleTimerHeavy.length}`);
  for (const path of [...overlap, ...missing, ...staleTimerHeavy]) console.log(`  ${path}`);
  return (
    overlap.length + missing.length + staleTimerHeavy.length === 0 &&
    fast.length + integration.length === all.length &&
    fastShardParity.ok &&
    integrationShardParity.ok
  ) ? 0 : 1;
}

if (import.meta.main) {
  const [command, ...extraArgs] = process.argv.slice(2);
  if (command === 'fast' || command === 'integration') {
    process.exit(await runLane(command, extraArgs));
  } else if (command === 'all') {
    const fastExit = await runLane('fast', extraArgs);
    const integrationExit = await runLane('integration', extraArgs);
    process.exit(fastExit || integrationExit);
  } else if (command === 'check') {
    process.exit(checkLanes());
  } else {
    console.error('usage: bun scripts/test-lanes.ts <fast|integration|all|check> [bun test args]');
    process.exit(2);
  }
}
