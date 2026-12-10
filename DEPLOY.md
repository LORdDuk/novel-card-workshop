# 小说卡片工坊（Novel Card Workshop）— 本地与网站部署指南

本项目采用 **零构建、零外部依赖（无 `node_modules`）** 的 Web 标准架构，既可直接本地预览，也可部署到 **Cloudflare Workers（Static Assets + D1 + 私有 R2 + KV）/ Docker / Cloudflare Pages / Vercel / Netlify** 作为你的私人在线卡片工坊，并支持在页面内手动连接 Notion 作为云端数据库。

---

## 我该选哪种部署方式？

| 使用场景 | 推荐方案 | 数据落盘位置 | 特点 |
| :--- | :--- | :--- | :--- |
| **纯个人桌面创作 / 零配置试用** | 直接运行 `node server.mjs` | 本地 `data/`（或自定义 `DATA_DIR`） | 无需域名与外网，零延迟，开箱即用 |
| **中国大陆直连 / NAS / VPS 自托管（推荐国内用户）** | [`docker-compose.yml`](./docker-compose.yml) | Docker 持久化卷 `/app/data` | 一键守护运行、内置健康检查、国内直连免跨境延迟 |
| **海外 / 多设备随时在线（免费全功能）** | Cloudflare Workers（D1 + 私有 R2 + KV） | Cloudflare 全球边缘加密存储 | 免服务器运维，原生支持多书图库与 WAF 盾（大陆直连晚高峰可能受跨境网络波动影响） |
| **需要 Notion 双写同步** | 任意云端方案 + 页面内连 Notion | D1 / KV + Notion 数据库 | 随时连接，Token `AES-256-GCM` 加密保存 |

---

## 一、本地快速启动

本地要求 **Node.js >= 20**（无需 `npm install`，可通过 `PORT`、`HOST`、`DATA_DIR` 覆盖监听端口与数据目录）：

```powershell
cd card-workshop
node server.mjs
```

启动后访问：
- **纯净空库（准备自己填卡）**：http://127.0.0.1:4173/
- **隔离演示沙盒（体验排章/矩阵/图谱）**：http://127.0.0.1:4173/?demo=1

---

## 二、安全机制与页面内改密说明（Fail-Closed）

- **纯本地且未配置口令 / `NOTION_TOKEN`**：允许免口令预览或本地编辑；运行 `node server.mjs` 时卡片、多书目、词典与外观会自动持久化到已 gitignore 的 `data/.workshop-workspace.local.json`，上传的封面/立绘/插画自动存入 `data/media/`，同时也支持导出 `data/sync-patches/patch-*.json`。
- **公网域名部署 或 已配置 `NOTION_TOKEN`**：强制要求配置访问口令（初始口令可通过环境变量 `WORKSHOP_PASSWORD` 注入）。若漏配口令，所有数据接口会自动返回 `503` 锁定，杜绝私人设定与 Notion Token 暴露。
- **纵深安全加固（v1.2.1 – v2.0.0）**：
  - **强制 HTTPS 与安全头**：公网明文 HTTP GET/HEAD 请求自动 `301` 跳转至 HTTPS，非 HTTPS 写接口拒绝为 `403`；Worker 响应与 [`public/_headers`](./public/_headers) 统一输出 `Strict-Transport-Security`、`Content-Security-Policy`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 与 `Permissions-Policy`。
  - **防跨站 CSRF 与 Cookie 隔离**：写接口强校验同源 `Origin` / `Sec-Fetch-Site` / `Referer`（阻止同根域兄弟子域发起跨站写操作）；HTTPS 下会话 Cookie 使用 `__Host-` 前缀与 `SameSite=Strict`。
  - **私有 R2 媒体防护**：所有上传图片必须通过魔数校验（仅放行 `PNG` / `JPEG` / `WebP` / `GIF`，拒绝 SVG/HTML），私有 R2 桶关闭公开访问 `r2.dev` 域名，读写均强制经过鉴权 `/api/media/*` 路由（未登录恒返 `401`），读取返回 `sandbox` CSP 与 `nosniff`。
  - **防爆破限流与边缘 WAF 建议**：登录与改密校验连续失败 5 次触发 15 分钟 IP 限流（`429 Retry-After`，KV + 内存双层记录）；公网建议按主机名配置仅针对工坊子域的 Cloudflare WAF 自定义规则（拦截 `.php` / `.env` / `.git` / `wp-*` 等扫描路径）以及 `POST /api/auth/login` 边缘限速（避免开启影响同区其它监控子域的全区 Bot Fight Mode）。
