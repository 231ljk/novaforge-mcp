---
name: novaforge-client-setup
title: 让任意 AI 客户端用上 NovaForge 能力
description: 需要把 NovaForge MCP 服务与官方技能接入某个 AI 客户端时使用：Claude Code、Claude Desktop、Cursor、VS Code 系、ChatGPT、豆包、Marvis、微信开发者工具及自研 Agent。
version: 1.0.0
license: MIT
author: NovaForge
tags: [mcp, client, configuration, claude, chatgpt, marvis, wechat]
---

# 让任意 AI 客户端用上 NovaForge 能力

## 何时使用

- 用户问「这个 AI 能不能用你的工具 / 技能」
- 需要在某个客户端里配 `novaforge` 服务端或加载官方技能
- 客户端显示已连接但工具为空、技能不生效

## 一句话原则

所有客户端只认两种形态：**本地命令（stdio）** 或 **远程 URL（HTTP）**。技能则只认两种形态：**SKILL.md 文件目录** 或 **通过 MCP 工具读取正文**。任何客户端只要能连 MCP，就一定能用上技能，不需要原生支持 Skills。

## 标准配置（改两个路径即可）

```json
{
  "mcpServers": {
    "novaforge": {
      "command": "python",
      "args": ["-m", "novaforge_mcp", "--transport", "stdio"],
      "env": {
        "PYTHONPATH": "D:\\tools\\novaforge-mcp",
        "NOVAFORGE_MCP_WORKSPACE": "D:\\NovaForge",
        "NOVAFORGE_MCP_ALLOW_EXEC": "1"
      }
    }
  }
}
```

## 客户端对照

| 客户端 | 配置位置 | 形态 | 说明 |
|---|---|---|---|
| Claude Code | `claude mcp add ...` 或 `.mcp.json` | stdio / http | 项目级配置可提交共享；技能可直接放 `~/.claude/skills/<name>/SKILL.md` |
| Claude Desktop | `%APPDATA%\Claude\claude_desktop_config.json` | stdio | 改完必须完全退出重启 |
| Cursor | `~/.cursor/mcp.json` 或项目 `.cursor/mcp.json` | stdio | Settings → MCP 刷新 |
| Cline / Roo Code | `cline_mcp_settings.json` | stdio | 保存后自动重连 |
| ChatGPT | 连接器（开发者模式）填 `https://<域名>/mcp` | http | 必须公网 HTTPS，不可用 127.0.0.1；建议设 Bearer 令牌 |
| 豆包 | 无自定义入口 | — | 经支持 MCP 的宿主客户端接入，模型选豆包 |
| Marvis | 显式 config 注册（多一个 `cwd`） | stdio | 注册后状态应为 `authenticated` |
| 微信开发者工具 | AI 面板 MCP 设置 / 项目配置 | stdio | 服务名别与内置 `wechat-devtools` 重名 |
| 自研 Agent | 直接发 JSON-RPC | 两者皆可 | `POST /mcp`，`GET /health` 探活 |

## 技能如何被「所有 AI」用到

1. **原生技能客户端**（Claude Code / Claude Desktop）：把 `skills/<name>/` 整目录复制到客户端的技能目录（如 `~/.claude/skills/`），或直接指向仓库 `skills/` 目录。
2. **只支持 MCP 的客户端**：调 `skill.list` 看清单 → `skill.get` 取 `SKILL.md` 全文 → 作为上下文执行。正文里已含步骤与校验清单，等价于装上了技能。
3. **只能贴提示词的客户端**（部分网页版）：`skill.get` 拿到正文后整段粘进对话或自定义指令即可。

## 排错顺序

1. `python -m novaforge_mcp --describe` 能否列出工具与技能
2. 客户端配置里的 `PYTHONPATH` 是否指向**包含 `novaforge_mcp/` 包的目录**
3. `command` 是否在 PATH；Windows 下建议写 `python.exe` 绝对路径
4. 客户端是否真的重启（Desktop 类必须完全退出）
5. HTTP 形态：`curl http://127.0.0.1:8737/health` 是否 200；公网是否带令牌

## 常见坑

- **npx / uvx 是 `.cmd`**：Windows 下要用 `cmd /c` 包一层；本服务端直接用 `python.exe`，无此问题。
- **`~/.claude/skills` 只认目录内的 `SKILL.md`**：文件名大小写与目录名都要对。
- **远程连接器没有鉴权就是后门**：公网暴露必须设 `NOVAFORGE_MCP_TOKEN`，并限制工作区目录。
- **别把多个客户端的配置互相复制**：字段名不同（如 Marvis 的 `cwd`、Continue 的数组结构），逐客户端核对。

## 参考

- 完整配置文档：https://231ljk.github.io/NovaForge-Studio/mcp.html
- 技能库：https://github.com/231ljk/novaforge-mcp/tree/main/skills
