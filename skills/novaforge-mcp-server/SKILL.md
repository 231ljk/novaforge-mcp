---
name: novaforge-mcp-server
title: NovaForge MCP 服务端开发
description: 开发、扩展或排查 NovaForge MCP 服务端时使用：新增 JSON-RPC 工具、改 stdio/HTTP 传输、配沙箱与命令白名单、写冒烟测试、接客户端。
version: 1.0.0
license: MIT
author: NovaForge
tags: [mcp, json-rpc, python, tool-server, stdio, http]
---

# NovaForge MCP 服务端开发

## 何时使用

- 需要给 NovaForge MCP 服务端新增一个工具（如 `skill.list`、`device.set`）
- 需要在零依赖前提下实现或修改 MCP 协议层（`initialize` / `tools/list` / `tools/call`）
- 需要新增传输方式（stdio、Streamable HTTP），或调整 HTTP 路由与鉴权
- 客户端连上了但工具没出现、参数校验报错、工具返回异常
- 要为新工具补冒烟测试与 CI

## 不适用

- 只是想让某个客户端接上现有服务端 → 用 `novaforge-client-setup` 类流程，不要改代码
- 需要官方 Python SDK（`mcp` 包）的高级能力（sampling、roots、progress）→ 本服务端是零依赖精简实现，超出范围要单独立项

## 前置条件

- Python 3.10+
- 目标环境可能没有外网（PyPI 不通），因此**默认只用标准库**：不要引入 httpx / uvicorn / starlette / pydantic
- 先跑一遍 `python tests/smoke_test.py`，确认基线全绿再改

## 工作流程

1. **定工具契约**：先写 `inputSchema`（JSON Schema），必填项与取值上限一次写死，再写实现。参数校验靠 schema + 实现内二次校验，不信任客户端。
2. **实现放 `tools.py`**：每个工具一个函数，签名统一 `fn(args: Dict[str, Any]) -> Dict[str, Any]`，异常只抛 `ToolError`，由协议层转成 `isError: true`。
3. **注册两处**：`tool_specs.py` 的 `TOOLS` 列表加 schema；`tools.py` 的 `DISPATCH` 字典加函数引用。漏一处就会出现「列表里有、调用不存在」。
4. **能力声明**：`protocol.py` 的 `initialize` 里，`capabilities.tools.listChanged` 与实际是否支持动态变更保持一致；`describe()` 返回的工具数应与 `TOOLS` 长度相等。
5. **安全边界**：文件类工具必须走 `security.resolve_in_workspace`，路径 `resolve()` 后校验是否在工作区内；敏感段（`.ssh` `.git` `.env` `credentials` `secrets`）一律拒；命令类工具开关默认关闭，首 token 走白名单。
6. **补测试**：`tests/smoke_test.py` 里加正向、越界、非法参数三类断言，覆盖协议层与 HTTP 层各一次。
7. **验证**：`python -m novaforge_mcp --describe`、`python tests/smoke_test.py`、`curl -s http://127.0.0.1:8737/health`。

## 工具实现约定

```python
def my_tool(args: Dict[str, Any]) -> Dict[str, Any]:
    name = str(args.get("name") or "").strip()
    if not name or "/" in name or "\\" in name or ".." in name:
        raise ToolError("invalid name")
    path = resolve_in_workspace(name)          # 沙箱
    if not path.exists():
        raise ToolError(f"not found: {name}")
    return {"name": name, "content": truncate(path.read_text(encoding="utf-8"))}
```

返回值保持**结构化**：小对象放字段，长文本放 `content` 并截断到 `MAX_OUTPUT_CHARS`，便于客户端渲染。

## 校验清单

- [ ] `python -m novaforge_mcp --describe` 的 `tools` 数量 = `TOOLS` 长度
- [ ] 新工具在 `tools/list` 中出现，且 `inputSchema` 可被 JSON Schema 校验
- [ ] 非法参数返回 error 而不是 500 / 堆栈
- [ ] 越界路径、敏感路径、未配置后端三种情况都有明确错误文案
- [ ] `tests/smoke_test.py` 全 PASS
- [ ] stdio 与 HTTP 两种传输都能调用到新工具

## 常见坑

- **通知消息不能回包**：`notifications/*` 必须返回 `None`，HTTP 层回 202。回包会让 strict 客户端直接断连。
- **HTTP 用无状态实现**：只处理 `POST /mcp`；`GET /mcp` 回 405（不实现 SSE），`DELETE /mcp` 回 204。客户端若强依赖 SSE，需要在文档里说明能力边界。
- **Windows 命令白名单**：`C:\...\python.exe` 要先取文件名再去 `.exe` 再比对，否则永远不命中。
- **禁止 shell 链式**：命令里出现 `&&` `||` `|` `>` `<` 一律拒绝，避免绕过白名单。
- **输出脱敏**：命令输出含 `password` / `token=` / `api_key` 的行整体替换，别逐词替换。
- **协议版本**：默认 `2025-06-18`，同时接受 `2025-03-26`、`2024-11-05`，客户端传老版本不要报错。

## 参考

- 仓库：https://github.com/231ljk/novaforge-mcp
- 客户端配置：https://231ljk.github.io/NovaForge-Studio/mcp.html
- 官方规范：Model Context Protocol（JSON-RPC 2.0 子集）
