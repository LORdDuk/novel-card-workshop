/**
 * Cloudflare Workers + Static Assets 统一入口
 * 将 /api/* 请求路由至统一 Web Standard API 路由器，其余静态资源交由 env.ASSETS 托管
 */

import { handleApiRequest } from './lib/router.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env);
    }
    return env.ASSETS.fetch(request);
  }
};
