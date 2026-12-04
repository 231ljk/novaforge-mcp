---
name: novaforge-site-maintain
title: NovaForge 官网维护
description: 修改 NovaForge 官网（GitHub Pages 纯静态站）时使用：新增页面、双仓库按地区路由、下载直链与 SHA-256、导航一致性、部署后线上核验。
version: 1.0.0
license: MIT
author: NovaForge
tags: [github-pages, static-site, deployment, sha256, navigation]
---

# NovaForge 官网维护

## 何时使用

- 新增一个页面（MCP 服务、技能库、教程…）并接入导航
- 改下载卡片、版本号、SHA-256、系统要求表
- 调整国内 / 国外线路路由
- 上线后需要核验线上页面是否真的更新了

## 站点事实

- 仓库：`231ljk/NovaForge-Studio`，站点在 `site/` 目录，Pages 源为 `main` 分支根目录
- workflow：`Deploy download site + web app`，push `main` 触发，组装 `dist`（`site/` + `src/mobile/` → `/app/`）后部署
- 线上地址：`https://231ljk.github.io/NovaForge-Studio/<page>.html`
- 双仓库：GitHub `231ljk/NovaForge-Studio` 与 Gitee 镜像；页面按访客地区逐文件回退

## 工作流程

1. **以线上为准拉基线**：本地 `A:\ESP32软件开发\site` 可能与线上不一致。改页面前先用 GitHub API 拉线上对应文件，作为唯一基线。
2. **复用现有骨架**：新页面复用 `header.topbar` + `nav.nav` + `main` + `footer.section`，样式变量沿用 `style.css`（`--ink` `--muted` `--line` `--brand`）。页面专用 CSS/JS 写在页面内，避免影响下载页的 UA 路由逻辑。
3. **导航三处同步**：首页顶栏、首页页脚、同类子页面顶栏。加完用 grep 确认 `href="<新页>.html"` 出现在预期位置。
4. **下载直链纪律**：卡片主按钮必须指向 `releases/latest/download/<asset>` 真实资产名；旁边附一行 SHA-256；资产不存在就不要写。
5. **地区路由**：`urlFor(file)` 逻辑为「国内且 Gitee 有该资产 → Gitee，否则 GitHub」，逐文件判断，不做整站切换；分卷包只在 Gitee 存在 part1 时显示。
6. **推送**：用 GitHub API 走 blobs → tree（带 `base_tree`）→ commit → PATCH ref，或本地 git push。commit message 用 `feat(site): ...` / `fix(site): ...`。
7. **部署核验**：轮询 `GET /repos/231ljk/NovaForge-Studio/actions/runs` 直到目标 `head_sha` 的 run 为 `completed/success`；再 `Invoke-WebRequest` 拉线上 URL，检查状态码、`<title>`、关键段落与新增链接数量。

## 校验清单

- [ ] 新页面 HTTP 200，`<title>` 与描述正确，无模板残留占位
- [ ] 导航从首页可达（顶栏 + 页脚各至少一处）
- [ ] 所有代码块都有复制按钮且能复制完整内容
- [ ] 下载链接指向真实存在的资产，SHA-256 与实际文件一致
- [ ] 移动端 375px 宽度下不横向溢出
- [ ] 页面独立，无控制台报错；不依赖未上线的 JS 文件

## 常见坑

- **本机 `github.io` 直连可能被重置**：核验优先用 `api.github.com` + `Invoke-WebRequest`；`web_fetch` 抓不到时不要直接判定页面没更新。
- **`.nojekyll` 必须在**：否则 `_` 开头的目录会被 Jekyll 吞掉。
- **别覆盖本地未提交改动**：本地与线上有差异时，覆盖前先确认。
- **缓存**：改了 `assets/app.js` 要改引用处的 `?v=` 版本号，否则客户端吃旧缓存。
- **SHA 写错比不写更糟**：校验和是信任凭据，宁可留空也不要填一个未核对的哈希。

## 参考

- 线上站：https://231ljk.github.io/NovaForge-Studio/
- 视觉规范见技能 `novaforge-brand`
