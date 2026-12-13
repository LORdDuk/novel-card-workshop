# 更新日志（Changelog）

本项目遵循语义化版本规范，所有核心演进与安全更新记录如下：

## v2.9.1 — 紧凑隐式侧栏交互重构与角色卡精简版（2026-12-13）
- **紧凑隐式侧栏与点击直达交互（[index.html](./public/index.html)、[app.js](./public/js/app.js)、[workshop.css](./public/styles/workshop.css)）**：
  - 将桌面端侧栏由 `232px` 收窄至 `192px`，为顶部「总览 / 全部项目 / 搜索卡片」补齐 `15×15` 极简图标，全面采用 `4px` 紧凑纵向节律并消除大断层，同时优化「卷章总览」在窄侧栏中的单行防折行展示。
  - 重构折叠模块点击逻辑：点击「卡片」「卷章剧情台」「视图」直接切入对应模块并互斥展开子项（在当前模块内再次点击仅收起/展开目录，唯一白框稳留原地不回弹；编辑卡片草稿期间点击他组仅展开不丢草稿）。
  - 将非激活悬停底纹改回柔和淡墨纹理，彻底消除鼠标滑过时的假白框干扰与双白框叠影。
- **角色卡列表轻量化（[gallery.js](./public/js/views/gallery.js)、[workshop.css](./public/styles/workshop.css)）**：
  - 取消无图角色卡左侧「首字方框」，将角色定位（如 `主角`、`核心配角`、`群像配角`）优化为标题旁的轻量定位标签 `.gallery-role-tag` 并释放整行摘要宽度；已上传立绘的角色仍保留 `3:4` 真肖像框。

## v2.9.0 — 纸墨美术与创作案头升级版（2026-12-13）
- **隐式无框侧栏（[workshop.css](./public/styles/workshop.css)、[index.html](./public/index.html)）**：
  - 侧栏「卡片」「卷章剧情台」「视图」收起且非激活态时隐藏外框、分类计数小字与展开小箭头，呈纯净纸面导航；仅点击展开或进入对应视图后，才浮现宣纸立体框体、次级计数与箭头指引。
- **创作案头首页重塑（[overview.js](./public/js/views/overview.js)、[app.js](./public/js/app.js)）**：
  - 全页以 2px 朱砂脊线的主视觉「创作案头」领衔：左侧 `3:4` 作品书封（支持真封或宣纸竖排藏书小印占位）、中部「正在编排」当前章节直达入口、右侧细线分隔「章末钩子」提示；中段采用无框细线双栏呈现「今日案头 · 最近编辑便签」与双标记「待处理事项」；底部收拢瘦身定稿进度条与七类设定档案快捷条。
- **统一卡片视觉与克制用色（[gallery.js](./public/js/views/gallery.js)、[card-detail.js](./public/js/views/card-detail.js)、[radar.js](./public/js/views/radar.js)）**：
  - 统一人物 `3:4` 肖像框（无图时呈现宣纸单字肖像铭牌）与地点/势力/规则/阵营 `16:10` 横幅比例，全卡配属柔和单字角印；将伏笔雷达去框化为高留白「伏笔账本」，朱砂色收束用于当前选中、主按钮、避讳命中与高危欠回收伏笔。
- **卷章剧情台「专注编排」与诚实「已落笔」印章（[plot-studio.js](./public/js/views/plot-studio.js)、[app.js](./public/js/app.js)）**：
  - 章节工具栏新增「专注编排」（`Esc` 一键退出），隐藏侧栏与右侧卡片池并将稿纸居中至舒适阅写宽度（`16px / 1.95` 行距）；在左侧状态栏尾部新增 `已落笔` 朱砂印章微反馈，严格在确认真实落盘/云端同步成功时亮起，保留 `v2.8.0` 全部防丢稿诚实告警。

## v2.8.0 — 数据安全、并发原子校验与防丢稿加固版（2026-12-12）
- **读取/解密失败保护与原子并发锁（[workspace-store.mjs](./lib/workspace-store.mjs)、[server.mjs](./server.mjs)、[router.mjs](./lib/router.mjs)）**：
  - 严格区分「文件/记录不存在」与「JSON 损坏 / 密钥不匹配解密失败 / 存储访问异常」：遇到损坏或解密失败明确返回 HTTP `500` 错误码（`WORKSPACE_CORRUPTED` / `WORKSPACE_DECRYPT_FAILED`）并阻断自动覆盖写入，前端展示恢复与内存备份提示条。
  - 本地文件存储新增异步互斥锁、临时文件原子重命名与 `.bak` 上一版滚动备份；Cloudflare D1 引入 `workshop_revisions` 主键约束确保同修订号并发写入仅一端成功、另一端明确返回 `409`。
  - 本地自更新前备份（[local-updater.mjs](./lib/local-updater.mjs)）同步覆盖 `.bak` 与 `media/` 图片目录。
