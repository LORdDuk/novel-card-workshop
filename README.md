<div align="center">

<img src="./public/favicon.svg" width="64" height="64" alt="卡片工坊 Logo" />

# 小说卡片工坊 · Novel Card Workshop

**纸墨极简、零外部依赖的长篇小说世界观设计与双轨排章工作台**

<sub>Zero-dependency, paper-and-ink novel worldbuilding, multi-book management &amp; dual-track plotting workbench</sub>

<p>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20-3E3A35?style=flat-square&labelColor=F1EEE8" alt="Node.js >= 20" />
  <img src="https://img.shields.io/badge/Dependencies-0%20packages-9C3F2B?style=flat-square&labelColor=F1EEE8" alt="Zero Dependencies" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-5F5A53?style=flat-square&labelColor=F1EEE8" alt="MIT License" /></a>
  <a href="https://github.com/LORdDuk/novel-card-workshop/releases/tag/v2.1.1"><img src="https://img.shields.io/badge/Release-v2.1.1-9C3F2B?style=flat-square&labelColor=F1EEE8" alt="Release v2.1.1" /></a>
</p>

<p>
  <a href="#界面预览">界面预览</a> &nbsp;·&nbsp;
  <a href="#核心功能">核心功能</a> &nbsp;·&nbsp;
  <a href="#外观与字体">外观与字体</a> &nbsp;·&nbsp;
  <a href="#快速开始">快速开始</a> &nbsp;·&nbsp;
  <a href="#部署指南">部署指南</a>
</p>

<br />

<img src="./docs/screenshots/overview-light.png" alt="首页总览与架构诊断" width="880" />

<p><sub>首页总览：定稿成熟度分布、7 类设定档案盘点与结构缺口自动诊断（内置纯虚构演示沙盒《潮汐纪事》）</sub></p>

</div>

---

## 为什么做这个工具

写长篇群像或悬疑题材时，传统文档和大纲工具常常卡在三个痛点上：

- **人物「明面身份」与「真实立场」混为一谈** —— 内鬼与暗桩改一处容易全篇穿帮；工坊将**表面阵营**与**实际阵营**结构化拆开，并在矩阵与图谱里自动高亮。
- **「写给读者看的顺序」与「世界真实时间线」打架** —— 倒叙、插叙与多重视角一旦增多极难维护；双轨排章板将可拖拽的**叙事拍序**与**世界内时间锚点**解耦。
- **伏笔挖坑易、连载后期回收难** —— 不依赖黑盒 AI 猜正文，直接通过「埋设节拍 ↔ 回收节拍」硬核账本实时标出未闭环的悬念与 0 关联孤立卡片。

同时，整个项目坚持 **零构建步骤、零第三方 `npm` 依赖（无 `node_modules`）、纸墨克制审美**，打开即可专注创作。

---

## 核心功能

### 1. 七类高弹性设定卡片 + 全页双栏档案

每张设定卡采用左栏深度陈述、右栏结构化元数据与跨卡关联的双栏排版，支持内联新建词典选项、自定义避讳词实时检测，以及一键切换「**显示 / 隐藏私有笔记**」（便于截图分享公开设定而不泄露剧透）；并内置 **全局跨库检索（`Ctrl+K`）**、**引用保护与级联删除** 以及 **15 步误删撤销（`Ctrl+Z` /「撤销」浮条）**：

| 卡片维度 | 核心字段与创作用途 |
| :--- | :--- |
| **角色** | 公开身份、欲望与恐惧、认知盲区、表面/实际双面阵营与私有剧透刻度 |
| **阵营** | 核心诉求、天然冲突方向、群体信息掌握概览与活跃界域 |
| **势力** | 表面形象、暗地议程、掌握资源、据点地域与所属阵营 |
| **地域与地图** | 界域层级、环境进入门槛（限制谁能到场）与叙事功能 |
| **器物与规则** | 表层现象、使用代价与边界（不受死板数值等级约束） |
| **章节与节拍** | 可拖拽重排的叙事拍序、世界内时间锚点、目标-冲突-结果、章末钩子与信息差变化 |
| **伏笔与待定** | 埋设节拍、回收节拍、闭环状态流转与阻塞等级（`P0` / 宏观 / 卷级 / 章级） |

---

### 2. 四大结构工作台

<div align="center">
  <img src="./docs/screenshots/graph-power.png" alt="四透镜分层关系图谱与右侧检视栏" width="880" />
  <p><sub>分层关系图谱（权力与人物透镜）：点击暗桩角色高亮朱砂绕行桥并展开右侧关联检视栏</sub></p>
</div>

| 工作台视图 | 解决的创作问题 |
| :--- | :--- |
| **分层关系图谱** | 提供「权力与人物 / 人物与舞台 / 剧情与伏笔 / 单卡透视」四重分层视角；静止时隐藏连线标签降噪，悬停/点击只显现当前路径 |
| **双轨排章板** | 按叙述拍序拖拽或使用键盘重排章节节拍（自动重算 `10, 20, 30…`），并对照世界真实时间线校验信息差 |
| **势力 × 阵营矩阵** | 按阵营纵览旗下组织，对比公开议程与暗地布局，并标出潜伏于他处的双面人物 |
| **伏笔雷达** | 按 `待拍板 / 暂定方向 / 已埋设待回收 / 已确认闭合` 自动分组，红色预警未绑定回收节拍的剧情伏笔 |

