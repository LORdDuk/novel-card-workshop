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

    const assetRes = await env.ASSETS.fetch(request);
    const isHtml = (assetRes.headers.get('content-type') || '').toLowerCase().includes('text/html');
    return withSecurityHeaders(assetRes, { isHttps: isHttpsRequest(request), isHtml });
  }
};