- **跨书媒体防误删与完整迁移包（[media-store.mjs](./lib/media-store.mjs)、[projects.js](./public/js/core/projects.js)、[sync-modal.js](./public/js/components/sync-modal.js)）**：
  - 整本导出支持可选内嵌 WebP/图片二进制与清单（`version: 3` 迁移包），跨设备/跨书导入时为新书自动独立重传并重映射 `mediaId`；删书或删卡清理媒体改在云端提交后按全库存活引用校验执行，共享媒体自动过户不误删。
- **浏览器存储配额反馈、防抖绑定书目与定向撤销（[app.js](./public/js/app.js)、[store.js](./public/js/core/store.js)、[outline.js](./public/js/core/outline.js)、[outline-persist.js](./public/js/core/outline-persist.js)）**：
  - 捕获 `QuotaExceededError` 并持续提示告警，云同步与导出支持优先从内存汇总活动书目最新修改，状态栏清晰区分「编辑中 / 已存本机 / 待同步 / 同步失败 / 本机已满 / 冲突」。
  - 剧情台 360ms 防抖保存绑定原书 `projectId` 与当时快照，切书、退出与页面隐藏前强制精确落盘，杜绝跨书串写；删卡改为定向逆向恢复并纳入普通编辑撤销记录，撤销删卡不再回退之后对其他卡片的编辑。

## v2.7.2 — 侧栏模块标题双行化防换行优化（2026-12-10）
- **侧栏独立模块双行排版（[index.html](./public/index.html)、[workshop.css](./public/styles/workshop.css)、[app.js](./public/js/app.js)）**：
  - 将「卡片」「卷章剧情台」「视图」三个侧栏折叠标题块统一重构为上下双行结构：第一行仅展示图标、不换行大标题与激活圆点，第二行安静展示分类/统计小字（如 `7 类`、`1部 · 1卷 · 3章`、`4 项`），消除窄侧栏下「卷章剧情台」拆行问题。

## v2.7.1 — 卷章剧情台独立顶级模块与部/卷/章四级架构拆分（2026-12-10）
- **侧栏独立一级模块（[index.html](./public/index.html)、[app.js](./public/js/app.js)）**：
  - 将「卷章剧情台」从「视图」抽离为与「卡片」「视图」平级的独立折叠模块（「视图」恢复精简 4 项），并在侧边栏直接按 **部 → 卷 → 章** 带层级标签缩进展示，点击直达对应层级。
- **专职 4 级画布与宽敞双栏构建台（[plot-studio.js](./public/js/views/plot-studio.js)、[workshop.css](./public/styles/workshop.css)）**：
  - 新增 **卷章总览 / 单部视图 / 单卷视图 / 单章构建台** 四级专属视图；单章编辑模式释放左侧栏宽度，采用更宽敞的「本章卡槽与分场剧情 + 右侧卡片池」双栏布局。

## v2.7.0 — 卷章剧情台（部 → 卷 → 章目录树 + 分场景剧情编排台 + Agent 卷章扩展）（2026-12-10）
- **同构「部 → 卷 → 章」结构与多端持久化（[outline.js](./public/js/core/outline.js)、[outline.mjs](./lib/outline.mjs)、[projects.js](./public/js/core/projects.js)、[workspace-store.mjs](./lib/workspace-store.mjs)）**：
  - 新增项目级 `outline`（`Part → Volume → Chapter → CardSlots & Scenes`），与 `cards` / `dictionary` 一同随本地 `localStorage`、整本导出导入包与 Cloudflare D1/KV 静态加密载荷无缝同步（零 D1 表迁移破坏）。
  - 支持从现有分卷词典与节拍卡一键生成初始目录（`seedOutlineFromBeats`），及删除设定卡时同步解除卷章引用与纳入全局 `Ctrl+Z` 撤销栈。
- **三栏式「卷章剧情台」工作台与双向联动（[plot-studio.js](./public/js/views/plot-studio.js)、[beat-board.js](./public/js/views/beat-board.js)、[card-detail.js](./public/js/views/card-detail.js)）**：
  - 左栏「部/卷/章目录树」+ 中栏「本章出场卡槽（支持拖拽与点击入章、记录本章作用与伏笔埋/收动作、原地卡片速览抽屉、实时避讳词告警）与分场景剧情流」+ 右栏「7 类全库卡片池」，移动端（`≤ 1180px`）自动收折为双抽屉。
  - 支持章内显式 **「同步至排章板 / 从节拍拉取」**，排章板与卡片详情页「登场卷章」可点击一键跳回剧情台对应章节。
- **Agent 能力扩充至 14 个 MCP 工具与卷章 REST 路由（[agent-service.mjs](./lib/agent-service.mjs)、[mcp-handler.mjs](./lib/mcp-handler.mjs)、[router.mjs](./lib/router.mjs)）**：
  - 新增 `get_outline`、`get_chapter`、`upsert_outline_node`、`update_chapter_plot`、`delete_outline_node` 及 REST `/api/agent/v1/outline`、`/api/agent/v1/chapters/:id`，继续受项目级隔离、`read`/`read_write` 与 `allowPrivate` 权限守卫控制。

