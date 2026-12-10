<div align="center">

<img src="./public/favicon.svg" width="64" height="64" alt="卡片工坊 Logo" />

# 小说卡片工坊 · Novel Card Workshop

**纸墨极简、零外部依赖的长篇小说世界观设计、角色图库与双轨排章工作台**

<sub>Zero-dependency, paper-and-ink novel worldbuilding, character media gallery &amp; dual-track plotting workbench</sub>

<p>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20-3E3A35?style=flat-square&labelColor=F1EEE8" alt="Node.js >= 20" />
  <img src="https://img.shields.io/badge/Dependencies-0%20packages-9C3F2B?style=flat-square&labelColor=F1EEE8" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/Tests-110%20passing-2F7D57?style=flat-square&labelColor=F1EEE8" alt="110 Tests Passing" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-5F5A53?style=flat-square&labelColor=F1EEE8" alt="MIT License" /></a>
  <a href="https://github.com/LORdDuk/novel-card-workshop/releases/tag/v2.7.2"><img src="https://img.shields.io/badge/Release-v2.7.2-9C3F2B?style=flat-square&labelColor=F1EEE8" alt="Release v2.7.2" /></a>
</p>

<p>
  <a href="#核心亮点">核心亮点</a> &nbsp;·&nbsp;
  <a href="#界面预览">界面预览</a> &nbsp;·&nbsp;
  <a href="#核心功能">核心功能</a> &nbsp;·&nbsp;
  <a href="#外观与设置">外观与设置</a> &nbsp;·&nbsp;
  <a href="#快速开始">快速开始</a> &nbsp;·&nbsp;
  <a href="#部署与安全">部署与安全</a>
</p>

<br />

<img src="./docs/screenshots/overview-light.png" alt="首页总览与架构诊断" width="880" />

<p><sub>首页总览（《潮汐纪事》纯虚构演示沙盒）：定稿成熟度条、7 类设定档案盘点、未闭环伏笔诊断与多维度快速入口</sub></p>

</div>

---

## 核心亮点

写长篇群像、悬疑或宏大世界观时，传统文档往往难以同时管住角色立场、时间错位和伏笔回收；**小说卡片工坊**用克制的纸墨案头设计把全套设定结构化串联起来：

- **双面立场 + 双轨排章 + 伏笔账本**：把角色「表面阵营」与「实际阵营」结构拆开、将「读者阅读拍序」与「世界真实时间锚点」解耦，并实时预警未指定回收节拍的剧情伏笔与 0 关联孤立卡片。
- **零构建、零 `npm` 依赖**：前端纯原生 ES Modules + CSS Variables，服务端基于 Node.js >= 20 / Web Standard API 编写，无需 `npm install` 或打包构建即可直接启动、二次修改或全站托管。
- **多书完全隔离 + 私有立绘/插画图库**：按书目隔离全部卡片、界域词典、避讳词库、书籍封面与专属皮肤；卡片内嵌角色立绘、卡片题图与多图插画集，客户端先经 Canvas 压缩为 **WebP** 后存入受鉴权保护的私有 R2 或本地 `data/media/`。
- **本地、Docker 与 Cloudflare 一体化 + 桌面/手机可安装 PWA**：支持本机 `node server.mjs`、`docker compose up -d`（`DATA_DIR` 卷持久化），以及 **Cloudflare Workers + D1 按书分行主库 + 私有 R2 + KV 无损迁移**；支持直接作为独立 **PWA** 添加至桌面或手机主屏幕，搭配移动端右下角悬浮**「闪念速记」**抽屉随手查设定与记灵感（离线外壳缓存绝不碰 `/api/*` 与私有设定）。

---

## 界面预览

<div align="center">
  <img src="./docs/screenshots/graph-power.png" alt="四透镜分层关系图谱与右侧检视栏" width="880" />
  <p><sub>分层关系图谱（权力与人物透镜）：点击暗桩角色自动高亮朱砂虚线绕行桥与直接关联路径</sub></p>
</div>

<br />

<div align="center">
  <img src="./docs/screenshots/global-search-dark.png" alt="炭墨夜读深色主题与全局搜索（Ctrl+K）" width="880" />
  <p><sub>炭墨夜读深色主题 + 全局跨库检索（<code>Ctrl+K</code>）：高亮命中跨 7 类设定卡的标题与正文</sub></p>
</div>

<br />

