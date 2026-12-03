# 小说卡片工坊（Novel Card Workshop）— 本地与网站部署指南

本项目采用 **零构建、零外部依赖（无 `node_modules`）** 的 Web 标准架构，既可直接本地预览，也可 5 分钟部署到 **Vercel / Cloudflare Pages / Netlify** 作为你的私人在线卡片工坊，并以 Notion 作为唯一云端数据库。

---

## 一、本地快速启动（当前样本模式）

本地要求 **Node.js >= 20**（无需 `npm install`）：

```powershell
cd card-workshop
node server.mjs
```

启动后访问：
- **纯净空库（准备自己填卡）**：`http://127.0.0.1:4173/`
- **隔离演示沙盒（体验排章/矩阵/图谱）**：`http://127.0.0.1:4173/?demo=1`

---

## 二、安全机制说明（Fail-Closed）

- **纯本地且未配置 `NOTION_TOKEN`**：允许免口令预览本地空库或体验演示沙盒；编辑修改可导出为 `data/sync-patches/patch-*.json`。
- **公网域名部署 或 已配置 `NOTION_TOKEN`**：强制要求配置 `WORKSHOP_PASSWORD`。若漏配口令，所有数据接口会自动返回 `503` 锁定，杜绝私人设定与 Notion Token 暴露。

---

## 三、Notion 授权准备（上线前 1 分钟）

1. 打开 [Notion Integrations](https://www.notion.so/profile/integrations) 创建一个 **Internal Integration**，获取 `NOTION_TOKEN`（勾选读取、更新、插入内容权限）。
2. 在你的 Notion 中打开「🎴 卡片工坊」总台页 → 右上角 `···` → **Connections** → 关联刚才创建的 Integration（底下的 7 个数据库会自动继承权限）。
3. 准备好 7 个数据库的 ID，对应环境变量：`NOTION_DB_CAMP`、`NOTION_DB_LOC`、`NOTION_DB_FAC`、`NOTION_DB_RULE`、`NOTION_DB_CHAR`、`NOTION_DB_BEAT`、`NOTION_DB_CLUE`。

---

## 四、三平台 5 分钟部署方法

将 `card-workshop/` 推送到 Git 仓库（如果它是主仓库的子目录，在平台中把 **Root Directory** 设为 `card-workshop`）。**无需配置 Build Command**。

### 1. Vercel
- **Framework Preset**：`Other`
- **Build Command**：留空
- **Output Directory**：`public`（已在 `vercel.json` 中预设）
- 在 **Settings → Environment Variables** 填入 `.env.example` 中的变量，点击 Deploy。

### 2. Cloudflare Pages
- **Build command**：留空
- **Build output directory**：`public`
- 平台会自动识别 `functions/api/[[path]].js`。
- 在 **Settings → Environment variables** 填入所有变量（Production 与 Preview 都填），重新部署即可。

### 3. Netlify
- **Base directory**：`card-workshop`（若是子目录部署）
- **Build command**：留空
- **Publish directory**：`public`（已在 `netlify.toml` 中预设）
- 在 **Site configuration → Environment variables** 填入所有变量后触发部署。

> 如需绑定自己的域名（例如 `cards.你的域名.com`），直接在对应平台的 **Custom Domains** 添加一条 `CNAME` 解析即可自动启用 HTTPS。