## v2.6.0 — 项目级 Agent 接口：远程 MCP + 语义级 REST API + Stdio 桥接（2026-12-10）
- **双协议 AI Agent 接入（[agent-auth.mjs](./lib/agent-auth.mjs)、[agent-service.mjs](./lib/agent-service.mjs)、[mcp-handler.mjs](./lib/mcp-handler.mjs)、[router.mjs](./lib/router.mjs)、[mcp-stdio.mjs](./scripts/mcp-stdio.mjs)）**：
  - 原生实现零依赖 **远程 MCP Server（Streamable HTTP `POST /api/mcp`）** 与 **语义级 REST API（`/api/agent/v1/*` + 动态 `openapi.json`）**，并附带 `scripts/mcp-stdio.mjs` 本地 stdio 转发脚本；部署在本地 Node、Docker 或 Cloudflare Workers 均直接随域名可用。
  - 共用 9 项核心能力：`list_projects`、`get_schema`、`search_cards`、`get_card`（自动带出正反向关联）、`get_plot_timeline`、`get_diagnostics`、`check_taboo`、以及受权限开关控制的 `create_card` 与 `update_card`（支持 `appendBody` 增量追加与 `revision` 乐观锁合并）。
- **项目级隔离、细粒度开关与 Bearers 独立限流**：
  - 在「设置 → 账户与集成 → Agent 接口」可签发与管理多枚 `cw_ag_*` Bearer Token（仅落盘随机盐 + `SHA-256` 单向哈希，明文仅展示一次），默认绑定至当前活跃小说项目，禁止跨项目访问（`403`）。
  - 支持随时在线切换 **启用/停用**、**仅只读 / 允许读写卡片**（只读模式自动对 MCP 隐藏写入工具）、**是否允许读取私有剧透笔记（`privateScale`）**，以及即时吊销。
  - `/api/mcp` 与 `/api/agent/v1/*` 严格仅认可 Bearer Token（拒绝浏览器 Cookie 回退），支持跨域 CORS 预检并独立限流（15 分钟 20 次失败锁定）。
- **设置面板一站式集成与全链路测试（[agent-panel.js](./public/js/components/agent-panel.js)、[account-modal.js](./public/js/components/account-modal.js)、[agent-api.test.mjs](./test/agent-api.test.mjs)）**：
  - 根据当前部署域名动态展示接入地址、一键复制/下载 OpenAPI 3.1 规范及三套客户端配置片段（MCP JSON / `curl` / stdio 桥接），并补齐本地 HTTP Server 与 Cloudflare Worker 端到端单测。

## v2.5.0 — 纸墨微质感、案头便签、紧凑名录、秘档封缄、排章时间脊线与移动端首屏减负（2026-12-07）
- **纸墨微质感与全站细节统一（[workshop.css](./public/styles/workshop.css)、[index.html](./public/index.html)、[dom.js](./public/js/utils/dom.js)）**：
  - 浅色卡片新增 `1px` 顶光高光、贴底接触阴影与悬浮墨晕扩散圈（去除机械 `translateY` 弹跳）；纸张底纹叠加单层台灯柔和暖色径向光晕（零混合模式与移动端固定背景开销）。
  - 仅在暗色主题的覆盖浮层（`Ctrl+K` 全库搜索弹层与移动端滑出侧栏）引入克制 `blur(12px)` 微磨砂质感，浅色底继续保持纯净实心纸张。
  - 为侧栏底部 `设置 / 同步 / 退出 / 演示沙盒` 统一补齐 `14×14` 细线 SVG 图标，并将空白牌组/无结果空状态升级为朱砂微倾印章样式。
- **总览新增「今日案头 · 最近编辑便签」（[overview.js](./public/js/views/overview.js)、[app.js](./public/js/app.js)）**：
  - 按项目独立记录最近查阅与修改的设定卡，在总览页顶部横排展示 4 张紧凑索引便签，点击 1 步直达昨晚创作现场（示例沙盒仅驻留内存不污染本地存储）。
- **画廊新增「宽松卡片 / 紧凑名录」密度切换与移动端折叠筛选抽屉（[gallery.js](./public/js/views/gallery.js)、[app.js](./public/js/app.js)）**：
  - 支持记忆偏好的「宽松卡片 ↔ 紧凑名录」一键切换，几十号角色与势力一屏快速扫描。
  - 在 `≤ 900px` 移动端将成熟度、界域、阵营与密度开关折叠收纳进顶部「`筛选 (n)`」抽屉按钮，释放接近翻倍的移动端首屏内容视野。
- **卡片详情「精装档案查阅态」与「秘档封缄」防剧透（[card-detail.js](./public/js/views/card-detail.js)）**：
  - 查阅态采用朱砂左边框虚线「秘档 · 仅作者可见」区块与顶栏一键 `秘档：显示中 / 已封缄` 切换；封缄时自动隐去私有笔记、暗线阵营与隐藏真相，方便作者导出或截屏分享时防止剧透。