<div align="center">
  <img src="./docs/screenshots/appearance-modal.png" alt="统一设置弹窗：外观与字体页签" width="430" />
  &nbsp;
  <img src="./docs/screenshots/settings-autosync.png" alt="统一设置弹窗：自动同步与保存频率页签" width="430" />
  <p><sub>统一「设置」中心（左：9 款主题与字体独立作用域预览｜右：自动同步开关、实时预设、定时间隔与自定义时间）</sub></p>
</div>

---

## 核心功能

### 1. 七类设定卡与全页双栏档案

每张卡片采用左栏深度设定正文、右栏结构化属性与跨卡反引的双栏布局，支持内联新建词典选项、自定义避讳词实时检测，以及一键切换「**显示 / 隐藏私有笔记**」（截屏分享时不剧透设定）：

| 卡片维度 | 核心字段与创作用途 |
| :--- | :--- |
| **角色** | 公开身份、欲望与恐惧、认知盲区、表面/实际双面阵营与私有剧透刻度 |
| **阵营** | 核心诉求、天然冲突方向、群体信息掌握概览与活跃界域 |
| **势力** | 表面形象、暗地议程、掌握资源、据点地域与所属阵营 |
| **地域与地图** | 界域层级、环境进入门槛（限制谁能到场）与叙事功能 |
| **器物与规则** | 表层现象、使用代价与边界（不受死板数值等级约束） |
| **章节与节拍** | 可拖拽重排的叙事拍序、世界内时间锚点、目标-冲突-结果、章末钩子与信息差变化 |
| **伏笔与待定** | 埋设节拍、回收节拍、闭环状态流转与阻塞等级（`P0` / 宏观 / 卷级 / 章级） |

### 2. 四大结构工作台与创作安全网

| 模块 / 功能 | 说明 |
| :--- | :--- |
| **分层关系图谱** | 「权力与人物」采用**零飞线双栏阵营名录 + 颜色共鸣**（空壳阵营自动收纳于顶部轻条、角色整行显示完整姓名、右栏按真实阵营汇总暗桩去向）；其余透镜支持**1/2 跳单卡透视**、**静默绕行平滑弧**、长列紧凑模式以及多维切片过滤 |
| **双轨排章板** | 按叙述拍序拖拽或使用键盘重排章节节拍（自动重算 `10, 20, 30…`），对照世界真实时间线核查信息差 |
| **势力 × 阵营矩阵** | 按阵营纵览旗下组织，对比公开议程与暗地布局，并标出潜伏于他处的双面人物 |
| **伏笔雷达** | 按 `待拍板 / 暂定方向 / 已埋设待回收 / 已确认闭合` 分列管理，红色预警尚未绑定回收节拍的伏笔 |
| **全局检索（`Ctrl+K`）** | 瞬间跨全部 7 类设定卡搜索标题与正文，支持键盘 `↑ / ↓ / Enter` 直达目标档案 |
| **引用保护与级联删除** | 删除阵营、势力、地域、角色或节拍时自动检出所有反向引用卡片，支持一键清理关联防悬空 |
| **15 步误删撤销（`Ctrl+Z`）** | 删除卡片后底部弹出「撤销」浮条，或按 `Ctrl+Z` 一键还原卡片本体及引用关系 |
| **多标签页冲突提醒** | 同一浏览器开启多个工坊标签页切换写盘时，顶部即时弹出横幅提醒载入最新改动 |

### 3. 多书书架、角色立绘与插画图集

- **全部项目书架 & 书籍封面**：切换、创建或导入多部小说，支持为每本书上传专属**书籍封面**或单字印章，各书目完全隔离互不串库。
- **角色立绘、卡片题图与多图插画集**：每张卡片均可上传主形象照与多张带图注参考图集；前端压缩为高清 **WebP** 后上传，点击即可全屏 **Lightbox** 大图浏览，删书或删卡时自动同步清理孤立媒体文件。
- **纯净空库起笔 + 演示沙盒**：默认真实本地库从 **0 张卡片**开始；随时可通过 `/?demo=1` 体验纯内存运行的虚构示例《潮汐纪事》（28 张演示卡），也可通过 [`examples/sample-tide-chronicle.json`](./examples/sample-tide-chronicle.json) 一键导入改写。

### 4. 可安装桌面 / 手机 PWA 与移动端闪念速记