- **Cloudflare D1 + KV 云端工作区同步与无损平滑迁移**：
  - 当 Worker 绑定 **`WORKSHOP_DB`（D1）** 时，工坊会按书目行存储（`workshop_projects` 与 `workshop_meta`），每条书目经 **AES-256-GCM 静态加密** 后落盘，突破单 KV 值容量限制；
  - 首次从旧版 KV-only 升级后读写 `/api/workspace`，后端自动将 **`WORKSHOP_KV`** 中的历史 `workshop:workspace:v1` 无损迁移进 D1，且保留 KV 中的原始备份不删除；
  - **`WORKSHOP_KV`** 继续持久保存 `workshop:runtime-config:v1`（PBKDF2 口令哈希与 AES-256-GCM 加密的 Notion 凭据）与防爆破计数器。
  - 若浏览器本地已有未同步草稿，首次登录也会自动无损合并/上传到云端。
- **页面内随时更改口令**：
  - 登录后点击侧栏左下角「**设置 → 账户与集成 → 账户与口令**」，即可输入当前口令并更改为你自己的新口令，或使用自带的**随机强口令生成器**（20 位高熵密码）。
  - Cloudflare 端需为 Worker / Pages 绑定名为 **`WORKSHOP_KV`** 的 KV Namespace；新口令经 `PBKDF2-SHA256` 单向哈希写入 KV，旧口令与旧设备 Cookie 会立即失效，当前浏览器会话自动无感续签。
  - 本地运行 `node server.mjs` 时，运行时配置保存在已 gitignore 的 `data/.workshop-config.local.json` 中，工作区数据保存在 `data/.workshop-workspace.local.json` 中。

---

## 三、Notion 授权与页面内手动连接

你不再需要每次修改数据库 ID 都去平台重设环境变量——既可通过平台环境变量预设，也可直接在工坊页面内配置：