- **双轨排章板「时间脊线」与跨章伏笔因果追踪（[beat-board.js](./public/js/views/beat-board.js)）**：
  - 为节拍列表新增左侧时间脊线与 `已成稿（实心）/ 草稿中（半实）/ 仅大纲（空心）` 进度节点，并将「埋 / 收」伏笔标签升级为朱砂 / 松绿双色胶囊；点击任意伏笔即可跨章高亮全部因果相关节拍。

## v2.4.2 — PWA 离线容错启动、限流缓存防泄漏与 Notion 客户端测试补全（2026-12-07）
- **PWA 首屏断网容错启动（[app.js](./public/js/app.js)、[index.html](./public/index.html)、[workshop.css](./public/styles/workshop.css)）**：
  - 为 `apiFetch()` 增加网络异常捕获与 `networkError` 标记，避免断网打开已安装 PWA 时在 `bootstrap()` 抛出未捕获拒绝异常导致页面卡死。
  - 若设备已有本机工作区缓存或处于 `?demo=1` 沙盒模式，断网启动自动降级进入离线可浏览与「闪念速记」模式，并保留修订基线、标记离线脏状态；恢复联网触发 `online` 后自动探测鉴权并续传待同步修改。若全新无缓存设备断网打开，展示友好离线提示与一键「重试连接」按钮。
- **内存限流防泄漏与仓库卫生加固（[security.mjs](./lib/security.mjs)、[.gitignore](./.gitignore)）**：
  - 为 `inMemoryRateLimits` 新增窗口过期惰性清理与 `2000` 条硬上限淘汰（`pruneInMemoryRateLimits`），避免长跑进程在公网扫描流量下内存持续增长。
  - 将空白模板文件 `data/notion-snapshot.json` 移出 Git 追踪并纳入 `.gitignore`，服务端缺失时自动以空快照兜底。
- **行为级测试与文档对齐（[notion-api.test.mjs](./test/notion-api.test.mjs)、[README.md](./README.md)、[SECURITY.md](./SECURITY.md)）**：
  - 为 [notion-api.mjs](./lib/notion-api.mjs) 补齐基于 `mock fetch` 的行为单测（属性双转、跨页拉取、正文块增删替换、`idMap` 拓扑创建回写与逐库鉴权体检），并同步修正 `SECURITY.md` 与 `README.md` 版本及测试数量。

## v2.4.1 — 关系图谱极简棋盘名录重构与云端默认 30 分钟同步（2026-12-07）
- **方案一 · 「权力与人物」彻底告别 SVG 飞线与截断拥挤（[graph-model.js](./public/js/core/graph-model.js)、[relation-graph.js](./public/js/views/relation-graph.js)、[workshop.css](./public/styles/workshop.css)）**：
  - 彻底移除权力分区板上的 SVG 覆盖层与跨阵营飞线，悬停或单击任意阵营/势力/角色时通过**双向颜色共鸣**关联凸显隐入与驻外暗桩，不再遮挡任何人物标题。
  - **空壳阵营自动收拢顶部轻条 + LPT 双栏均衡名录**：明面直属 `0` 人的阵营自动折叠到 `.power-empty-shelf` 胶囊条；其余有成员阵营按体量贪心均衡分入双栏 `.power-masonry`，彻底消除大阵营旁侧的巨型空白区。
  - **整行人物展示 + 右栏按阵营分组汇总**：将两列窄卡片升级为整行 `.power-char-row`，带括号长人名完整展示不截断；右侧待选态改用 `.graph-spy-group` 按真实效力阵营分组列出暗桩，选中阵营时区分为「隐入本阵营的暗桩 / 下辖势力与明面成员 / 其他关联」。
- **Cloudflare 云端自动同步默认调整为 `30 分钟`（[sync-prefs.js](./public/js/core/sync-prefs.js)、[settings-modal.js](./public/js/components/settings-modal.js)、[app.js](./public/js/app.js)）**：
  - 将非本地部署环境（Cloudflare D1 / KV / serverless）的默认自动同步频率由 `30s` 调整为 **`30min`（`1800` 秒）**，显著降低云端 Workers / D1 读写配额消耗；本地 `node server.mjs` 与 Docker 自托管继续默认「修改后立即保存（`0` 秒）」。

## v2.4.0 — 关系图谱全架构升级：阵营嵌套分区、多维筛选、静默弧线与 2 跳漫游（2026-12-07）
- **方案 A · 「权力与人物」升级为可折叠阵营嵌套分区板（[graph-model.js](./public/js/core/graph-model.js)、[relation-graph.js](./public/js/views/relation-graph.js)、[workshop.css](./public/styles/workshop.css)）**：
  - 将原先高交叉的 `阵营 → 势力 → 角色` 三列直连图重构为**容器嵌套分区 + 紧凑角色网格**，默认消除 80% 冗余归属连线，支持一键「全部折叠 / 全部展开」或按单个阵营折叠，从根源避免中后期上百角色变成单列长蛇阵。
  - 双面暗桩不再平时拉出杂乱直角绕行折线：角色卡附带清晰朱砂 `暗桩 ⇢ 真实阵营` 微标，悬停/点击某位暗桩或开启「显示暗桩连线」开关时，通过 SVG 覆盖层按需绘制跨阵营二次贝塞尔虚线弧。