- **一键添加到桌面 / 主屏幕**：内置标准 PWA 清单（`site.webmanifest`）与 `192×192` / `512×512` / Maskable 安全区图标；桌面 Chrome / Edge（或在「设置 → 版本与更新」面板点击按钮）及手机端可安装为无地址栏独立应用，并支持长按图标呼出 **闪念速记**、**搜索卡片**、**全部项目** 快捷方式。
- **零隐私泄露的离线外壳**：[`public/sw.js`](./public/sw.js) 仅对同源静态页面与前端代码实施 **Network-First（联网优先拉新，离线自动兜底）**，严格绕过并永不缓存任何 `/api/*` 与私有媒体；断网时仍可翻看本机缓存卡片并速记草稿，联网自动续传。
- **移动端搜索与悬浮速记抽屉**：窄屏顶栏内置一键搜索按钮，右下角常驻朱砂纸墨悬浮 **「速记」** 按钮（桌面端按 `Alt + N` 或访问 `?quick=1` 直达），支持 7 类卡片胶囊切换、避讳词柔和预警、「保存并继续记」连记与一键跳转编辑详情。

### 5. 项目级 AI Agent 连接（远程 MCP + 语义级 REST API + Stdio）

- **部署自适应双协议接入**：无需额外服务，在「**设置 → 账户与集成 → Agent 接口**」按当前部署域名直接生成项目级 `cw_ag_*` 令牌；既可接入 **Antigravity / Claude / Cursor / OpenClaw** 等原生远程 **MCP**（`POST /api/mcp`），也可导入 `OpenAPI 3.1` 到 **Dify / Coze / n8n / 脚本**调用语义化 REST API（`/api/agent/v1/*`），或运行 `node scripts/mcp-stdio.mjs` 作为本地 stdio 桥接。
- **项目隔离与动态权限开关**：令牌可绑定单个小说项目（严禁跨书访问）或全部书目；支持在线切换 **仅只读 / 允许读写卡片** 与 **允许读取私有剧透笔记（`privateScale`）** 开关，随时停用或吊销。

---

## 外观与设置

在侧栏左下角点击「**设置**」即可在一个弹窗内统一切换五大功能设置页签：

| 设置分类 | 内置能力 |
| :--- | :--- |
| **词典与规则** | 维护当前书目名称（自动包裹单一 `《》`）、界域/卷次/世界线词典与避用词提醒清单 |
| **外观与字体** | 支持「全局通用」与「仅当前书目」独立换肤：**9 款 WCAG AA 对比度达标配色**（生宣朱砂 / 羊皮旧卷 / 豆沙护眼 / 霜雪青灰 / 蔷薇晨雾 / 炭墨夜读 / 暮林深翠 / 极夜深蓝 / 暮色松烟）、**5 种纯 CSS 底纹**、**6 套写作字体**（Google 基础字体与扩展字体均采用非阻塞按需异步加载）与 **3 档字号** |
| **账户与集成** | 管理 **Agent 接口**（按项目签发 `cw_ag_*` Bearer Token，一键复制 MCP / REST / Stdio 与 OpenAPI 规范，自由切换只读/读写与私有笔记开关）、修改访问口令（`PBKDF2-SHA256` 单向哈希 + 一键生成 20 位强口令），或直连 Notion Integration Token 与 7 个数据库（`AES-256-GCM` 加密保存） |
| **自动同步** | 随时开关自动保存/同步；提供 **修改后立即保存（实时）**、`30s`、`1min`、`5min`、`15min`、`30min`、`1h` 预设与 **5 秒 – 24 小时手动自定义间隔**；本地与 Docker 部署默认自动开启「修改后立即保存」，Cloudflare 云端默认 **`30min`**（减少免费额度请求消耗，D1 用户可按需切为更短或实时） |
| **版本与更新** | 自动对比 GitHub Releases 并在侧栏「设置」旁提示新版本；显示 PWA 独立应用安装入口与离线外壳缓存清理；支持**本地 / Docker 备份 → 拉取 → 全套测试校验 → 失败自动回滚 → 平滑重启**与定时自动更新开关，以及加密保存 **Cloudflare Deploy Hook** 手动触发云端重建（或配合 `node scripts/cf-deploy.mjs` 实现 Cloudflare Workers Builds 自动拉取部署） |

---

## 快速开始

### 环境要求

- **Node.js >= 20**（无需运行 `npm install`）或 **Docker Compose**

### 1. 本机直接启动

