/**
 * Cloudflare Workers + Static Assets 统一入口
 * 强制公网 HTTPS 重定向，为 /api/* 与静态页面注入完整安全响应头
 */

import { handleApiRequest } from './lib/router.mjs';
import { enforceHttpsRedirect, isHttpsRequest, withSecurityHeaders } from './lib/security.mjs';

export default {
  async fetch(request, env) {
    const httpsGuard = enforceHttpsRedirect(request);
    if (httpsGuard) return httpsGuard;

    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env);
    }

    const isServiceWorker = url.pathname === '/sw.js';
    const assetRes = await env.ASSETS.fetch(request);
    const isHtml = (assetRes.headers.get('content-type') || '').toLowerCase().includes('text/html');
    const secured = withSecurityHeaders(assetRes, {
      isHttps: isHttpsRequest(request),
      isHtml,
      isServiceWorker
    });
    if (isServiceWorker) {
      const headers = new Headers(secured.headers);
      headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      return new Response(secured.body, {
        status: secured.status,
        statusText: secured.statusText,
        headers
      });
    }
    return secured;
  }
};