- **方案 B · 多维轻量筛选、关联子网与「单卡透视」1/2 跳漫游**：
  - 新增图谱快筛栏：即时搜名过滤（完整支持中文 IME 输入不断焦）、阵营/界域（剧情透镜自动切为卷次）筛选、**「仅看核心」「仅看暗桩」「隐藏孤立」「仅看关联子网」**胶囊开关及实时可见节点统计。
  - 「单卡透视」新增 **1 跳 / 2 跳** 深度切换（最多保留 24 个高连通二跳延伸节点防过载），并在画布中双击任意邻居节点直接切换中心漫游。
- **方案 C · 非树状透镜降噪与自适应密度**：
  - 当单列超过 12 节点时自动开启紧凑节点密度；将 `world` 透镜下 `规则 → 地域` 跨列直角绕行折线替换为平滑三次贝塞尔弧线并在静止态彻底隐身，悬停或选中相关节点（或开启「显示绕行连线」）时亮起。
- **方案 D · 修复右侧检视栏「当前视图重点」文字被长标签挤断**：
  - 改为两行结构（首行粗体完整名称 + 精简类型标，次行独立展示 `表面 → 实际` 或阻塞说明），超过 8 条时支持就地展开全部；同步更新 [`public/sw.js`](./public/sw.js)（`v2.4.0` 与新增预缓存模块 `graph-model.js`）及新增 4 项大规模压力测试断言。

## v2.3.0 — 可安装 PWA 离线外壳与移动端闪念速记抽屉（2026-12-05）
- **完整可安装 PWA 支持（[site.webmanifest](./public/site.webmanifest)、[sw.js](./public/sw.js)、[pwa.js](./public/js/core/pwa.js)）**：
  - 从 [favicon.svg](./public/favicon.svg) 渲染生成标准透明圆角 `192×192`、`512×512` 与满幅 Maskable 安全区 `512×512` 图标，完善 `start_url`、`scope`、`id`、iOS 主屏元信息与长按快捷方式（`闪念速记 ?quick=1`、`搜索卡片 ?search=1`、`全部项目 ?view=projects`）。
  - 注册零隐私泄露的离线外壳 Service Worker：仅对同源静态页面与前端 JS/CSS 采用 **Network-First（联网优先拉新并回写缓存，离线回退）**，严格放行、永不缓存任何 `/api/*` 与私有媒体请求。
- **全端 SW 专属 CSP 与无缓存策略统一（[security.mjs](./lib/security.mjs)、[worker.mjs](./worker.mjs)、[server.mjs](./server.mjs)、[wrangler.jsonc](./wrangler.jsonc)、[_headers](./public/_headers)、[vercel.json](./vercel.json)）**：
  - 新增 `CSP_SW_POLICY`（允许同源 `script-src 'self'` 与 `connect-src 'self'`）与 `Cache-Control: no-cache, no-store, must-revalidate`；主 HTML CSP 补齐 `worker-src 'self'` 与 `manifest-src 'self'`，并在 `wrangler.jsonc` 中将 `/sw.js` 纳入 `run_worker_first`。
- **移动端搜索入口、悬浮速记按钮与「闪念速记」抽屉（[index.html](./public/index.html)、[quick-capture.js](./public/js/core/quick-capture.js)、[quick-capture-modal.js](./public/js/components/quick-capture-modal.js)、[app.js](./public/js/app.js)、[workshop.css](./public/styles/workshop.css)、[update-modal.js](./public/js/components/update-modal.js)）**：
  - 窄屏顶栏新增一键「搜索卡片」按钮（`#btn-mobile-search`）；右下角新增朱砂纸墨悬浮「速记」按钮（`Alt+N` 或移动端点击直达，登录页/抽屉/弹窗/编辑态自动避让并适配底部安全区）。
  - 速记抽屉支持 7 类卡片胶囊快选（记住上次分类）、一句灵感自动同步填入卡片摘要预览与 Markdown 正文、实时避讳词柔和提醒、「保存并继续记」连记模式与 Toast「打开完善」直达详情，并在「设置 → 版本与更新」新增桌面/主屏一键安装与外壳缓存清理控制。

