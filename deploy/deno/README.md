> DEPRECATED：Deno Deploy 已停止接收新客户，无法创建新组织/项目。远程端点改由 Cloudflare Workers 托管，见 `deploy/cloudflare/`。本文保留仅作历史记录。

# NovaForge MCP 远程服务（Deno Deploy）

服务端托管的只读 MCP 端点。客户端只填一个 URL，**不下载任何文件、不装 Python、不配路径**。

- 端点：`POST /mcp`（JSON-RPC 2.0，兼容 Streamable HTTP 的 POST 形态）
- 健康检查：`GET /healthz`
- 工具：`skill.list`、`skill.search`、`skill.get`
- 资源：`resources/list` 返回 `skill://<name>/SKILL.md`，`resources/read` 读取正文
- 数据来源：直接读 `231ljk/novaforge-mcp` 仓库 `skills/` 目录，跟随仓库更新，无需重新部署

这是一个 **MCP 技能服务**，不是文档处理或文档站服务；端点只暴露 MCP 工具与技能资源。

## 首次上线（一次性，3 步）

1. 打开 https://dash.deno.com/new ，用 GitHub 账号登录
2. 选择 "Deploy from GitHub" → 授权并选中仓库 `231ljk/novaforge-mcp`
   - Entrypoint 填：`deploy/deno/main.ts`
   - 分支：`main`
3. 创建完成后，在项目页复制它给出的真实地址

> **域名不要凭空假定**。Deno Deploy 实际给出的地址形如 `<project>.<org>.deno.net`（也支持自定义域名），
> `<project>.deno.dev` 这类预留写法不一定存在。请以项目页显示为准。

拿到真实地址后，用 `GET /healthz` 自检一次：

```bash
curl -s https://<project>.<org>.deno.net/healthz
```

返回 `{"ok":true,...}` 即表示端点已上线。

## 回填到官网（一处改动，10 个位置）

官网 `NovaForge-Studio` 仓库的 `mcp.html` 里，远程地址全部写成占位符：

```
https://<your-project>.deno.net/mcp
```

把这一串整体替换成你项目的真实地址（HTML 中转义形式为 `&lt;your-project&gt;.deno.net`），共 **10 处**，
分布在「远程接入」面板与 8 个客户端配置面板中。替换后推送，GitHub Pages 部署完成即生效。

## 之后自动部署

在仓库 Secrets 里加 `DENO_DEPLOY_TOKEN`（Deno Deploy → Account Settings → Access Tokens 生成），
`.github/workflows/deno-deploy.yml` 会在每次推送 `deploy/deno/main.ts`、`deploy/deno/deno.json`
或该 workflow 本身时自动上线。未配置 token 时不会触发，避免无关改动导致部署失败。

## 本地自测

```bash
deno run --allow-net --allow-env deploy/deno/main.ts
curl -s http://localhost:8000/healthz
curl -s -X POST http://localhost:8000/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## 边界

远程端点只提供只读的技能与资源能力。文件写入、代码执行、设备控制、Home Assistant 调用这些需要宿主机的工具，
仍然走本地自托管（`python -m novaforge_mcp`）或你自己部署的服务器实例。
