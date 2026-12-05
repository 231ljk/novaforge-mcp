# NovaForge MCP —— Cloudflare Workers 部署

Deno Deploy 已停止接收新客户（无法创建新组织），远程端点改由 Cloudflare Workers 托管。

## 端点

- `POST /mcp` —— JSON-RPC 2.0（MCP）
- `GET /healthz` —— 健康检查
- `GET /mcp` —— SSE 握手（便于只支持 SSE 探测的客户端）

线上地址：`https://novaforge-mcp.novaforge-mcp.workers.dev/mcp`（健康检查 `https://novaforge-mcp.novaforge-mcp.workers.dev/healthz`）

自建时地址形如：`https://<worker>.<subdomain>.workers.dev/mcp`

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
| `CLOUDFLARE_ACCOUNT_ID` | 控制台首页右侧 Account ID |

首次部署前账号需注册一次 `workers.dev` 子域名；工作流里的 `Ensure workers.dev subdomain` 步骤会自动完成注册。

未配置 token 时工作流会成功结束并输出 notice，不执行部署。

## 本地手动部署（可选）

```bash
cd deploy/cloudflare
export CLOUDFLARE_API_TOKEN=...
npx wrangler@4 deploy
```

## 逻辑说明

`worker.ts` 与 `deploy/deno/main.ts` 逻辑一致，仅将 `Deno.serve` 换成 Workers 的 `export default { fetch }`。
技能内容按 raw.githubusercontent.com → cdn.jsdelivr.net → GitHub Contents API 三源依次回落读取，进程内缓存 5 分钟；任一源可用即可，避免单点不可达导致技能库为空。
