# 贡献指南（Contributing Guide）

感谢你对 **小说卡片工坊（Novel Card Workshop）** 的兴趣！本项目刻意保持 **零第三方构建工具、零 `npm` 运行时依赖**，让任何创作者都能开箱即用、一目了然地自行扩展。

## 本地开发环境

要求 **Node.js >= 20**（无需执行 `npm install`）：

```bash
git clone https://github.com/LORdDuk/novel-card-workshop.git
cd novel-card-workshop
node server.mjs
```

启动后可访问：
- 纯净空库：`http://127.0.0.1:4173/`
- 虚构演示沙盒：`http://127.0.0.1:4173/?demo=1`

## 开发规范

1. **保持零依赖原则**：不要引入第三方 `npm` 依赖或前端打包工具（如 Webpack / Vite / React）；服务端使用 Web Standard API 与 Node 20+ 原生能力，前端使用原生 ES Modules。
2. **代码风格**：使用 ES Modules（`.mjs` / `.js`）、2 空格缩进、单引号，保持与现有代码一致的紧凑纸墨极简视觉语言与无障碍属性（`aria-*`、WCAG AA 对比度）。
3. **测试先行**：运行全量自动化测试只需一条命令：
   ```bash
   npm test
   ```
   新增核心逻辑、安全守卫或 UI 结构调整，请在 `test/` 下补充 `node:test` 回归测试。
4. **严格脱敏**：示例与测试用例仅使用纯虚构设定，禁止包含真实个人小说草稿、真实域名或云平台账号/数据库 ID。

## Pull Request 检查清单

- [ ] 仅修改相关文件，未引入任何第三方依赖
- [ ] 本地运行 `npm test` 全部通过（`0` 失败、`0` 跳过）
- [ ] 已验证浅色与深色主题下的对比度及移动端 `<= 900px` 布局
- [ ] 未提交 `.env*`、`data/.workshop-*.local.json`、`data/media/` 或真实云端绑定 ID
- [ ] 相关行为变化已同步更新 `README.md` / `DEPLOY.md` / `CHANGELOG.md`
