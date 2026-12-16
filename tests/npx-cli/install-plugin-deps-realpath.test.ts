import { describe, expect, it } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { installPluginDependencies, resolveInstallCwd } from '../../src/npx-cli/install/setup-runtime.js';

describe('installPluginDependencies canonicalizes symlink/junction cwd (#7034)', () => {
  it('resolves a symlinked plugin directory to its realpath for bun install', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cmem-7034-'));
    try {
      const realDir = join(root, 'real-plugin');
      const linkDir = join(root, 'linked-plugin');
      const recordedCwdFile = join(root, 'cwd.txt');
      mkdirSync(join(realDir, 'node_modules', '@anthropic-ai', 'claude-agent-sdk'), { recursive: true });
      mkdirSync(join(realDir, 'node_modules', 'express'), { recursive: true });
      writeFileSync(join(realDir, 'package.json'), JSON.stringify({ name: 'claude-mem-plugin' }));
      writeFileSync(join(realDir, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'), '{}');
      writeFileSync(join(realDir, 'node_modules', 'express', 'package.json'), '{}');
      symlinkSync(realDir, linkDir, 'dir');

      expect(resolveInstallCwd(linkDir)).toBe(realpathSync(realDir));

      const fakeBun = join(root, 'fake-bun.sh');
      writeFileSync(fakeBun, `#!/bin/sh\npwd -P > "${recordedCwdFile}"\nexit 0\n`);
      chmodSync(fakeBun, 0o755);

      await installPluginDependencies(linkDir, fakeBun);

      expect(readFileSync(recordedCwdFile, 'utf8').trim()).toBe(realpathSync(realDir));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
