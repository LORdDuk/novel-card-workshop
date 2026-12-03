# 小说卡片工坊（Novel Card Workshop）

> **零外部依赖 · 纸墨极简 · 支持本地多书隔离与可选 Notion 同步的长篇小说世界观/架构工作台**

无需打包构建、无需 `npm install`（零 `node_modules`），仅需 **Node.js ≥ 20** 即可在本地启动，也可直接托管至 **Vercel / Cloudflare Pages / Netlify**。

---

## 核心特性

1. **首页总览与架构诊断**
   - 实时统计七类核心设定维度与定稿成熟度（`已锁定 / 暂定草案 / 孵化与待拍板`），自动排查未绑定回收节拍的伏笔、双面暗桩角色、避讳词命中与 0 关联孤立卡片。
2. **七类高弹性设定卡片 + 全页双栏档案**
   - 涵盖 `角色`、`阵营`、`势力`、`地域与地图`、`器物与规则`、`章节与节拍`、`伏笔与待定`；支持内联编辑、结构化模板注入、自由扩充词典选项、避讳词实时检测以及「显示/隐藏私有笔记」开关。
3. **四大结构工作台**
   - **双轨排章板**：将「叙述拍序（写给读者看的顺序，支持拖拽与键盘排序）」与「世界内时间锚点（故事发生的真实时间）」解耦管理。
   - **势力 × 阵营矩阵**：按阵营纵览下属势力与潜在冲突，显式标记「表面阵营 ≠ 实际阵营」的双面暗桩。
   - **四透镜分层关系图谱**：提供 `权力与人物`、`人物与舞台`、`剧情与伏笔`、`单卡透视` 四重视角与右侧检视栏，暗桩虚线绕行不遮挡卡片文字，默认隐藏交叉线标签并在悬停/点击时按需显现。
   - **伏笔雷达**：按闭环进度汇总全书悬念与信息差，标出尚未绑定回收节拍的悬空伏笔。
4. **多书并行管理与隔离存储**
   - 支持同时创建或导入多部小说项目，每本书拥有独立的卡片库、界域/分卷/时间线词典、避讳词库与整本 JSON 导入导出能力，互不串库。
5. **外观与字体中心（支持全局 + 单书独立换肤）**
   - **9 款主题**：`生宣朱砂`、`羊皮旧卷`、`豆沙护眼`、`霜雪青灰`、`蔷薇晨雾`、`炭墨夜读`、`暮林深翠`、`极夜深蓝`、`暮色松烟`。
   - **5 种纯 CSS 背景质感**：`素面纯色`、`细腻宣纸纹`、`建筑点阵`、`稿纸方格`、`横线信笺`。
   - **6 套中文字体**：`思源书卷`、`霞鹜文楷`（按需加载）、`全宋出版`、`古籍仿宋`（按需加载 + 系统仿宋）、`手稿楷体`、`极简无衬线`，支持 3 档阅读字号与逐书独立皮肤设置。
6. **可选 Notion 同步与 Fail-Closed 安全守卫**
   - 纯本地零配置即可直接创作；配置 `NOTION_TOKEN` 与 7 个数据库 ID 后可增量同步到 Notion，并在公网或开启 Notion 直连时强制开启 HMAC-SHA256 口令鉴权。

---

## 快速开始

### 1. 启动本地服务

要求 **Node.js >= 20**：

```bash
git clone https://github.com/LORdDuk/novel-card-workshop.git
cd novel-card-workshop
node server.mjs
```

启动后在浏览器访问：
- **纯净空库（从 0 开始自建设定）**：`http://127.0.0.1:4173/`
- **内置演示沙盒（《潮汐纪事》28 张虚构演示卡，仅内存预览）**：`http://127.0.0.1:4173/?demo=1`

> 若想把内置虚构演示书目《潮汐纪事》保存为可自由修改的独立本地项目，可打开左侧栏「全部项目」→ 点击右上角 **导入项目 JSON**，选择仓库内的 [`examples/sample-tide-chronicle.json`](./examples/sample-tide-chronicle.json)。

### 2. 运行测试

```bash
node --test test/*.test.mjs
```

---

## 目录结构

```text
card-workshop/
├── server.mjs                      # Node 本地服务器与静态托管
├── api/[...route].mjs              # Vercel Serverless 适配
├── functions/api/[[path]].js       # Cloudflare Pages Functions 适配
├── netlify/functions/api.mjs       # Netlify Functions 适配
├── lib/                            # Web Standard 鉴权、路由与 Notion 客户端
├── data/notion-snapshot.json       # 默认 0 卡空库基线快照
├── examples/
│   └── sample-tide-chronicle.json  # 《潮汐纪事》随机虚构示例书目导出包
├── public/
│   ├── index.html
│   ├── styles/workshop.css
│   └── js/
│       ├── app.js
│       ├── demo-data.js            # 仅用于 ?demo=1 的内存虚构样例
│       ├── core/                   # Schema、Store、多项目隔离、外观注册表
│       ├── views/                  # 总览、全部项目、画廊、双栏详情、排章板、矩阵、图谱、雷达
│       └── components/             # 外观与字体弹窗、同步与词典弹窗
└── test/                           # Node 内置单元测试（node --test）
```

---

## 网站部署（Vercel / Cloudflare Pages / Netlify）

支持一键托管至免费静态 + Serverless 平台并连接 Notion 数据库，详细步骤见 [DEPLOY.md](./DEPLOY.md)。

## 开源协议

[MIT License](./LICENSE)