## v2.2.2 — D1 按书目差异写入、媒体空间统计、更新前防丢稿与开源 CI 完备（2026-12-05）
- **D1 按书目差异写入（[workspace-store.mjs](./lib/workspace-store.mjs)）**：`writeD1Workspace()` 透传前序快照并按书目比对元信息、卡片/词典与独立皮肤指纹，仅重新加密并 `UPSERT` 真正修改过的书目与变更的 `workshop_meta` 键，大幅降低多书目高频保存时的 D1 写入配额消耗。
- **媒体用量统计与大体积图片温和提醒（[media-store.mjs](./lib/media-store.mjs)、[server.mjs](./server.mjs)、[router.mjs](./lib/router.mjs)、[media.js](./public/js/utils/media.js)、[settings-modal.js](./public/js/components/settings-modal.js)）**：新增需鉴权的 `GET /api/media/stats` 接口并在「设置 → 自动同步」卡片展示 R2 免费额度（`10 GB`）或本地媒体目录已用体积与张数；客户端压缩后仍超过 `2 MB` 时给出友好提示而不阻断上传。
- **更新重启前防丢稿与视觉性能优化（[update-modal.js](./public/js/components/update-modal.js)、[app.js](./public/js/app.js)、[gallery.js](./public/js/views/gallery.js)、[card-detail.js](./public/js/views/card-detail.js)、[projects-hub.js](./public/js/views/projects-hub.js)）**：点击本地/Docker「立即拉取更新并重启」前先自动落盘待保存草稿（若存在未解决冲突或落盘失败则拦截重启）；为全部图库与封面图片补全 `decoding="async"` 与懒加载配合。
- **开源工程基础设施与异常单测补全**：为 [docker-compose.yml](./docker-compose.yml) 新增原生 Node `healthcheck`，新增 [`.github/workflows/test.yml`](./.github/workflows/test.yml)（Node 20/22 CI 与隐私检查）及 [`.github/dependabot.yml`](./.github/dependabot.yml)；补充 D1 差异写入计数、R2 异常容错、KV 损坏迁移降级与媒体统计集成单测，并在 [`README.md`](./README.md) 与 [`DEPLOY.md`](./DEPLOY.md) 明确国内/海外部署网络建议。

## v2.2.1 — 安全纵深加固与设置交互体验修复（2026-12-05）
- **自托管与边缘全链路安全加固（[auth.mjs](./lib/auth.mjs)、[security.mjs](./lib/security.mjs)、[router.mjs](./lib/router.mjs)、[server.mjs](./server.mjs)、[notion-api.mjs](./lib/notion-api.mjs)、[workspace-store.mjs](./lib/workspace-store.mjs)、[local-updater.mjs](./lib/local-updater.mjs)）**：
  - **可信回环与防 IP 伪造限流**：`server.mjs` 基于真实 TCP `remoteAddress` 校验 `isLoopbackClient`，阻断通过伪造 `Host: localhost` 绕过公网 `HOST=0.0.0.0` Fail-Closed 与 HTTPS 重定向；默认直接按 socket IP 计入登录防爆破限流，仅在显式配置 `TRUST_PROXY=1` 时信任反代转发头，并将静态资源 HSTS 与严格 `PUBLIC_DIR + path.sep` 路径边界同步补齐。
  - **防流式大包 OOM 与畸形输入异常**：`toWebRequest` 流式读取阶段即实施硬字节上限（`/api/auth/*` 64 KB、媒体 6 MB、全局 API 20 MB，超限立即中断流并返回 `413`）；`Host` 解析、`safeDecodeURIComponent` 与全路由外层均接入 `try/catch` 安全兜底（非法返回 `400` / 脱敏 `500`）。
  - **Notion `pageId` 严格 UUID 校验与存储防护**：对 Notion 直连读写与同步补丁强制执行 `extractNotionId()` UUID 校验防 API 域内路径穿越；`clonePlainValue` 过滤 `__proto__` / `constructor` / `prototype` 键；保存 Cloudflare Deploy Hook 与保存 Notion 同等要求先设置访问口令；本地敏感配置、工作区 JSON 与备份目录显式施加 `0o600` 权限，并补充 `vercel.json` 完整 CSP / 安全响应头与 `docker-compose.yml` 安全配置及 Windows 无 Shell 部署脚本修复。
- **设置弹窗稳定性与词典体验修复（[workshop.css](./public/styles/workshop.css)、[settings-modal.js](./public/js/components/settings-modal.js)、[sync-modal.js](./public/js/components/sync-modal.js)、[account-modal.js](./public/js/components/account-modal.js)、[update-modal.js](./public/js/components/update-modal.js)、[app.js](./public/js/app.js)）**：
  - 锁定 `.modal-panel.is-settings-modal` 弹窗尺寸、移除「账户与集成 / 版本与更新」切换时的单行加载占位，引入 Stale-While-Revalidate 状态预热缓存，实现 5 个设置页签切换 0px 跳变零闪烁。
  - 去掉「词典与规则 → 工作台书名」输入框两侧的 `《》` 标记，保留项目与总览展示时的自动书名号格式。

## v2.2.0 — 统一更新中心（本地自动备份升级、Docker 与 Cloudflare GitHub 自动/手动更新）（2026-12-05）
- **新增「设置 → 版本与更新」页签（[update-modal.js](./public/js/components/update-modal.js)、[settings-modal.js](./public/js/components/settings-modal.js)、[updater.mjs](./lib/updater.mjs)）**：
  - 自动识别运行环境（本地 Node 服务 / Docker 容器 / Cloudflare Workers），定期或手动对比 GitHub Releases 最新版本，发现新版时在左下角「设置」旁展示小红点提示并支持查看发行说明。
