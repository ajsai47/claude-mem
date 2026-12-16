import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

describe('browser setup At Home preserves existing ANTHROPIC_API_KEY and api-key auth (#7058)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length) {
      const dir = dirs.pop()!;
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not wipe ANTHROPIC_API_KEY or overwrite CLAUDE_MEM_CLAUDE_AUTH_METHOD when browser chooses At Home', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'cmem-7058-'));
    dirs.push(dataDir);
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(
      join(dataDir, 'settings.json'),
      JSON.stringify({
        CLAUDE_MEM_PROVIDER: 'claude',
        CLAUDE_MEM_CLAUDE_AUTH_METHOD: 'api-key',
      }, null, 2),
    );
    writeFileSync(
      join(dataDir, '.env'),
      'ANTHROPIC_API_KEY=sk-ant-test-7058\nANTHROPIC_BASE_URL=https://api.example.test\n',
    );

    const script = `
      import { promptProvider } from './src/npx-cli/commands/install.ts';
      const result = await promptProvider(
        { provider: 'claude', providerSource: 'browser', update: false } as any,
        null,
        '17.11.0',
      );
      console.log(JSON.stringify({ result }));
    `;
    const proc = Bun.spawnSync([process.execPath, '-e', script], {
      cwd: join(import.meta.dir, '..', '..'),
      env: { ...process.env, CLAUDE_MEM_DATA_DIR: dataDir },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(proc.exitCode).toBe(0);

    const settings = JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8'));
    const envContent = readFileSync(join(dataDir, '.env'), 'utf8');
    expect(settings.CLAUDE_MEM_CLAUDE_AUTH_METHOD).toBe('api-key');
    expect(envContent).toContain('ANTHROPIC_API_KEY=sk-ant-test-7058');
    expect(envContent).toContain('ANTHROPIC_BASE_URL=https://api.example.test');
  });
});
