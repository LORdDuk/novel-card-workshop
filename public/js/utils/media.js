/**
 * 前端零依赖图片压缩、私有媒体上传、缓存链接与全屏看图器
 */

import { escapeHtml } from './dom.js';

export const LARGE_MEDIA_WARN_BYTES = 2 * 1024 * 1024;

export function mediaUrl(mediaId) {
  const id = String(mediaId || '').trim();
  if (!id) return '';
  return `./api/media/${encodeURIComponent(id)}`;
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('无法解析所选图片文件'));
    };
    img.src = objUrl;
  });
}

/**
 * 浏览器端等比缩放并压缩为 WebP（GIF 或无法重绘时原样回退），显著降低 R2/KV 体积与加载耗时
 */
export async function compressImageToWebP(file, { maxEdge = 1600, quality = 0.86 } = {}) {
  if (!file) throw new Error('未选择图片文件');
  const rawType = String(file.type || '').toLowerCase();
  if (rawType === 'image/svg+xml') {
    throw new Error('出于安全限制，暂不支持直接上传 SVG，请转为 PNG 或 WebP 后上传');
  }
  if (rawType === 'image/gif') {
    return { blob: file, width: 0, height: 0, mimeType: 'image/gif' };
  }

  const img = await loadImageElement(file);
  const srcW = img.naturalWidth || img.width || 1;
  const srcH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  if (scale === 1 && rawType === 'image/webp' && file.size <= 350 * 1024) {
    return { blob: file, width: outW, height: outH, mimeType: 'image/webp' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { blob: file, width: srcW, height: srcH, mimeType: rawType || 'application/octet-stream' };
  }
  ctx.drawImage(img, 0, 0, outW, outH);

  const webpBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
  if (webpBlob && webpBlob.size > 0 && (webpBlob.size < file.size || rawType !== 'image/jpeg')) {
    return { blob: webpBlob, width: outW, height: outH, mimeType: 'image/webp' };
  }

  const fallbackMime = rawType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const fallbackBlob = await new Promise((resolve) => canvas.toBlob(resolve, fallbackMime, quality));
  if (fallbackBlob && fallbackBlob.size > 0) {
    return { blob: fallbackBlob, width: outW, height: outH, mimeType: fallbackMime };
  }
  return { blob: file, width: outW, height: outH, mimeType: rawType || 'image/png' };
}

export async function uploadMediaFile({
  file,
  projectId = 'proj_default',
  cardId = '',
  role = 'gallery',
  maxEdge = 1600,
  caption = ''
}) {
  const { blob, width, height, mimeType } = await compressImageToWebP(file, { maxEdge });
  if (blob.size > 5 * 1024 * 1024) {
    throw new Error('压缩后图片仍超过 5 MB 上限，请换用更小尺寸的图片');
  }

  const params = new URLSearchParams({
    projectId: String(projectId || 'proj_default'),
    cardId: String(cardId || ''),
    role: String(role || 'gallery'),
    width: String(width || 0),
    height: String(height || 0),
    caption: String(caption || '').slice(0, 200)
  });

  const url = new URL(`./api/media?${params.toString()}`, window.location.href).toString();
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': mimeType || blob.type || 'application/octet-stream'
    },
    body: blob
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.media?.id) {
    throw new Error(data?.error || '上传图片失败');
  }
  return {
    ...data.media,
    largeWarning: blob.size > LARGE_MEDIA_WARN_BYTES
  };
}

export async function deleteMediaFile(mediaId) {
  if (!mediaId) return false;
  const url = new URL(`./api/media/${encodeURIComponent(mediaId)}`, window.location.href).toString();
  const res = await fetch(url, {
    method: 'DELETE',
    credentials: 'same-origin'
  });
  return res.ok;
}

export function openImageLightbox(url, caption = '') {
  if (!url) return;
  const existing = document.getElementById('image-lightbox-backdrop');
  existing?.remove();

  const wrap = document.createElement('div');
  wrap.id = 'image-lightbox-backdrop';
  wrap.className = 'lightbox-backdrop';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', caption || '查看大图');
  wrap.innerHTML = `
    <div class="lightbox-frame">
      <button type="button" class="btn btn-icon lightbox-close" id="lightbox-close-btn" aria-label="关闭大图预览">×</button>
      <img class="lightbox-img" src="${escapeHtml(url)}" alt="${escapeHtml(caption || '卡片配图')}" />
      ${caption ? `<div class="lightbox-caption">${escapeHtml(caption)}</div>` : ''}
    </div>
  `;

  document.body.appendChild(wrap);
  const closeBtn = document.getElementById('lightbox-close-btn');
  closeBtn?.focus();

  const close = () => {
    document.removeEventListener('keydown', onKey);
    wrap.remove();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };
  document.addEventListener('keydown', onKey);
  closeBtn?.addEventListener('click', close);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap) close();
  });
}
