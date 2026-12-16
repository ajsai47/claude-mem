import { describe, expect, it } from 'bun:test';
import {
  WINDOWS_COMMAND_LINE_CHARACTER_LIMIT,
  commandLineLength,
  extractShardArg,
  filesForLane,
  runTestFilesInBatches,
  selectShardFiles,
  splitTestFilesIntoCommandLineBatches,
  verifyShardParity,
} from '../../scripts/test-lanes';

describe('test-lanes command-line batching', () => {
  const commandPrefix = [process.execPath, 'test', '--timeout', '20000'];

  it('includes the My Work store in the root CI test lane', () => {
    expect(filesForLane('fast')).toContain('src/ui/my-work/src/store/store.test.ts');
  });

  it('puts tests/integration and smart-file-read files in the integration lane on every platform', () => {
    const integrationDirectories = /^tests\/(?:integration|services\/smart-file-read)\//;
    const integrationLane = filesForLane('integration');
    expect(filesForLane('fast').filter(path => integrationDirectories.test(path))).toEqual([]);
    expect(integrationLane.some(path => path.startsWith('tests/integration/'))).toBe(true);
    expect(integrationLane.some(path => path.startsWith('tests/services/smart-file-read/'))).toBe(true);
  });

  it('splits the real fast lane into batches that each fit a Windows command line, in order', () => {
    const fastLaneFiles = filesForLane('fast').map(path => `./${path}`);
    // Guard the premise: one command line for the whole lane would be over the limit.
    expect(commandLineLength([...commandPrefix, ...fastLaneFiles])).toBeGreaterThan(WINDOWS_COMMAND_LINE_CHARACTER_LIMIT);

    const batches = splitTestFilesIntoCommandLineBatches(commandPrefix, fastLaneFiles);

    expect(batches.length).toBeGreaterThan(1);
    for (const batch of batches) {
      expect(batch.length).toBeGreaterThan(0);
      expect(commandLineLength([...commandPrefix, ...batch])).toBeLessThanOrEqual(WINDOWS_COMMAND_LINE_CHARACTER_LIMIT);
    }
    expect(batches.flat()).toEqual(fastLaneFiles);
  });

  it('keeps a short lane in one batch', () => {
    expect(splitTestFilesIntoCommandLineBatches(commandPrefix, ['./tests/a.test.ts', './tests/b.test.ts']))
      .toEqual([['./tests/a.test.ts', './tests/b.test.ts']]);
  });

  it('throws when a single path cannot fit on one command line', () => {
    const tooLongPath = `./tests/${'x'.repeat(WINDOWS_COMMAND_LINE_CHARACTER_LIMIT)}.test.ts`;
    expect(() => splitTestFilesIntoCommandLineBatches(commandPrefix, [tooLongPath])).toThrow(/command line/);
  });

  it('refuses an empty lane, because `bun test` with no paths runs every test', () => {
    expect(() => splitTestFilesIntoCommandLineBatches(commandPrefix, [])).toThrow(/no test files/);
  });

  it('runs every batch and fails when any batch fails', async () => {
    const ranBatches: string[][] = [];
    const exitCode = await runTestFilesInBatches([['./a'], ['./b'], ['./c']], async batch => {
      ranBatches.push(batch);
      return batch[0] === './b' ? 1 : 0;
    });
    expect(ranBatches).toEqual([['./a'], ['./b'], ['./c']]);
    expect(exitCode).toBe(1);
  });

  it('passes when every batch passes', async () => {
    expect(await runTestFilesInBatches([['./a'], ['./b']], async () => 0)).toBe(0);
  });

  it('parses --shard arguments and forwards remaining bun test args', () => {
    expect(extractShardArg(['--shard=2/3', '--timeout', '20000'])).toEqual({
      shard: { index: 2, total: 3 },
      rest: ['--timeout', '20000'],
    });
    expect(extractShardArg(['--timeout', '5000', '--shard', '1/2'])).toEqual({
      shard: { index: 1, total: 2 },
      rest: ['--timeout', '5000'],
    });
    expect(extractShardArg(['--coverage'])).toEqual({
      shard: null,
      rest: ['--coverage'],
    });
    expect(() => extractShardArg(['--shard=0/2'])).toThrow(/invalid --shard/);
    expect(() => extractShardArg(['--shard=3/2'])).toThrow(/invalid --shard/);
    expect(() => extractShardArg(['--shard=abc'])).toThrow(/invalid --shard/);
    expect(() => extractShardArg(['--shard=1/2', '--shard=2/2'])).toThrow(/duplicate --shard/);
  });

  it('maintains 100% shard parity across real fast (2 shards) and integration (3 shards) lanes', () => {
    const fast = filesForLane('fast');
    const integration = filesForLane('integration');

    const fastParity = verifyShardParity(fast, 2);
    expect(fastParity.ok).toBe(true);
    expect(fastParity.missing).toBe(0);
    expect(fastParity.duplicates).toBe(0);
    expect(fastParity.sizes.reduce((a, b) => a + b, 0)).toBe(fast.length);

    const integrationParity = verifyShardParity(integration, 3);
    expect(integrationParity.ok).toBe(true);
    expect(integrationParity.missing).toBe(0);
    expect(integrationParity.duplicates).toBe(0);
    expect(integrationParity.sizes.reduce((a, b) => a + b, 0)).toBe(integration.length);

    const reassembledFast = [
      ...selectShardFiles(fast, { index: 1, total: 2 }),
      ...selectShardFiles(fast, { index: 2, total: 2 }),
    ].sort();
    expect(reassembledFast).toEqual(fast);
  });
});
