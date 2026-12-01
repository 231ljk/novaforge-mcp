# NovaForge MCP 远程服务（Deno Deploy）

服务端托管的只读 MCP 端点。客户端只填一个 URL，**不下载任何文件、不装 Python、不配路径**。

- 端点：`POST /mcp`（JSON-RPC 2.0，兼容 Streamable HTTP 的 POST 形态）
- 健康检查：`GET /healthz`
- 工具：`skill.list`、`skill.search`、`skill.get`、`docs.list`
- 资源：`resources/list` 返回 `skill://<name>/SKILL.md`，`resources/read` 读取正文
- 数据来源：直接读 `231ljk/novaforge-mcp` 仓库 `skills/` 目录，跟随仓库更新，无需重新部署

## 首次上线（一次性，3 步）

1. 打开 https://dash.deno.com/new ，用 GitHub 账号登录
2. 选择 "Deploy from GitHub" → 授权并选中仓库 `231ljk/novaforge-mcp`
   - Entrypoint 填：`deploy/deno/main.ts`
   - 分支：`main`
3. 项目创建后拿到域名，形如 `https://novaforge-mcp.deno.dev`

得到的客户端配置：

```json
{
  "mcpServers": {
    "novaforge": {
      "type": "http",
      "url": "https://novaforge-mcp.deno.dev/mcp"
    }
  }
}
```

## 之后自动部署

在 GitHub 仓库 Secrets 里加 `DENO_DEPLOY_TOKEN`（Deno Deploy → Account Settings → Access Tokens 生成），
`.github/workflows/deno-deploy.yml` 会在每次推送 `deploy/deno/**` 时自动上线。

## 本地自测

```bash
deno run --allow-net --allow-env deploy/deno/main.ts
curl -s http://localhost:8000/healthz
curl -s -X POST http://localhost:8000/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## 边界

远程端点只提供只读的文档 / 技能能力。文件写入、代码执行、设备控制、Home Assistant 调用这些需要宿主机的工具，
仍然走本地自托管（`python -m novaforge_mcp`）或你自己部署的服务器实例。