```bash
git clone https://github.com/LORdDuk/novel-card-workshop.git
cd novel-card-workshop

# 或从 Releases 下载解压 novel-card-workshop-v2.7.2.zip 后进入目录
node server.mjs
```

启动后在浏览器访问：
- **纯净空库入口**：http://127.0.0.1:4173/
- **虚构示例沙盒（《潮汐纪事》）**：http://127.0.0.1:4173/?demo=1

> 本机运行会自动启用「本地自动保存（修改后立即写入）」，文本数据保存至 `data/.workshop-workspace.local.json`，上传图片保存至 `data/media/`（支持通过环境变量 `DATA_DIR` / `HOST` / `PORT` 自定义）。

### 2. Docker Compose 一键自托管（NAS / VPS）

```bash
cp .env.example .env
# 在 .env 中至少设置 WORKSHOP_PASSWORD 与 SESSION_SECRET
docker compose up -d
```

### 3. 运行自动化测试

```bash
npm test
# 等价于 node --test test/*.test.mjs（共 18 个套件、110 项断言）
```

---

## 部署与安全

项目提供开箱即用的多平台零构建适配器，完整分步教程见 [`DEPLOY.md`](./DEPLOY.md)：

| 运行环境 | 适配文件 | 存储与特性说明 |
| :--- | :--- | :--- |
| **本机桌面（零延迟）** | [`server.mjs`](./server.mjs) | `node server.mjs`，默认即时自动保存至本地 `DATA_DIR` |
| **Docker Compose（国内直连 / 自托管推荐）** | [`docker-compose.yml`](./docker-compose.yml) | 一键挂载 `/app/data` 持久化卷守护运行（内置 `/api/health` 健康检查），国内访问免跨境延迟 |
| **Cloudflare Workers（海外 / 代理多端推荐）** | [`worker.mjs`](./worker.mjs) · [`wrangler.jsonc`](./wrangler.jsonc) | Static Assets + `WORKSHOP_DB`(D1 按书差异加密主库) + `WORKSHOP_R2`(私有图库，带 10GB 用量统计) + `WORKSHOP_KV` |
| **Cloudflare Pages** | [`functions/api/[[path]].js`](./functions/api/%5B%5Bpath%5D%5D.js) | 输出目录 `public`，支持绑定 `WORKSHOP_KV` / `WORKSHOP_DB` / `WORKSHOP_R2` |
| **Vercel** | [`vercel.json`](./vercel.json) · [`api/[...route].mjs`](./api/%5B...route%5D.mjs) | 静态目录 `public`，无 Build Command，已内置安全响应头 |
| **Netlify** | [`netlify.toml`](./netlify.toml) · [`netlify/functions/api.mjs`](./netlify/functions/api.mjs) | 发布目录 `public`，零构建即部署 |

### 默认纵深安全保障（详见 [`SECURITY.md`](./SECURITY.md)）
- **Fail-Closed 守卫与静态加密**：公网环境或启用 Notion 时强制要求访问口令（漏配自动 `503` 锁定）；D1、KV 工作区与 Notion Token 均经 **AES-256-GCM** 静态加密落盘。
- **私有 R2 媒体保护**：R2 存储桶默认关闭 `r2.dev` 公开域，上传严格校验二进制魔数（拒绝 SVG/HTML 等可执行类型），读取必须持有有效会话 Cookie（未登录 `/api/media/*` 恒返 `401`）并附加 `sandbox` CSP。
- **传输、CSRF 与防爆破加固**：公网自动 HTTP → HTTPS `301`、输出全套安全响应头（`HSTS` / `CSP` / `X-Frame-Options: DENY` / `Referrer-Policy: no-referrer`）、HTTPS 下会话 Cookie 使用 `__Host-` + `SameSite=Strict`、写接口严格校同源 `Origin` / `Sec-Fetch-Site`、登录与改密接口内置 IP 级滑动窗口限流（建议公网配合针对工作台子域的 Cloudflare WAF 自定义规则拦截探针）。

---

## 开源协议与社区文档

- 基于 [MIT License](./LICENSE) 开源，欢迎按个人写作习惯自由修改、扩展词典模板或自托管使用。
- [`DEPLOY.md`](./DEPLOY.md) · [`CHANGELOG.md`](./CHANGELOG.md) · [`SECURITY.md`](./SECURITY.md) · [`CONTRIBUTING.md`](./CONTRIBUTING.md)
