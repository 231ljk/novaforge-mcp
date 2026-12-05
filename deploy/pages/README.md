---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 698792bbe4e82ee6ccb56d3c5baba08b_85d33b40f07a11f1aa8b525400dc9a98
    ReservedCode1: SDntm180yOtXpVOn0HxpC9dS1hJgasckkCUV4TU50YR4WCm6EmXTj39xde5RRw00uAO3mG8GsyxDrpBiSTYdudTakLlqeHKgiCmuixoAxZbxN0plaMy4q1PUv5ABPFCiYeuKbPcVgrORa4qSRrCBh+10jQ6QsClO0QUNO1csyBk2w1y8GO5vZOMa1pc=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 698792bbe4e82ee6ccb56d3c5baba08b_85d33b40f07a11f1aa8b525400dc9a98
    ReservedCode2: SDntm180yOtXpVOn0HxpC9dS1hJgasckkCUV4TU50YR4WCm6EmXTj39xde5RRw00uAO3mG8GsyxDrpBiSTYdudTakLlqeHKgiCmuixoAxZbxN0plaMy4q1PUv5ABPFCiYeuKbPcVgrORa4qSRrCBh+10jQ6QsClO0QUNO1csyBk2w1y8GO5vZOMa1pc=
---

# NovaForge MCP — Cloudflare Pages Functions 部署

生产端点：`https://novaforge-mcp.pages.dev`
MCP 地址（客户端填写）：`https://novaforge-mcp.pages.dev/mcp`

## 为什么从 Workers 迁到 Pages Functions

`*.workers.dev` 在部分网络（含当前本机）TLS 被阻断，无法访问；`*.pages.dev` 同一网络可正常握手与访问。
服务端逻辑、鉴权体系、KV 绑定完全不变，只更换承载平台与域名。

## 目录结构

```
deploy/pages/
├── wrangler.toml            # Pages 项目配置（构建输出目录 + KV 绑定，CI 部署依赖）
├── functions/
│   ├── [[path]].ts          # 通配 Pages Function 入口，转交 _core
│   ├── _core.ts             # 鉴权 + MCP + KV 全部核心逻辑（与 Workers 版同源，v0.4.0）
│   └── _entry.ts            # 本地打包入口（生成 public/_worker.js 用）
└── public/
    ├── index.html           # 说明页
    └── _worker.js           # esbuild 打包产物（Advance 模式单文件 Worker，部署时上传）
```

## 已配置的云端资源

| 项目 | 值 |
| --- | --- |
| Pages 项目 | `novaforge-mcp`（id `01c7251e-0737-443f-a0de-696a0d080596`） |
| 生产分支 | `main` |
| 域名 | `novaforge-mcp.pages.dev` |
| KV 绑定 | `NF_BINDINGS` → namespace `9a947591e05b4614946caf56b67cbc5b`（`novaforge-mcp-bindings`） |
| 环境变量 | `NOVAFORGE_MCP_SIGN_KEY`（secret_text，Pages 专属签名密钥）、`TOKEN_TTL_DAYS=90` |
| API Token 权限 | 帐户.Cloudflare Pages（编辑）、帐户.Workers KV 存储（编辑）、帐户.Workers 脚本（编辑）、帐户.帐户设置（读取） |

注意：Pages 项目的 `NOVAFORGE_MCP_SIGN_KEY` 与 Workers 版密钥不同。桌面端/移动端/鸿蒙端令牌需从 Pages 端点重新换签一次（`POST /v1/ai/sign`），旧 Workers 签发的令牌在 Pages 端验签失败。

## 部署方式

### 方式 A：wrangler（网络正常的环境 / CI）

```bash
npx wrangler@4 pages deploy public --project-name novaforge-mcp --branch main
```

CI（`.github/workflows/cloudflare-pages-deploy.yml`）即走这条路径：校验 token → 确保项目存在 →
`wrangler pages deploy` → 强制鉴权探针 → 清理探针 KV。

**KV 绑定必须写在 `wrangler.toml` 里**：`wrangler pages deploy` 会用仓库内配置覆盖项目级
deployment config，只在控制台 / API 配的绑定会被清掉，端点随即退化为 `binding=stateless`
（令牌仍强制校验，但邮箱↔AI 绑定与吊销失效）。2026-12-05 首次 CI 部署即踩过该坑，`/healthz`
从 `binding=kv` 变成 `binding=stateless`，加入 `[[kv_namespaces]]` 后恢复。

签名密钥 `NOVAFORGE_MCP_SIGN_KEY` 属于 Pages 项目 secret，不入库、不由 wrangler.toml 管理。

### 方式 B：Direct Upload API（curl，本机可用）

本机 Node 到 `api.cloudflare.com` 存在多 IP 间歇性连接超时，`wrangler pages deploy` 会卡在首个 API 请求，故改用 API 直传：

```bash
# 1. 打包 _worker.js
npx esbuild functions/_entry.ts --bundle --format=esm --target=es2022 --outfile=public/_worker.js

# 2. 生成 manifest（路径 → sha256 hex）
#    例：{"\/index.html":"<sha256>","\/_worker.js":"<sha256>"}

# 3. multipart 创建部署（manifest 为普通表单字段，文件为文件 part）
curl -X POST "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/pages/projects/novaforge-mcp/deployments" \
  -H "Authorization: Bearer <API_TOKEN>" \
  -F "branch=main" \
  -F "manifest=<manifest.json 的 JSON 字符串>" \
  -F "index.html=@public/index.html" \
  -F "_worker.js=@public/_worker.js"
```

`manifest` 必须是 multipart 表单字段；用 JSON body 提交会返回 `8000096 A "manifest" field was expected`。

## 验收结果（2026-12-05）

| 检查项 | 结果 |
| --- | --- |
| `GET /healthz` | 200 `{"ok":true,"version":"0.4.0","auth":"required","binding":"kv","sign":"ready"}` |
| `POST /mcp` 无令牌 | 401 `missing_token` |
| `POST /v1/ai/sign` | 200，返回 `nf1.<payload>.<sig>` |
| `POST /mcp` + Bearer（tools/list） | 200 |
| `POST /mcp` + Bearer（skills/list） | 200，count=5（技能从 GitHub raw 拉取正常） |
| `GET /v1/whoami` | 200，`binding:"kv"`，账号/设备绑定正确 |
| `POST /v1/ai/revoke` | 200，`revoked:ai_xxx` |
| 部署阶段 | `deploy:success` |
| 本机网络可达性 | 域名直连、IPv4、IPv6 均 200（workers.dev 仍不可达） |

测试数据已清理：探针写入的 `em:` / `ai:` / `revoke:` 键已从 KV 批量删除。

## 已知问题

1. 本机到 Cloudflare 的 TCP 建连存在间歇性超时（约 1/5 概率），表现为首次请求超时、重试即成功。客户端建议保留一次重试。
2. `POST /v1/ai/revoke` 是按 aiId 全局拉黑：同一邮箱撤销后，重新换签仍返回 `token_revoked`，需人工删除 `revoke:<aiId>` 键才能恢复。
3. 已完成（2026-12-05）：`deploy/cloudflare` 标记弃用，CI 换成 `.github/workflows/cloudflare-pages-deploy.yml`；README 与客户端示例的默认地址已切到 `https://novaforge-mcp.pages.dev/mcp`。
*（内容由AI生成，仅供参考）*