---

### 3. 多书并行、角色立绘与插画图集（D1 + 私有 R2）

- **全部项目书架 & 书籍封面**：在「全部项目」中统一切换、创建或导入多部小说，支持上传专属**书籍封面**；每部作品拥有完全独立的卡片库、界域词典、避讳词库与单字印章，互不串库；侧栏「卡片」与「视图」默认收纳，点击随时展开。
- **人物画像、卡片题图与多图插画集**：每张卡片均可上传**角色立绘 / 题图**与带图注的**参考插画图集**，客户端先经 Canvas 无损压缩为高清 **WebP** 后上传至受鉴权保护的私有 R2（或本地 `data/media/`），点击任意图片可进入全屏 **Lightbox** 大图浏览。
- **纯净空库起笔 + 虚构体验沙盒**：默认本地库为 **0 张预设卡片**的纯净白纸；随时可通过 `/?demo=1` 或「全部项目」载入内置虚构示例《潮汐纪事》（28 张演示卡，纯内存运行不污染真实书目）。
- **整本备份与导入**：支持将任意书目导出为标准化 JSON 备份包，或一键导入仓库附带的示例 [`examples/sample-tide-chronicle.json`](./examples/sample-tide-chronicle.json)。
- **多标签页冲突提醒**：同一浏览器开启多个工坊标签页切换写盘时，顶部即时弹出横幅提醒刷新，防止误覆盖最新草稿。

---

## 外观与字体

<div align="center">
  <img src="./docs/screenshots/appearance-modal.png" alt="外观与字体设置面板" width="760" />
  <p><sub>支持「全局通用」与「仅当前书目」双重作用域，切换书目时自动切换对应的配色、底纹与字体</sub></p>
</div>

| 定制维度 | 内置精选预设（全套零图片 / 按需懒加载 / 离线安全回退） |
| :--- | :--- |
| **9 款护眼配色** | **浅色 5 款**：生宣朱砂、羊皮旧卷（Sepia）、豆沙护眼、霜雪青灰（Nord）、蔷薇晨雾（Rosé Pine）<br />**深色 4 款**：炭墨夜读、暮林深翠（Everforest）、极夜深蓝（Nord Polar）、暮色松烟（Rosé Moon） |
| **5 种纯 CSS 底纹** | 素面纯色、细腻宣纸纹、建筑点阵、稿纸方格、横线信笺 |
| **6 套写作字体** | 思源书卷、霞鹜文楷（按需加载）、全宋出版、古籍仿宋（按需加载）、手稿楷体、极简无衬线 |
| **3 档阅读字号** | 紧凑 `13px` / 标准 `14px` / 舒适大字 `15.5px` |

---

## 数据同步与安全（Cloudflare D1 + 私有 R2 + KV + 边缘 WAF）

- **Cloudflare D1 多书云端存储与 KV 无损自动迁移（v2.0.0）**：绑定 `WORKSHOP_DB`（D1）与 `WORKSHOP_KV` 后，各书目按行拆分保存至 D1（`workshop_projects`），每条书目拥有独立 2 MB 容量上限，彻底突破单 KV 值限制；历史 `WORKSHOP_KV` 加密数据在首次读写时自动无损迁移至 D1 并保留原 KV 备份，多设备并发仍保留修订号乐观锁冲突拦截。
- **私有 Cloudflare R2 媒体存储**：绑定 `WORKSHOP_R2` 后，书籍封面、角色立绘、题图与补充插画统一存放在**关闭公开 `r2.dev` 域**的私有桶中；服务端强制校验二进制魔数（拒绝 SVG/HTML 等可执行类型）并对 `/api/media/:id` 输出全套安全头与沙盒 CSP，删书或删卡时自动同步清理孤立 R2 对象。
- **纯本地与离线创作兼容**：本地运行 `node server.mjs` 时自动持久化到已 gitignore 的 `data/.workshop-workspace.local.json` 与 `data/media/`；纯静态未配置云端存储时自动回退至浏览器本地保存，并支持导出 Field-level Diff 变更清单与 JSON 备份。
- **可配置云端/本地自动同步（`设置 → 自动同步`）**：统一收纳「词典与规则 / 外观与字体 / 账户与集成 / 自动同步」于侧栏左下角「**设置**」面板；支持随时开关自动同步、一键选用 **修改后立即保存（实时）** / `30s` / `1min` / `5min` / `15min` / `30min` / `1h` 预设，或手动自定义 5 秒 – 24 小时同步间隔（本地 `node server.mjs` / Docker 部署自动默认开启「修改后立即保存」并自适应本地文案，Cloudflare 云端默认 `30s`）。
- **页面内手动连接 Notion**：在侧栏左下角打开「**设置 → 账户与集成 → 连接 Notion**」，输入 Integration Token 并粘贴 7 个数据库 ID 或完整 Notion 链接（自动提取 UUID），可逐库实时「测试连接」检查授权状态并保存启用；密钥经 `AES-256-GCM` 加密持久化，接口绝不向前端回传明文 Token。
- **纵深传输、存储与边缘 WAF 加固**：
  - 配合针对工坊主机的免费 Cloudflare WAF 自定义规则拦截 `.php` / `.env` / `.git` / `wp-*` 等常见扫描探针，并在边缘为 `POST /api/auth/login` 配置速率限制；
  - 公网访问自动强制 HTTP → HTTPS `301` 重定向并附加 `HSTS`、`Content-Security-Policy`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 等安全响应头；
  - D1 / KV 工作区全量内容均经 `AES-256-GCM` 静态加密后落盘（密钥与口令/会话独立域隔离派生）；
  - 会话 Cookie 启用 HTTPS 下的 `__Host-` 前缀与 `SameSite=Strict`，写接口强校验同源 `Origin` / `Sec-Fetch-Site` 防跨站与子域 CSRF；
  - 登录与改密接口内置 IP 级滑动窗口防爆破限流（15 分钟 5 次失败触发 `429`），未登录 `/api/health` 与 `/api/auth/me` 仅返回最小化探测状态，未登录请求 `/api/media/*` 恒返 `401`；
  - 退出登录时同步清空本机 `ha_workshop_*` 缓存，外链跳转限制 `http://`/`https://` 白名单。