- **本地 / 自建服务器安全原子更新与定时自动更新（[local-updater.mjs](./lib/local-updater.mjs)、[server.mjs](./server.mjs)、[scripts/update.mjs](./scripts/update.mjs)）**：
  - 点击「立即拉取更新并重启」或运行 `npm run update`，自动备份 `data/` 内工作区与配置至 `data/backups/pre-update-*`，执行 `git pull --ff-only` 并运行全套 `npm test`（失败则自动 `git reset --hard` 回滚），通过后平滑重启生效；提供「开启后台定时自动更新」开关与 `6h / 12h / 24h / 每周` 检查周期（默认关闭，仅由用户主动开启）。
- **Cloudflare Workers 自动 / 手动拉取 GitHub 更新（[scripts/cf-deploy.mjs](./scripts/cf-deploy.mjs)、[router.mjs](./lib/router.mjs)）**：
  - 支持在设置中以 `AES-256-GCM` 加密保存严格校验 `api.cloudflare.com` 白名单的 **Deploy Hook URL**，点击「立即触发 Cloudflare 更新」即可通知 CF 重新拉取最新 GitHub 代码构建。
  - 新增零外部依赖部署合成脚本 `npm run deploy:cf`（`node scripts/cf-deploy.mjs`），配合 **Cloudflare Workers Builds** 读取加密构建变量注入 `WORKSHOP_KV` / `WORKSHOP_DB` / `WORKSHOP_R2` 与自定义域名，做到公开仓库零敏感泄漏同时支持 push 自动部署。

## v2.1.3 — 修复下拉框文字垂直居中与增强卡片画布层级辨识度（2026-12-05）
- **修复全站 `<select>` 下拉框文字与箭头垂直居上偏移（[workshop.css](./public/styles/workshop.css)）**：为 `.filter-select`（总览快速新建「角色」选择器、画廊筛选栏、图谱工具栏）与 `.select-control`（详情页编辑字段与自动同步单位选择）设置对称垂直内边距与匹配行高（`padding: 8px 12px; line-height: 22px;`），同时统一下拉选择器字体规格，使「角色 ▼」与邻近「+ 新建 / 同步」按钮严格中心对齐且无重复箭头。
- **拉大卡片与画布明度反差并补充类别识别色带（[workshop.css](./public/styles/workshop.css)、[overview.js](./public/js/views/overview.js)、[gallery.js](./public/js/views/gallery.js)、[appearance.js](./public/js/core/appearance.js)）**：
  - 9 套浅色/深色主题统一提升画布 `--bg` / 侧栏 `--sidebar-bg` 与卡片 `--surface` 的明度差（全部主题 `--bg` vs `--surface` 对比度 `>= 1.17`，同时全项文本对比度继续严守 WCAG AA `>= 4.5:1`）。
  - 为画廊卡片、总览磁贴、总览看板卡片、项目卡片、节拍行、阵营矩阵与伏笔雷达组补充纸面悬浮阴影 `--card-shadow` 与悬停微抬升，并为七类卡片增加克制的 `3px` 顶部矿物色带（`data-deck`）以便一目区分人物/阵营/势力/地域/规则/节拍/伏笔。

## v2.1.2 — 首页总览诊断修复与成熟度语义色彩区分（2026-12-05）
- **修复首页总览成熟度统计文案错配（[schema.js](./public/js/core/schema.js)、[overview.js](./public/js/views/overview.js)）**：将 `overview.js` 中遗留的 `'🔒 已锁定'` / `'📝 暂定草案'` / `'🗄️ 已废弃归档'` 硬编码抽离重构为共享函数 `classifyMaturityStats()` 与 `isCardLocked()`，同步兼容现行选项（`'🟢 已锁定定稿'`、`'🟡 暂定草案'`、`'⚫ 已废弃'`）及旧版历史数据；总览顶部成熟度分布条与各档案磁贴 `已锁定` 计数恢复准确。
- **修复首页总览避讳词诊断无效（[schema.js](./public/js/core/schema.js)、[overview.js](./public/js/views/overview.js)）**：新增 `collectCardSearchableText(card)` 并让 `checkTabooWords()` 同时支持文本与卡片对象（提取标题、设定字段、正文与图注，跳过技术 `id` 与关联字段），使总览「避讳词提示」与单卡详情实时预警完全一致。
- **强化已锁定与未锁定成熟度色彩辨识（[dom.js](./public/js/utils/dom.js)、[workshop.css](./public/styles/workshop.css)）**：全站 9 款浅色/深色主题统一新增达标 WCAG AA（`>= 4.5:1`）的语义色阶，升级 `.maturity-inline` 微胶囊与总览进度条（已锁定定稿为翠绿实心勾、暂定草案为琥珀金环、灵感孵化为青靛虚线环、未决依赖/待拍板为朱砂红半圆、已废弃为淡灰删除线）。

