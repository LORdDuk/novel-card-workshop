/**
 * 私有媒体存储引擎（Cloudflare R2 / D1 索引 / KV 兜底 / 本地磁盘通用，零外部依赖）
 */

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
export const R2_FREE_QUOTA_BYTES = 10 * 1024 * 1024 * 1024;
export const ALLOWED_IMAGE_MIMES = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);
export const MEDIA_ID_RE = /^[a-z0-9_-]{8,64}$/;

const KV_MEDIA_PREFIX = 'workshop:media:v1:';

function createHttpError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export function extForMime(mimeType) {
  switch (mimeType) {
    case 'image/webp':
      return 'webp';
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/gif':
      return 'gif';
    default:
      return 'bin';
  }
}

/**
 * 校验真实图片文件头魔数（拒绝 SVG、脚本或伪造 Content-Type 的非图片二进制）
 */
export function detectImageMime(inputBytes) {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes || 0);
  if (bytes.byteLength < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  // GIF: GIF87a or GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }

  return null;
}

function generateMediaId() {
  const rand = new Uint8Array(12);
  globalThis.crypto.getRandomValues(rand);
  const hex = Array.from(rand, (b) => b.toString(16).padStart(2, '0')).join('');
  return `med_${hex}`;
}

function toBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function fromBase64(b64) {
  const binary = atob(String(b64 || ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function sanitizeSafeText(value, maxLen = 160) {
  return String(value ?? '').trim().slice(0, maxLen);
}

async function recordMediaInD1(db, meta) {
  if (!db || typeof db.prepare !== 'function') return;
  try {
    await db
      .prepare(
        `INSERT INTO workshop_media (id, project_id, card_id, role, mime_type, size_bytes, width, height, caption, r2_key, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(id) DO UPDATE SET
           project_id = excluded.project_id,
           card_id = excluded.card_id,
           role = excluded.role,
           mime_type = excluded.mime_type,
           size_bytes = excluded.size_bytes,
           width = excluded.width,
           height = excluded.height,
           caption = excluded.caption,
           r2_key = excluded.r2_key`
      )
      .bind(
        meta.id,
        meta.projectId,
        meta.cardId,
        meta.role,
        meta.mimeType,
        meta.size,
        meta.width,
        meta.height,
        meta.caption,
        meta.r2Key,
        meta.createdAt
      )
      .run();
  } catch {
    // 元数据索引写入失败不阻断 R2/KV 上传
  }
}

async function deleteMediaFromD1(db, mediaId) {
  if (!db || typeof db.prepare !== 'function') return;
  try {
    await db.prepare('DELETE FROM workshop_media WHERE id = ?1').bind(mediaId).run();
  } catch {
    // ignore
  }
}

async function reassignMediaInD1(db, mediaId, projectId) {
  if (!db || typeof db.prepare !== 'function' || !mediaId || !projectId) return;
  try {
    await db
      .prepare('UPDATE workshop_media SET project_id = ?1 WHERE id = ?2')
      .bind(projectId, mediaId)
      .run();
  } catch {
    // 元数据索引更新失败不阻断主流程
  }
}

async function queryD1MediaStats(db) {
  if (!db || typeof db.prepare !== 'function') {
    return { count: null, totalBytes: null };
  }
  try {
    const res = await db
      .prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS total_bytes FROM workshop_media')
      .all();
    const row = res?.results?.[0];
    return {
      count: Number(row?.count) || 0,
      totalBytes: Number(row?.total_bytes) || 0
    };
  } catch {
    return { count: null, totalBytes: null };
  }
}

export function resolveMediaStore(env = {}, options = {}) {
  if (
    options?.mediaStore &&
    typeof options.mediaStore.put === 'function' &&
    typeof options.mediaStore.get === 'function' &&
    typeof options.mediaStore.delete === 'function'
  ) {
    return {
      kind: String(options.mediaStore.kind || 'local-disk'),
      put: options.mediaStore.put.bind(options.mediaStore),
      get: options.mediaStore.get.bind(options.mediaStore),
      delete: options.mediaStore.delete.bind(options.mediaStore),
      cleanupProject:
        typeof options.mediaStore.cleanupProject === 'function'
          ? options.mediaStore.cleanupProject.bind(options.mediaStore)
          : null,
      reassignProject:
        typeof options.mediaStore.reassignProject === 'function'
          ? options.mediaStore.reassignProject.bind(options.mediaStore)
          : null,
      getStats:
        typeof options.mediaStore.getStats === 'function'
          ? options.mediaStore.getStats.bind(options.mediaStore)
          : null
    };
  }

  if (
    env?.WORKSHOP_R2 &&
    typeof env.WORKSHOP_R2.put === 'function' &&
    typeof env.WORKSHOP_R2.get === 'function' &&
    typeof env.WORKSHOP_R2.delete === 'function'
  ) {
    const bucket = env.WORKSHOP_R2;
    const db = env?.WORKSHOP_DB && typeof env.WORKSHOP_DB.prepare === 'function' ? env.WORKSHOP_DB : null;
    return {
      kind: 'cloudflare-r2',
      async put(meta, bytes) {
        const key = `media/${meta.id}`;
        await bucket.put(key, bytes, {
          httpMetadata: {
            contentType: meta.mimeType
          },
          customMetadata: {
            projectId: meta.projectId,
            cardId: meta.cardId,
            role: meta.role
          }
        });
        await recordMediaInD1(db, { ...meta, r2Key: key });
      },
      async get(mediaId) {
        const key = `media/${mediaId}`;
        const obj = await bucket.get(key);
        if (!obj) return null;
        const buf = await obj.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const mimeType = obj.httpMetadata?.contentType || detectImageMime(bytes) || 'application/octet-stream';
        const etag = obj.httpEtag ? String(obj.httpEtag) : `"${mediaId}"`;
        return {
          id: mediaId,
          bytes,
          mimeType,
          size: bytes.byteLength,
          etag
        };
      },
      async delete(mediaId) {
        await bucket.delete(`media/${mediaId}`);
        await deleteMediaFromD1(db, mediaId);
      },
      async cleanupProject(projectId, { keepIds = null, reassignMap = null } = {}) {
        if (!projectId) return 0;
        let keysToDelete = [];
        let deleteIds = [];
        if (db) {
          try {
            const res = await db
              .prepare('SELECT id, r2_key FROM workshop_media WHERE project_id = ?1')
              .bind(projectId)
              .all();
            const rows = res?.results || [];
            for (const r of rows) {
              if (keepIds && typeof keepIds.has === 'function' && keepIds.has(r.id)) {
                const nextProj =
                  reassignMap && typeof reassignMap.get === 'function' ? reassignMap.get(r.id) : '';
                if (nextProj) {
                  await reassignMediaInD1(db, r.id, nextProj);
                }
                continue;
              }
              deleteIds.push(r.id);
              keysToDelete.push(r.r2_key || `media/${r.id}`);
            }
            for (const delId of deleteIds) {
              await deleteMediaFromD1(db, delId);
            }
          } catch {
            keysToDelete = [];
            deleteIds = [];
          }
        }
        if (keysToDelete.length > 0) {
          await bucket.delete(keysToDelete);
        }
        return keysToDelete.length;
      },
      async reassignProject(mediaIds = [], newProjectId) {
        if (!db || !newProjectId || !Array.isArray(mediaIds)) return 0;
        let updated = 0;
        for (const id of mediaIds) {
          if (!MEDIA_ID_RE.test(String(id || ''))) continue;
          await reassignMediaInD1(db, String(id), newProjectId);
          updated += 1;
        }
        return updated;
      },
      getStats: () => queryD1MediaStats(db)
    };
  }

  if (env?.WORKSHOP_KV && typeof env.WORKSHOP_KV.put === 'function' && typeof env.WORKSHOP_KV.get === 'function') {
    const kv = env.WORKSHOP_KV;
    const db = env?.WORKSHOP_DB && typeof env.WORKSHOP_DB.prepare === 'function' ? env.WORKSHOP_DB : null;
    return {
      kind: 'cloudflare-kv',
      async put(meta, bytes) {
        const key = `${KV_MEDIA_PREFIX}${meta.id}`;
        await kv.put(
          key,
          JSON.stringify({
            id: meta.id,
            mimeType: meta.mimeType,
            size: meta.size,
            data: toBase64(bytes),
            createdAt: meta.createdAt
          })
        );
        await recordMediaInD1(db, { ...meta, r2Key: key });
      },
      async get(mediaId) {
        const doc = await kv.get(`${KV_MEDIA_PREFIX}${mediaId}`, 'json');
        if (!doc || !doc.data) return null;
        const bytes = fromBase64(doc.data);
        return {
          id: mediaId,
          bytes,
          mimeType: doc.mimeType || detectImageMime(bytes) || 'application/octet-stream',
          size: bytes.byteLength,
          etag: `"${mediaId}"`
        };
      },
      async delete(mediaId) {
        if (typeof kv.delete === 'function') {
          await kv.delete(`${KV_MEDIA_PREFIX}${mediaId}`);
        }
        await deleteMediaFromD1(db, mediaId);
      },
      async cleanupProject(projectId, { keepIds = null, reassignMap = null } = {}) {
        if (!db || !projectId) return 0;
        try {
          const res = await db
            .prepare('SELECT id, r2_key FROM workshop_media WHERE project_id = ?1')
            .bind(projectId)
            .all();
          const rows = res?.results || [];
          let deleted = 0;
          for (const row of rows) {
            if (keepIds && typeof keepIds.has === 'function' && keepIds.has(row.id)) {
              const nextProj =
                reassignMap && typeof reassignMap.get === 'function' ? reassignMap.get(row.id) : '';
              if (nextProj) {
                await reassignMediaInD1(db, row.id, nextProj);
              }
              continue;
            }
            if (typeof kv.delete === 'function') {
              await kv.delete(row.r2_key || `${KV_MEDIA_PREFIX}${row.id}`);
            }
            await deleteMediaFromD1(db, row.id);
            deleted += 1;
          }
          return deleted;
        } catch {
          return 0;
        }
      },
      async reassignProject(mediaIds = [], newProjectId) {
        if (!db || !newProjectId || !Array.isArray(mediaIds)) return 0;
        let updated = 0;
        for (const id of mediaIds) {
          if (!MEDIA_ID_RE.test(String(id || ''))) continue;
          await reassignMediaInD1(db, String(id), newProjectId);
          updated += 1;
        }
        return updated;
      },
      getStats: () => queryD1MediaStats(db)
    };
  }

  return null;
}

export async function uploadMedia(
  env = {},
  options = {},
  { bytes, contentType = '', projectId = 'proj_default', cardId = '', role = 'gallery', width = 0, height = 0, caption = '' }
) {
  const store = resolveMediaStore(env, options);
  if (!store) {
    throw createHttpError('当前部署未配置图片存储后端（WORKSHOP_R2 / WORKSHOP_KV / 本地目录）', 501);
  }

  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (u8.byteLength === 0) {
    throw createHttpError('上传图片为空', 400);
  }
  if (u8.byteLength > MAX_MEDIA_BYTES) {
    throw createHttpError('图片大小超过 5 MB 限制，请压缩后再试', 413);
  }

  const detectedMime = detectImageMime(u8);
  if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
    throw createHttpError('仅支持 PNG、JPEG、WebP 或 GIF 位图图片', 415);
  }

  const declared = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (declared && declared.startsWith('image/') && declared !== 'image/svg+xml' && !ALLOWED_IMAGE_MIMES.has(declared)) {
    throw createHttpError('不支持的图片格式', 415);
  }

  const id = generateMediaId();
  const createdAt = new Date().toISOString();
  const meta = {
    id,
    projectId: sanitizeSafeText(projectId || 'proj_default', 80) || 'proj_default',
    cardId: sanitizeSafeText(cardId, 80),
    role: sanitizeSafeText(role || 'gallery', 32) || 'gallery',
    mimeType: detectedMime,
    size: u8.byteLength,
    width: Math.max(0, Math.min(20_000, Number(width) || 0)),
    height: Math.max(0, Math.min(20_000, Number(height) || 0)),
    caption: sanitizeSafeText(caption, 200),
    createdAt
  };

  await store.put(meta, u8);

  return {
    ...meta,
    url: `./api/media/${id}`,
    storage: store.kind
  };
}

export async function getMediaObject(env = {}, options = {}, mediaId) {
  const id = String(mediaId || '').trim();
  if (!MEDIA_ID_RE.test(id)) return null;
  const store = resolveMediaStore(env, options);
  if (!store) return null;
  return store.get(id);
}

export async function deleteMediaObject(env = {}, options = {}, mediaId) {
  const id = String(mediaId || '').trim();
  if (!MEDIA_ID_RE.test(id)) return false;
  const store = resolveMediaStore(env, options);
  if (!store) return false;
  await store.delete(id);
  return true;
}

export async function deleteMediaBatch(env = {}, options = {}, ids = [], { keepIds = null } = {}) {
  if (!Array.isArray(ids) || ids.length === 0) return 0;
  let count = 0;
  const uniqueIds = Array.from(
    new Set(
      ids
        .map((x) => String(x || '').trim())
        .filter((id) => MEDIA_ID_RE.test(id) && !(keepIds && typeof keepIds.has === 'function' && keepIds.has(id)))
    )
  ).slice(0, 50);
  for (const id of uniqueIds) {
    const ok = await deleteMediaObject(env, options, id);
    if (ok) count += 1;
  }
  return count;
}

export async function cleanupProjectMedia(env = {}, options = {}, projectId, opts = {}) {
  const store = resolveMediaStore(env, options);
  if (!store || typeof store.cleanupProject !== 'function') return 0;
  return store.cleanupProject(String(projectId || '').trim(), opts);
}

export async function reassignMediaProject(env = {}, options = {}, mediaIds = [], newProjectId) {
  const store = resolveMediaStore(env, options);
  const targetProject = sanitizeSafeText(newProjectId, 80);
  if (!store || typeof store.reassignProject !== 'function' || !targetProject || !Array.isArray(mediaIds)) {
    return 0;
  }
  const uniqueIds = Array.from(
    new Set(mediaIds.map((x) => String(x || '').trim()).filter((id) => MEDIA_ID_RE.test(id)))
  );
  if (uniqueIds.length === 0) return 0;
  return store.reassignProject(uniqueIds, targetProject);
}

export async function getMediaStats(env = {}, options = {}) {
  const store = resolveMediaStore(env, options);
  if (!store) {
    return { enabled: false, storage: 'none', count: 0, totalBytes: 0, quotaBytes: null };
  }
  let raw = { count: null, totalBytes: null };
  if (typeof store.getStats === 'function') {
    try {
      raw = (await store.getStats()) || raw;
    } catch {
      raw = { count: null, totalBytes: null };
    }
  }
  return {
    enabled: true,
    storage: store.kind,
    count: raw.count === null || raw.count === undefined ? null : Number(raw.count) || 0,
    totalBytes: raw.totalBytes === null || raw.totalBytes === undefined ? null : Number(raw.totalBytes) || 0,
    quotaBytes: store.kind === 'cloudflare-r2' ? R2_FREE_QUOTA_BYTES : null
  };
}
