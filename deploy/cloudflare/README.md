# NovaForge MCP —— Cloudflare Workers 部署

Deno Deploy 已停止接收新客户（无法创建新组织），远程端点改由 Cloudflare Workers 托管。

## 端点

- `POST /mcp` —— JSON-RPC 2.0（MCP）
- `GET /healthz` —— 健康检查
- `GET /mcp` —— SSE 握手（便于只支持 SSE 探测的客户端）

部署成功后的地址形如：`https://novaforge-mcp.<your-subdomain>.workers.dev/mcp`

## 客户端配置

```json
{
  "mcpServers": {
    "novaforge": {
      "url": "https://novaforge-mcp.<your-subdomain>.workers.dev/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

## 自动部署

`.github/workflows/cloudflare-deploy.yml`，需要两个仓库 Secret：

| Secret | 说明 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare 控制台 My Profile > API Tokens，用模板 Edit Cloudflare Workers |
| `CLOUDFLARE_ACCOUNT_ID` | 控制台首页右侧 Account ID（可选，wrangler 一般可自动识别） |

未配置 token 时工作流会成功结束并输出 notice，不执行部署。

## 本地手动部署（可选）

```bash
cd deploy/cloudflare
export CLOUDFLARE_API_TOKEN=...
npx wrangler@3 deploy
```

## 逻辑说明

`worker.ts` 与 `deploy/deno/main.ts` 逻辑一致，仅将 `Deno.serve` 换成 Workers 的 `export default { fetch }`。
技能内容按 raw.githubusercontent.com → cdn.jsdelivr.net → GitHub Contents API 三源依次回落读取，进程内缓存 5 分钟；任一源可用即可，避免单点不可达导致技能库为空。