1. 打开 [Notion Integrations](https://www.notion.so/profile/integrations) 创建一个 **Internal Integration**，获取 `NOTION_TOKEN`（勾选读取、更新、插入内容权限）。
2. 在你的 Notion 中打开「卡片工坊」总台页 → 右上角 `···` → **Connections** → 关联刚才创建的 Integration（底下的 7 个数据库会自动继承权限）。
3. 登录后打开工坊左下角「**设置 → 账户与集成 → 连接 Notion**」：
   - 填入 Integration Token，并将 7 个数据库对应的页面链接（或 32 位 UUID）粘贴到对应输入框；
   - 点击 **「测试连接」** 实时查看工作区名与 7 个数据库的访问校验结果（`✓` / `✗`）；
   - 点击 **「保存并启用 Notion」** 后，Token 经 `AES-256-GCM` 加密保存至 `WORKSHOP_KV`（或本地服务端），立即生效并拉取云端数据。

---

## 四、云端部署方法

将 `card-workshop/` 推送到 Git 仓库（如果它是主仓库的子目录，在平台中把 **Root Directory** 设为 `card-workshop`）。**无需配置 Build Command**。

### 1. Cloudflare Workers + Static Assets + D1 + R2（推荐，v2.0.0 完整体验）
1. **KV Namespace**：创建一个 KV Namespace（例如 `novel-card-workshop-kv`），绑定变量名 **`WORKSHOP_KV`**。
2. **D1 Database**：创建一个 D1 数据库（例如 `novel-card-workshop-db`），绑定变量名 **`WORKSHOP_DB`**（所需表 `workshop_meta` / `workshop_projects` / `workshop_media` 会在首次请求时自动建表初始化）。
3. **私有 R2 Bucket**：在 Cloudflare Dashboard 开通 R2 后创建一个私有存储桶（例如 `novel-card-workshop-media`），**保持关闭 `r2.dev` 公开访问**，绑定变量名 **`WORKSHOP_R2`**。
4. **配置绑定**：在部署时（或参考 [`wrangler.jsonc`](./wrangler.jsonc) 中的注释占位块，勿将真实 Account/KV/D1 UUID 提交到公开仓库）填好 `kv_namespaces`、`d1_databases` 与 `r2_buckets`。
5. **设置 Secrets**：注入 `WORKSHOP_PASSWORD`（建议 20 位以上随机强口令）与 `SESSION_SECRET`（建议 32 字节以上随机 Hex）。
6. **部署与自定义域名**：运行 `npx wrangler deploy`（禁用 `workers_dev` 与 `preview_urls`），并绑定自定义域名（例如 `novel.你的域名.com`），再按需添加针对该主机名的免费 WAF 自定义规则与登录接口限速规则。

### 2. Cloudflare Pages
- **Build command**：留空
- **Build output directory**：`public`
- 平台会自动识别 [`functions/api/[[path]].js`](./functions/api/%5B%5Bpath%5D%5D.js)。
- 在 **Settings → Environment variables** 填入 `WORKSHOP_PASSWORD` 与 `SESSION_SECRET`（Production 与 Preview 都填），并在 **Settings → Bindings** 绑定 KV **`WORKSHOP_KV`**、D1 **`WORKSHOP_DB`** 与 R2 **`WORKSHOP_R2`**（其中后两项可选，不绑时自动降级为 KV 兜底），重新部署即可。

### 3. Vercel
- **Framework Preset**：`Other`
- **Build Command**：留空
- **Output Directory**：`public`（已在 [`vercel.json`](./vercel.json) 中预设）
- 在 **Settings → Environment Variables** 填入 `.env.example` 中的变量，点击 Deploy。

### 4. Netlify
- **Base directory**：`card-workshop`（若是子目录部署）
- **Build command**：留空
- **Publish directory**：`public`（已在 [`netlify.toml`](./netlify.toml) 中预设）
- 在 **Site configuration → Environment variables** 填入所有变量后触发部署。

### 5. Docker Compose（NAS / VPS 自托管，内置健康检查）
项目已内置 [`docker-compose.yml`](./docker-compose.yml)（默认启用 `HOST=0.0.0.0`、`DATA_DIR=/app/data` 持久化卷与每 30 秒自动检测 `/api/health` 的原生 `healthcheck`）：

```bash
cp .env.example .env
# 在 .env 中至少填入 WORKSHOP_PASSWORD 与 SESSION_SECRET
docker compose up -d
```

如需升级代码，拉取新版后执行 `docker compose restart`，`/app/data` 卷中的书目、词典与图片文件均会自动保留。

---

## 五、手动与自动更新指南（本地 / Docker / Cloudflare）

自 **`v2.2.0`** 起，工坊在左下角「**设置 → 版本与更新**」内置跨环境更新中心，后台定期对比 GitHub Releases 最新正式版本并在发现新版时于「设置」旁点亮提醒圆点。

### 1. 本机 / 自建服务器（Git 克隆部署）
- **网页端手动更新**：打开「设置 → 版本与更新」，点击 **「立即拉取更新并重启」**；服务端会自动把 `data/` 数据备份至 `data/backups/pre-update-*`、拉取最新代码并跑通全套 `npm test`（若失败自动回滚），确认无误后自动平滑重启。
- **网页端定时自动更新**：默认关闭；可在设置中打开 **「开启后台定时自动更新」** 并选择 `6 小时 / 12 小时 / 24 小时 / 每周` 周期。若希望在公网服务器锁定禁止网页端自更新，可设置环境变量 `DISABLE_SELF_UPDATE=1`。
- **命令行更新**：也可在仓库目录运行 `npm run update`（或 `npm run update -- --check` 仅检查）。

### 2. Docker Compose（NAS / VPS）
- 数据通过独立卷持久化于 `/app/data`，代码镜像或挂载源码互不干扰。
- **通过源码目录挂载升级**：直接执行 `git pull && docker compose up -d --build`；若容器中带有 `.git` 且挂载了仓库，网页端拉取通过测试后容器以退出码 `0` 结束并由 `restart: unless-stopped` 自动拉起。

### 3. Cloudflare Workers 自动与手动拉取 GitHub 更新
由于公开仓库中的 `wrangler.jsonc` 不含你的私有账号与 KV / D1 / R2 ID，直接让 Cloudflare 运行默认 `wrangler deploy` 会清空后台已绑定的存储。请使用内置的构建合成脚本 `scripts/cf-deploy.mjs` 实现**零泄漏全自动持续部署**：

1. **开启 Push 自动更新（Workers Builds）**：
   - 登录 Cloudflare Dashboard → 进入你的 Worker → **Settings → Builds** → 点击 **Connect** 关联你的 GitHub 仓库与 `main` 分支。
   - **Deploy command** 设为：`node scripts/cf-deploy.mjs`（构建目录留空或指向子目录）。
   - 在 **Build variables（建议对敏感 ID 启用 Encrypt）** 中配置：
     - `CF_ACCOUNT_ID`：你的 Cloudflare Account ID
     - `CF_KV_ID`：`WORKSHOP_KV` 命名空间 ID
     - `CF_D1_ID`：`WORKSHOP_DB` 数据库 UUID（以及可选 `CF_D1_NAME`）
     - `CF_R2_BUCKET`：`WORKSHOP_R2` 私有存储桶名称
     - `CF_CUSTOM_DOMAIN`：你的自定义域名（如 `novel.example.com`）
   - 此后每次 `git push` 或 Fork 同步，Cloudflare 都会在边缘构建机自动合成完整绑定、保留已有 Secrets（`--keep-vars`）并部署上线。
2. **页面内一键手动触发**：
   - 在同一个 **Settings → Builds** 页面新增一条 **Deploy Hook**，将生成的 URL（仅允许 `https://api.cloudflare.com/...`）粘贴进工坊「**设置 → 版本与更新**」，由工坊用 `AES-256-GCM` 加密保存后，随时点击 **「立即触发 Cloudflare 更新」** 即可远程通知 CF 重拉构建。

> 注：Vercel / Netlify 无服务器函数默认不含 `WORKSHOP_KV` 绑定，因此推荐直接在环境变量配置 Notion 或优先选用 **Cloudflare Workers / Pages + KV** 或 **Docker Compose**。

---

## 六、连接 AI Agent（远程 MCP / REST API / Stdio）

自 **`v2.6.0`** 起，卡片工坊在任意支持持久化的部署形态（本机 `node server.mjs`、Docker Compose、Cloudflare Workers / Pages + KV/D1）下内置开箱即用的 Agent 接口，**项目部署在哪里，Agent 就连接对应的域名与存储**：

- **远程 MCP（Streamable HTTP）**：`<你的部署域名>/api/mcp`（支持 `initialize`、`tools/list`、`tools/call`、`resources/list`、`resources/read`；共 14 个工具，覆盖卡片检索/增改与部/卷/章剧情编排）
- **语义化 REST API**：`<你的部署域名>/api/agent/v1/*`（含 `/cards`、`/outline`、`/chapters/:id` 及 `<你的部署域名>/api/agent/v1/openapi.json`）
- **本地 Stdio MCP 桥接**：`node scripts/mcp-stdio.mjs --url <你的部署域名>/api/mcp --token cw_ag_...`

### 签发与权限控制
1. 打开网页端左下角「**设置 → 账户与集成 → Agent 接口**」。
2. 选择绑定 **单一小说项目**（默认锁定当前活跃书目，Agent 无法越权读取或修改其他书目）或 **全部书目**，并按需设定 **仅只读 / 允许读写卡片** 与 **允许读取私有笔记** 开关。
3. 生成后的 `cw_ag_*` 令牌明文仅显示一次，服务端仅存加盐 `SHA-256` 哈希；可随时在列表卡片内即时切换权限或吊销。
