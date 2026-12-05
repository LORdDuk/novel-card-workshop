import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
