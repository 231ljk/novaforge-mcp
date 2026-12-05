> **已弃用（2026-12-05）**：本机与部分网络对 `*.workers.dev` 存在 DNS 污染与 TLS 重置，生产端点已迁移到 Cloudflare Pages Functions，见 `deploy/pages/README.md`。本目录仅保留 Workers 源码作历史参考，CI 不再部署。

# NovaForge MCP —— Cloudflare Workers 部署

Deno Deploy 已停止接收新客户（无法创建新组织），远程端点改由 Cloudflare Workers 托管。

**v0.4 起强制令牌校验**：`/mcp` 不带有效令牌一律 `401`，公开只读模式已关闭。令牌由 NovaForge 软件内签发，但**签名只能向服务端换取**，服务端凭签名判定这次调用属于哪个邮箱账号、哪个 AI。

## 端点

| 端点 | 方法 | 令牌 | 说明 |
| --- | --- | --- | --- |
| `/mcp` | POST | 必需 | JSON-RPC 2.0（MCP） |
| `/mcp` | GET | 必需 | SSE 握手 |
| `/mcp` | DELETE | 必需 | 结束 MCP 会话，返回 204 |
| `/healthz` | GET | 公开 | 健康检查，返回 `auth`、`binding`、`sign` 状态 |
| `/v1/ai/sign` | POST | 公开 | 用已登录邮箱换令牌签名（不返回账号密码，只返回签名与绑定结果） |
| `/v1/whoami` | GET | 必需 | 查当前令牌背后的邮箱账号与设备列表 |
| `/v1/ai/revoke` | POST | 必需 | 吊销该 AI 的全部令牌 |

线上地址：`https://novaforge-mcp.novaforge-mcp.workers.dev/mcp`（健康检查 `/healthz`）

### 当前生产状态（2026-12-05 验证）

| 项目 | 状态 |
| --- | --- |
| Worker 版本 | `0.4.0`（`/healthz` 返回 `auth=required`、`sign=ready`） |
| 绑定存储 | `binding=kv`，KV namespace `novaforge-mcp-bindings` / id `9a947591e05b4614946caf56b67cbc5b` |
| 鉴权 | 无令牌 `401`、伪造令牌 `401`、正确令牌 `200` |
| 技能数 | `skill.list` 返回 5 个 |
| 归属可查 | `ai.whoami` 与 `/v1/whoami` 均返回 `binding=kv` 且能反查邮箱账号 |

该 namespace id 已固化在 `wrangler.toml`，CI 会用同名 namespace 复用或创建，两者保持一致；CI 探针结束后会自动删除探针写入的 `em:`/`ai:` 键，不会占用真实账号的绑定名额。

## 令牌结构

```
nf1.<payloadB64>.<signature>
```

- `payloadB64` = base64url(JSON `{"v":1,"sub":"ai_xxxxxxxxxxxxxxxx","emh":"<邮箱哈希前16位>","dev":"<设备ID>","iat":<秒>,"exp":<秒>}`)
- `signature` = hex(HMAC-SHA256(密钥, `"nf1." + payloadB64`))，密钥只存在于 Worker Secret `NOVAFORGE_MCP_SIGN_KEY`

服务端校验顺序：格式 → HMAC 常量时间比对 → 版本/字段合法性 → 过期 → 吊销表。任何一步失败返回 `401`，并在响应头带 `WWW-Authenticate: Bearer`。

**令牌里不放明文邮箱**：`sub` 是 AI 身份（`ai_` + sha256(email|novaforge-ai) 前 16 位），`emh` 只是邮箱哈希片段；邮箱与 AI 的对应关系保存在 KV 绑定表，只有服务端能查。

## 账号与 AI 的同源绑定

```
邮箱账号（身份根，用户在软件里登录的唯一账号）
   └── AI 身份 ai_xxxxxxxxxxxxxxxx  （一账号一 AI，由邮箱确定性派生，换设备不变）
          ├── 设备 1（deviceId / 名称 / 首次绑定时间）
          └── 设备 2 ...（上限 8 台，超出需先在旧设备重置或吊销）
```

- 绑定表：KV namespace `novaforge-mcp-bindings`，`em:<email>` 存整条记录，`ai:<aiId>` 存反查索引，`revoke:<aiId>` 存吊销时间戳。
- 同一邮箱再次换签名，派生出的 `aiId` 必然相同 → 服务端据此确认“这次调用就是挂在那个账号下的那一个 AI”。
- 客户端若塞入与邮箱不匹配的 `aiId`，返回 `409 ai_id_mismatch`，不会创建第二条身份。
- 未绑定 KV 时服务端降级为 `stateless`：签名校验照常强制，但唯一性约束与吊销不生效（`/healthz` 的 `binding` 字段会显示 `stateless`）。

## 客户端配置

```json
{
  "mcpServers": {
    "novaforge": {
      "url": "https://novaforge-mcp.novaforge-mcp.workers.dev/mcp",
      "headers": { "Authorization": "Bearer nf1.xxx.yyy" }
    }
  }
}
```

令牌在软件内获取：电脑端「设置 → MCP 服务（云端实例）→ 复制令牌」，手机端同样入口。**不支持留空 headers**——留空会 401。

## 自动部署

`.github/workflows/cloudflare-deploy.yml`，需要三个仓库 Secret：

| Secret | 说明 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | 控制台 My Profile > API Tokens，模板 Edit Cloudflare Workers（需含 Workers KV Storage 写权限才能启用绑定表） |
| `CLOUDFLARE_ACCOUNT_ID` | 控制台首页右侧 Account ID |
| `NOVAFORGE_MCP_SIGN_KEY` | 令牌签名密钥，64 位十六进制随机串；缺失时工作流直接失败，因为服务端无法签发/校验令牌 |

工作流步骤：校验 token → 确保 workers.dev 子域 → 复用或创建 KV namespace 并写入绑定 → `wrangler deploy` → `wrangler secret put NOVAFORGE_MCP_SIGN_KEY` → 鉴权探针 → 清理探针绑定。

鉴权探针会验证四件事，任一不满足即失败：

1. `/healthz` 返回 `200` 且 `auth=required`、`sign=ready`；
2. 无令牌 `POST /mcp` 返回 `401`（若返回 200 说明端点仍是公开可读，直接红）；
3. 错误令牌返回 `401`；
4. `/v1/ai/sign` 换到令牌后，`/mcp` 的 `skill.list`、`ai.whoami`、`/v1/whoami` 均 `200`，且 `ai.whoami` 返回的 AI 身份与令牌一致。

## 本地手动部署（可选）

```bash
cd deploy/cloudflare
export CLOUDFLARE_API_TOKEN=...
npx wrangler@4 deploy
echo "<64位hex>" | npx wrangler@4 secret put NOVAFORGE_MCP_SIGN_KEY
```

无 KV 也能跑（stateless 模式），但建议补上：

```bash
npx wrangler@4 kv namespace create novaforge-mcp-bindings
# 把返回的 id 填进 wrangler.toml 的 [[kv_namespaces]]
```

## 逻辑说明

技能内容按 raw.githubusercontent.com → cdn.jsdelivr.net → GitHub Contents API 三源依次回落读取，进程内缓存 5 分钟；任一源可用即可，避免单点不可达导致技能库为空。

只读工具 4 个：`skill.list`、`skill.search`、`skill.get`、`ai.whoami`。远程端点不暴露任何写工作区能力。