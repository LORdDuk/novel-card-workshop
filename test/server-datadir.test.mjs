import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createWorkshopServer, resolveServerPaths } from '../server.mjs';

const PNG_1X1_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

describe('local DATA_DIR persistence and isolation', () => {
  it('resolves custom DATA_DIR paths cleanly and persists workspace & media there', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-datadir-'));
    const paths = resolveServerPaths({ DATA_DIR: tmpDir });
    assert.equal(paths.dataDir, path.resolve(tmpDir));
    assert.equal(paths.localWorkspacePath, path.join(path.resolve(tmpDir), '.workshop-workspace.local.json'));
    assert.equal(paths.localMediaDir, path.join(path.resolve(tmpDir), 'media'));

    const server = await createWorkshopServer({ DATA_DIR: tmpDir });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const putRes = await fetch(`${baseUrl}/api/workspace`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedRevision: 0,
          workspace: {
            version: 1,
            activeProjectId: 'proj_default',
            projects: [
              { id: 'proj_default', title: '《测试书》', source: 'primary', cards: { char: [] }, dictionary: {} }
            ]
          }
        })
      });
      assert.equal(putRes.status, 200);

      const uploadRes = await fetch(`${baseUrl}/api/media`, {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'X-Project-Id': 'proj_default',
          'X-Media-Role': 'cover'
        },
        body: PNG_1X1_BYTES
      });
      assert.equal(uploadRes.status, 201);
      const uploaded = await uploadRes.json();
      assert.ok(uploaded.media?.id);

      const wsRaw = await fs.readFile(paths.localWorkspacePath, 'utf8');
      assert.match(wsRaw, /《测试书》/);
      const binStat = await fs.stat(path.join(paths.localMediaDir, `${uploaded.media.id}.bin`));
      assert.ok(binStat.size > 0);

      const statsRes = await fetch(`${baseUrl}/api/media/stats`);
      assert.equal(statsRes.status, 200);
      const statsJson = await statsRes.json();
      assert.equal(statsJson.enabled, true);
      assert.equal(statsJson.storage, 'local-disk');
      assert.equal(statsJson.count, 1);
      assert.equal(statsJson.totalBytes, PNG_1X1_BYTES.byteLength);
      assert.equal(statsJson.quotaBytes, null);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects oversized auth bodies (413), malformed URLs/Host (400), and invalid encoding without crashing', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-hardening-'));
    const server = await createWorkshopServer({
      DATA_DIR: tmpDir,
      WORKSHOP_PASSWORD: 'Strong!ServerPassword9',
      SESSION_SECRET: 'server-hardening-secret-key'
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Oversized /api/auth/login (> 64 KB) rejected with 413 before buffering
      const bigBody = JSON.stringify({ password: 'a'.repeat(80 * 1024) });
      const bigRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bigBody
      });
      assert.equal(bigRes.status, 413);

      // 2. Malformed Host header returns 400 safely instead of unhandled exception
      const badHostRes = await new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: addr.port,
            path: '/api/health',
            method: 'GET',
            headers: { Host: 'bad host name:99999' }
          },
          (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
          }
        );
        req.on('error', reject);
        req.end();
      });
      assert.equal(badHostRes.status, 400);

      // 3. Log in legitimately, then verify malformed %E0%A4%A returns 400
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'Strong!ServerPassword9' })
      });
      assert.equal(loginRes.status, 200);
      const cookie = loginRes.headers.get('set-cookie').split(';')[0];

      const badEncRes = await fetch(`${baseUrl}/api/media/%E0%A4%A`, {
        headers: { Cookie: cookie }
      });
      assert.equal(badEncRes.status, 400);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