- **页面内修改登录口令**：可在「**设置 → 账户与集成 → 账户与口令**」随时更改访问口令或一键随机生成 20 位强口令；口令通过 `PBKDF2-SHA256` 单向哈希保存，改密后自动轮换会话纪元并失效其它设备上的旧 Cookie，同时保持当前浏览器免重登续签。
- **Fail-Closed 安全守卫**：一旦部署到公网域名或启用 `NOTION_TOKEN`，强制要求配置访问口令（使用 Web Crypto HMAC-SHA256 Cookie 鉴权；若漏配口令接口将自动 `503` 锁定，防止未授权读取）。

---

## 快速开始

### 环境要求

- **Node.js >= 20**（无需运行 `npm install`）

### 启动本地工坊

```bash
# 方式一：克隆仓库
git clone https://github.com/LORdDuk/novel-card-workshop.git
cd novel-card-workshop

# 或从 Releases 下载解压 novel-card-workshop-v2.1.1.zip 后进入目录
node server.mjs
```

启动后在浏览器访问：
- **纯净空库入口**：http://127.0.0.1:4173/
- **虚构示例沙盒（《潮汐纪事》）**：http://127.0.0.1:4173/?demo=1

> 想直接基于虚构示例改写，可在左侧打开「全部项目」→「导入项目 JSON」，选择 [`examples/sample-tide-chronicle.json`](./examples/sample-tide-chronicle.json)。

### 运行自动化测试

```bash
npm test
# 等价于 node --test test/*.test.mjs
```

---

## 部署指南

项目内置面向常见免费托管平台的零构建适配入口，详细步骤见 [`DEPLOY.md`](./DEPLOY.md)：

| 运行环境 | 适配文件 | 说明 |
| :--- | :--- | :--- |
| **本地桌面** | [`server.mjs`](./server.mjs) | `node server.mjs`，默认监听 `127.0.0.1:4173`（支持 `DATA_DIR` 本地持久化配置与媒体） |
| **Docker Compose** | [`docker-compose.yml`](./docker-compose.yml) | 一键部署至 NAS / VPS，挂载 `/app/data` 持久化卷 |
| **Cloudflare Workers（推荐）** | [`worker.mjs`](./worker.mjs) · [`wrangler.jsonc`](./wrangler.jsonc) | Static Assets + API Worker + `WORKSHOP_DB`(D1) + `WORKSHOP_R2`(私有 R2) + `WORKSHOP_KV` |
| **Cloudflare Pages** | [`functions/api/[[path]].js`](./functions/api/%5B%5Bpath%5D%5D.js) | 输出目录 `public`，自动挂载 `/api/*`（支持绑定 `WORKSHOP_KV` / `WORKSHOP_DB` / `WORKSHOP_R2`） |
| **Vercel** | [`vercel.json`](./vercel.json) · [`api/[...route].mjs`](./api/%5B...route%5D.mjs) | 静态目录 `public`，无 Build Command |
| **Netlify** | [`netlify.toml`](./netlify.toml) · [`netlify/functions/api.mjs`](./netlify/functions/api.mjs) | 发布目录 `public`，零构建即部署 |

---

## 开源协议与文档

- 基于 [MIT License](./LICENSE) 开源，欢迎按个人写作习惯自由修改、扩展词典模板或自托管使用（保留版权声明即可）。
- [更新日志 (`CHANGELOG.md`)](./CHANGELOG.md) · [安全政策 (`SECURITY.md`)](./SECURITY.md) · [贡献指南 (`CONTRIBUTING.md`)](./CONTRIBUTING.md)