## v2.1.1 — 「修改后立即保存」实时预设与本地部署自适应默认（2026-12-05）
- **新增「修改后立即保存」预设**：在 `设置 → 自动同步` 顶部新增首选项「修改后立即保存」（`1.2s` 防抖实时落盘），适合单人高强度连续填卡与拥有 D1 充裕额度的环境。
- **本地 / Docker 部署智能默认与自适应文案**：运行本地 `node server.mjs` 或 `docker-compose.yml`（`workspaceStorage === 'local-file'`）且尚未手动更改设置时，自动默认选中「开启 · 修改后立即保存」，同步将「云端同步」等文案切换为「本地自动保存 / 已保存」；Cloudflare 云端保持默认 `30s` 并在 D1 环境下可一键切至实时。

## v2.1.0 — 统一设置面板与可配置自动同步调度（2026-12-05）
- **合并左下角功能入口为「设置」中心（[settings-modal.js](./public/js/components/settings-modal.js)）**：将原先并列的「词典与规则」、「外观与字体」、「账户与集成」收敛为单一左下角「**设置**」按钮，弹窗顶部新增固定标签栏支持单窗切换四大分类（同时保留异步请求防串页保护）。
- **新增「自动同步」功能设置（[sync-prefs.js](./public/js/core/sync-prefs.js)、[app.js](./public/js/app.js)）**：支持一键开启/关闭自动云端同步，提供 `30s`、`1min`、`5min`、`15min`、`30min`、`1h` 预设频率，并支持手动输入秒/分/小时自定义间隔（`5 秒 – 24 小时`）；左下角状态栏与同步审阅弹窗实时显示当前自动同步策略与待同步倒计时。

## v2.0.1 — 无障碍对比度、首屏优化与开源社区完善（2026-12-05）
- **视觉与无障碍打磨**：
  - 将 `rose-dawn`、`everforest-dark`、`nord-dark`、`rose-moon` 4 套主题的 `--ink-subtle` 对比度统一提升至 WCAG AA（`>= 4.5:1`）。
  - 拆分独立的 `--danger` / `--danger-soft` / `--danger-contrast` / `--status-ok` / `--status-warn` 语义色，不再与各主题品牌色 `--accent` 混淆。
  - 为 `.btn` 补充按压缩放 `:active` 反馈，移动端 `<= 900px` 导航与折叠头触控热区提升至 `44px`。
  - 左下角同步状态栏升级为彩色圆点 + 状态提示；截断的书名与卡片标题补齐悬浮 `title` 提示。
- **首屏性能与记忆态**：将非关键 Google 基础字体表从 `<head>` 阻塞加载改为首次渲染后的异步空闲加载；侧栏「卡片 / 视图」折叠状态支持通过 `localStorage` 跨刷新记忆。
- **自托管与开源协作**：[server.mjs](./server.mjs) 新增 `DATA_DIR` 环境变量支持，并新增 [`docker-compose.yml`](./docker-compose.yml)、[`CHANGELOG.md`](./CHANGELOG.md)、[`SECURITY.md`](./SECURITY.md) 与 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。

## v2.0.0 — Cloudflare D1 多书主库、私有 R2 图库、边缘 WAF 与创作安全网（2026-12-05）
- **D1 按书分行主库 + KV 无损迁移**：支持绑定 `WORKSHOP_DB`，将 `AES-256-GCM` 静态加密工作区按书目拆分保存，并保留 `WORKSHOP_KV` 原备份。
- **私有 R2 媒体图库**：支持书籍封面、角色立绘、卡片题图、带图注插画集与全屏 Lightbox 浏览，客户端 WebP 压缩、服务端魔数校验及 `/api/media/*` 强鉴权。
- **四大创作安全网**：`Ctrl+K` 全局跨库检索、删除反向引用警告与一键级联清理、15 步误删撤销（`Ctrl+Z` /「撤销」浮条）、同浏览器多标签页冲突提醒。

## v1.2.5 — 侧栏固定底栏与中间独立滚动（2026-12-04）
- 隔离 `.sidebar-scroll` 独立滚动区，在短屏桌面与移动端抽屉下保持顶部品牌与左下角操作区固定。

## v1.2.4 — 精简空库总览与自动书名号（2026-12-04）
- 清理 0 卡空库冗余横幅，新建与编辑书名自动规范化包裹单一 `《》` 书名号。

## v1.2.3 — 品牌顶栏与折叠导航重构（2026-12-04）
- 顶部升级为朱砂叠卡 Logo 与书名锁头，项目切换收归「全部项目」，「卡片 / 视图」默认收纳。

## v1.2.1 — 纵深安全加固与页面内口令/Notion 集成（2026-12-03）
- 强制 HTTPS、`HSTS` / `CSP` 安全响应头、同源 CSRF 校验、`__Host-` Strict 会话 Cookie、KV 静态加密、防爆破限流及页面内改密/直连 Notion 配置。

## v1.0.0 — 首个公开版本
- 七类高弹性设定卡、四大结构工作台（分层图谱 / 双轨排章板 / 势力×阵营矩阵 / 伏笔雷达）、9 套护眼主题、5 种纯 CSS 纹理与 6 套文学字体。
