import { describe, expect, it } from 'bun:test';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { downloadRuntimeAsset, resolveProxyForUrl } from '../../src/npx-cli/install/setup-runtime.js';

describe('runtime asset downloads honour HTTP(S)_PROXY and NO_PROXY (#7038)', () => {
  it('resolves HTTPS_PROXY / HTTP_PROXY and respects NO_PROXY exclusions', () => {
    expect(resolveProxyForUrl('https://github.com/oven-sh/bun/releases/latest', {
      HTTPS_PROXY: 'http://proxy.corp:8080',
    })).toBe('http://proxy.corp:8080');

    expect(resolveProxyForUrl('https://github.com/oven-sh/bun/releases/latest', {
      HTTPS_PROXY: 'http://proxy.corp:8080',
      NO_PROXY: 'localhost,.github.com',
    })).toBeUndefined();

    expect(resolveProxyForUrl('http://example.com/file', {
      http_proxy: 'http://proxy.corp:3128',
    })).toBe('http://proxy.corp:3128');
  });

  it('routes downloadRuntimeAsset through HTTP_PROXY and follows redirects', async () => {
    const seenUrls: string[] = [];
    const server = http.createServer((req, res) => {
      seenUrls.push(req.url ?? '');
      if (req.url === 'http://downloads.invalid/SHASUMS256.txt') {
        res.writeHead(302, { Location: 'http://downloads.invalid/final/SHASUMS256.txt' });
        res.end();
        return;
      }
      if (req.url === 'http://downloads.invalid/final/SHASUMS256.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('deadbeef  bun-linux-x64.zip\n');
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const body = await downloadRuntimeAsset(
        'http://downloads.invalid/SHASUMS256.txt',
        5000,
        { HTTP_PROXY: `http://127.0.0.1:${port}` },
      );
      expect(body.toString('utf8')).toBe('deadbeef  bun-linux-x64.zip\n');
      expect(seenUrls).toEqual([
        'http://downloads.invalid/SHASUMS256.txt',
        'http://downloads.invalid/final/SHASUMS256.txt',
      ]);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
