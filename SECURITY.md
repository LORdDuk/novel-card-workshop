# 安全政策（Security Policy）

## 支持版本

目前仅对最新版本提供安全修复与在线支持：

| 版本 | 支持状态 |
| :--- | :--- |
| `2.6.x` | 支持安全更新 |
| `< 2.6.0` | 建议升级至最新 `2.6.x` |

## 内置纵深防御模型

1. **Fail-Closed 鉴权守卫**：部署于非本机域名或启用 `NOTION_TOKEN` 时，若未配置访问口令，所有数据与媒体接口自动锁定返回 `503`，杜绝无鉴权裸奔。
2. **传输与会话隔离**：公网强制 HTTPS、输出 `HSTS` / `Content-Security-Policy` / `X-Frame-Options: DENY` / `Referrer-Policy: no-referrer` 等安全响应头；会话 Cookie 在 HTTPS 下使用 `__Host-` 前缀与 `SameSite=Strict`，写接口校验同源 `Origin` / `Sec-Fetch-Site`。
3. **静态加密与隐私隔离**：Cloudflare KV / D1 工作区与 Notion 凭据均经 `AES-256-GCM` 静态加密后落盘（密钥与口令、会话独立域派生）；私有 R2 桶关闭公开访问，图片上传强制校验二进制魔数（拒绝 SVG/HTML）且读取强制登录鉴权。
4. **防爆破限流**：登录与改密校验连续失败 5 次自动触发 15 分钟 IP 限流（`429 Retry-After`），Agent Bearer Token 接口（`/api/mcp`、`/api/agent/v1/*`）独立按 15 分钟 20 次失败限流并严格拒绝 Cookie 回退；公网建议配合针对工作台子域的 Cloudflare WAF 规则进一步收敛扫描面。

## 自托管注意事项

- **切勿提交机密**：不要将真实 `WORKSHOP_PASSWORD`、`SESSION_SECRET`、`NOTION_TOKEN` 或你的 Cloudflare `account_id` / KV Namespace ID / D1 Database ID 写入受 Git 追踪的配置文件（如 [`wrangler.jsonc`](./wrangler.jsonc) 或 `.env.local`）。
- **关闭默认调试域**：生产环境建议禁用 Cloudflare Workers 默认 `*.workers.dev` 与 `preview_urls`，仅通过绑定的私有自定义域名访问。
- **反代与源 IP 信任边界（`TRUST_PROXY`）**：本地 `server.mjs` 默认仅采信真实 TCP 回环来源作为免密本机预览依据，且默认不采信未校验的 `CF-Connecting-IP` / `X-Forwarded-For` 请求头防限流绕过；如部署在 Cloudflare Tunnel、Nginx 或 Caddy 反向代理之后，请绑定容器端口到 `127.0.0.1` 并显式设置 `TRUST_PROXY=1`。
- **公网 VPS 自更新收敛（`DISABLE_SELF_UPDATE=1`）**：暴露在公网的 Node / Docker 实例务必设置强 `WORKSHOP_PASSWORD`，并建议添加 `DISABLE_SELF_UPDATE=1` 关闭网页端一键拉取更新，改用服务器 CLI 或重建镜像升级。

## 漏洞反馈方式

如果你发现了安全隐患（如鉴权绕过、XSS、CSRF、密钥泄露风险等），请勿直接在公开 Issue 中披露利用细节；请先通过 GitHub 仓库的 **Private Vulnerability Reporting（Security Advisories）** 或联系维护者私密报告细节与复现步骤。
