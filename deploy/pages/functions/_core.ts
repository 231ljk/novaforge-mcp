// NovaForge MCP 远程服务端（核心逻辑，Workers / Pages Functions 共用）v0.4.0
// 变更要点（v0.4）：强制令牌校验 + 服务端签名背书 + 账号/AI 同源绑定
//  - 令牌仍由软件内签发（客户端本地拼装 nf1.<payload>.<sig>），但签名只能向本服务换取；
//  - 签名密钥只存在于 Worker Secret（NOVAFORGE_MCP_SIGN_KEY），客户端拿不到；
//  - 校验通过后从令牌解出 AI 身份（ai_xxx），据此判定这次调用属于哪个账号、放进哪个 AI 上下文；
//  - 绑定表存在 KV（NF_BINDINGS）：邮箱 → AI 身份唯一映射，一个邮箱只允许一个 AI、最多 8 台设备；
//  - /mcp 无令牌或令牌无效一律 401，公开只读模式已关闭。
// 端点：POST /mcp（JSON-RPC 2.0）、GET /healthz（公开）、POST /v1/ai/sign、GET /v1/whoami、POST /v1/ai/revoke

const REPO = "231ljk/novaforge-mcp";
const BRANCH = "main";
const RAW_BASE = "https://raw.githubusercontent.com/" + REPO + "/" + BRANCH + "/";
const CDN_BASE = "https://cdn.jsdelivr.net/gh/" + REPO + "@" + BRANCH + "/";
const API_BASE = "https://api.github.com/repos/" + REPO + "/contents/";

const SERVICE = "novaforge-mcp-remote";
const VERSION = "0.4.0";
const TOKEN_PREFIX = "nf1";
const DEFAULT_TTL_SEC = 90 * 24 * 3600;
const MAX_DEVICES = 8;

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, authorization, mcp-protocol-version",
  "access-control-allow-methods": "POST, GET, DELETE, OPTIONS",
};

interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

interface Env {
  NOVAFORGE_MCP_SIGN_KEY?: string;
  NF_BINDINGS?: KV;
  TOKEN_TTL_DAYS?: string;
}

type Claims = { v: number; sub: string; emh: string; dev: string; iat: number; exp: number };

type SkillMeta = { name: string; title: string; summary: string; tags: string[]; path: string };

const te = new TextEncoder();
const td = new TextDecoder();

// ---------------------------------------------------------------- 基础编解码

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s: string): Uint8Array {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b.length % 4 ? "=".repeat(4 - (b.length % 4)) : "";
  const bin = atob(b + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hex(bytes: ArrayBuffer | Uint8Array): string {
  const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < a.length; i++) s += a[i].toString(16).padStart(2, "0");
  return s;
}

function ctEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(input: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", te.encode(input)));
}

async function hmacHex(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", te.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, te.encode(msg)));
}

// ---------------------------------------------------------------- 身份

function normEmail(email: string): string {
  return String(email || "").trim().toLowerCase();
}

function validEmail(email: string): boolean {
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) && email.length <= 254;
}

/** 与桌面端/移动端完全一致的派生规则：ai_ + sha256(email|novaforge-ai) 前 16 位 hex */
async function deriveAiId(email: string): Promise<string> {
  return "ai_" + (await sha256Hex(normEmail(email) + "|novaforge-ai")).slice(0, 16);
}

// ---------------------------------------------------------------- 令牌

function signKey(env: Env): string {
  return String(env.NOVAFORGE_MCP_SIGN_KEY || "").trim();
}

function ttlSec(env: Env): number {
  const d = Number(env.TOKEN_TTL_DAYS || "");
  return Number.isFinite(d) && d > 0 ? Math.min(Math.floor(d * 86400), 365 * 86400) : DEFAULT_TTL_SEC;
}

async function makeToken(env: Env, email: string, deviceId: string): Promise<{ token: string; payload: Claims; payloadB64: string; signature: string; emailHash: string }> {
  const key = signKey(env);
  if (!key) throw new Error("sign_key_missing");
  const aiId = await deriveAiId(email);
  const emh = (await sha256Hex(normEmail(email) + "|novaforge-email")).slice(0, 16);
  const now = Math.floor(Date.now() / 1000);
  const payload: Claims = { v: 1, sub: aiId, emh, dev: deviceId, iat: now, exp: now + ttlSec(env) };
  const payloadB64 = b64url(te.encode(JSON.stringify(payload)));
  const signature = await hmacHex(key, TOKEN_PREFIX + "." + payloadB64);
  // 客户端本地拼装同样的字符串即可；这里同时给出成品，便于自测与 CI
  return { token: TOKEN_PREFIX + "." + payloadB64 + "." + signature, payload, payloadB64, signature, emailHash: emh };
}

async function verifyToken(env: Env, raw: string): Promise<{ ok: boolean; claims?: Claims; error?: string }> {
  const key = signKey(env);
  if (!key) return { ok: false, error: "sign_key_missing" };
  const tok = String(raw || "").trim();
  if (!tok) return { ok: false, error: "missing_token" };
  const parts = tok.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return { ok: false, error: "malformed_token" };
  const [, payloadB64, signature] = parts;
  let expect: string;
  try {
    expect = await hmacHex(key, TOKEN_PREFIX + "." + payloadB64);
  } catch (_) {
    return { ok: false, error: "sign_error" };
  }
  if (!ctEq(expect, signature)) return { ok: false, error: "bad_signature" };
  let claims: Claims;
  try {
    claims = JSON.parse(td.decode(unb64url(payloadB64))) as Claims;
  } catch (_) {
    return { ok: false, error: "malformed_token" };
  }
  if (!claims || claims.v !== 1 || !claims.sub || !claims.exp) return { ok: false, error: "malformed_token" };
  if (!/^ai_[a-f0-9]{16}$/.test(claims.sub)) return { ok: false, error: "malformed_token" };
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(claims.dev || "")) return { ok: false, error: "malformed_token" };
  if (claims.exp * 1000 < Date.now()) return { ok: false, error: "token_expired" };
  if (claims.iat * 1000 > Date.now() + 300000) return { ok: false, error: "malformed_token" };
  if (env.NF_BINDINGS) {
    try {
      const revoked = await env.NF_BINDINGS.get("revoke:" + claims.sub);
      if (revoked) return { ok: false, error: "token_revoked" };
    } catch (_) { /* KV 抖动不阻断签名校验 */ }
  }
  return { ok: true, claims };
}

// ---------------------------------------------------------------- 绑定（邮箱 ↔ AI 唯一映射）

type BindDevice = { id: string; name: string; at: number };
type BindRecord = { email: string; aiId: string; devices: BindDevice[]; boundAt: number; lastAt: number };

async function readBinding(env: Env, email: string): Promise<BindRecord | null> {
  if (!env.NF_BINDINGS) return null;
  try {
    const raw = await env.NF_BINDINGS.get("em:" + normEmail(email));
    return raw ? (JSON.parse(raw) as BindRecord) : null;
  } catch (_) {
    return null;
  }
}

async function writeBinding(env: Env, rec: BindRecord): Promise<boolean> {
  if (!env.NF_BINDINGS) return false;
  try {
    const body = JSON.stringify(rec);
    await env.NF_BINDINGS.put("em:" + normEmail(rec.email), body);
    await env.NF_BINDINGS.put("ai:" + rec.aiId, JSON.stringify({ email: rec.email, aiId: rec.aiId, boundAt: rec.boundAt }));
    return true;
  } catch (_) {
    return false;
  }
}

// ---------------------------------------------------------------- 技能库（只读）

let cache: { at: number; skills: SkillMeta[] } = { at: 0, skills: [] };

function b64ToUtf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function fetchText(path: string): Promise<string> {
  const urls = [RAW_BASE + path, CDN_BASE + path, API_BASE + path + "?ref=" + BRANCH];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { "user-agent": "novaforge-mcp-remote" } });
      if (!r.ok) continue;
      if (u.indexOf(API_BASE) === 0) {
        const j = (await r.json()) as { content?: string; encoding?: string };
        if (!j || !j.content) continue;
        return b64ToUtf8(j.content);
      }
      return await r.text();
    } catch (_) { /* 尝试下一个源 */ }
  }
  return "";
}

async function listSkillNames(): Promise<string[]> {
  const idx = await fetchText("skills/INDEX.json");
  if (idx) {
    try {
      const j = JSON.parse(idx) as { skills?: Array<{ name?: string }> };
      const names = (j.skills || []).map((s) => String((s && s.name) || "")).filter((n) => /^[a-z0-9-]+$/.test(n));
      if (names.length > 0) return names;
    } catch (_) { /* 落到目录列举 */ }
  }
  try {
    const r = await fetch(API_BASE + "skills?ref=" + BRANCH, { headers: { "user-agent": "novaforge-mcp-remote" } });
    if (r.ok) {
      const list = (await r.json()) as Array<{ name: string; type: string }>;
      const dirs = list.filter((x) => x.type === "dir").map((x) => x.name).filter((n) => /^[a-z0-9-]+$/.test(n));
      if (dirs.length > 0) return dirs;
    }
  } catch (_) { /* 忽略 */ }
  return [];
}

async function loadSkills(): Promise<SkillMeta[]> {
  if (cache.skills.length > 0 && Date.now() - cache.at < 300000) return cache.skills;
  const names = await listSkillNames();
  const out: SkillMeta[] = [];
  for (const d of names) {
    const md = await readSkill(d);
    if (!md) continue;
    out.push(metaFrom(d, md));
  }
  if (out.length > 0) cache = { at: Date.now(), skills: out };
  return out.length > 0 ? out : cache.skills;
}

async function readSkill(name: string): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(name)) return "";
  return await fetchText("skills/" + name + "/SKILL.md");
}

function metaFrom(name: string, md: string): SkillMeta {
  const lines = md.split("\n");
  let title = name;
  const fm = md.match(/^---\n([\s\S]*?)\n---/);
  if (fm) {
    const tn = fm[1].match(/name:\s*(.+)/);
    if (tn) title = tn[1].trim();
  }
  const h1 = lines.find((l) => l.startsWith("# "));
  if (h1) title = h1.replace(/^#\s+/, "").trim();
  const body = md.replace(/^---\n[\s\S]*?\n---/, "");
  const para = body.split("\n").find((l) => l.trim().length > 24 && !l.trim().startsWith("#") && !l.trim().startsWith("|"));
  return {
    name,
    title,
    summary: (para || "").trim().slice(0, 160),
    tags: name.split("-").slice(1),
    path: "skill://" + name + "/SKILL.md",
  };
}

const TOOLS = [
  {
    name: "skill.list",
    description: "列出 NovaForge 官方技能库里的全部 SKILL.md 技能（名称、标题、摘要、标签）。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "skill.search",
    description: "按关键词检索官方技能，匹配名称、标题、摘要与正文。",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "关键词，例如 ha、esp32、android" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "skill.get",
    description: "读取某个技能的 SKILL.md 完整正文。",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "技能名，例如 novaforge-ha-integration" } },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "ai.whoami",
    description: "返回本次令牌对应的邮箱账号与 AI 身份归属（AI 挂在哪个账号下、绑定了几台设备）。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
] as const;

async function callTool(env: Env, name: string, args: Record<string, unknown>, ctx: Claims) {
  if (name === "skill.list") {
    const skills = await loadSkills();
    return { content: [{ type: "text", text: JSON.stringify({ count: skills.length, skills }, null, 2) }] };
  }
  if (name === "skill.search") {
    const q = String(args.query || "").toLowerCase();
    const skills = await loadSkills();
    const hits = [];
    for (const s of skills) {
      const md = (await readSkill(s.name)).toLowerCase();
      if (s.name.includes(q) || s.title.toLowerCase().includes(q) || md.includes(q)) hits.push(s);
    }
    return { content: [{ type: "text", text: JSON.stringify({ query: q, count: hits.length, skills: hits }, null, 2) }] };
  }
  if (name === "skill.get") {
    const n = String(args.name || "");
    const md = await readSkill(n);
    if (!md) throw new Error("skill not found: " + n);
    return { content: [{ type: "text", text: md }] };
  }
  if (name === "ai.whoami") {
    const rec = ctx.emh ? await findBindingByAi(env, ctx.sub) : null;
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              aiId: ctx.sub,
              deviceId: ctx.dev,
              account: rec ? rec.email : null,
              boundAt: rec ? rec.boundAt : null,
              devices: rec ? rec.devices.map((d) => ({ name: d.name, at: d.at })) : [],
              expiresAt: ctx.exp * 1000,
              scope: "read-only",
            },
            null,
            2,
          ),
        },
      ],
    };
  }
  throw new Error("unknown tool: " + name);
}

async function findBindingByAi(env: Env, aiId: string): Promise<BindRecord | null> {
  if (!env.NF_BINDINGS) return null;
  try {
    const raw = await env.NF_BINDINGS.get("ai:" + aiId);
    if (!raw) return null;
    const j = JSON.parse(raw) as { email?: string };
    if (!j.email) return null;
    return await readBinding(env, j.email);
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------- JSON-RPC

type Rpc = { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> };

function ok(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}
function err(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function handleOne(env: Env, msg: Rpc, ctx: Claims) {
  const id = msg.id;
  const method = msg.method || "";
  if (method === "initialize") {
    return ok(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } },
      serverInfo: { name: SERVICE, version: VERSION },
      instructions:
        "NovaForge 远程 MCP：只读技能库与文档入口，托管在服务器上，客户端无需本地安装。" +
        "本次调用已通过令牌校验，AI 身份 " + ctx.sub + "，只读权限。",
    });
  }
  if (method === "ping") return ok(id, {});
  if (method === "tools/list") return ok(id, { tools: TOOLS });
  if (method === "tools/call") {
    const p = msg.params || {};
    try {
      const result = await callTool(env, String(p.name || ""), (p.arguments || {}) as Record<string, unknown>, ctx);
      return ok(id, result);
    } catch (e) {
      return err(id, -32603, String((e as Error).message || e));
    }
  }
  if (method === "resources/list") {
    const skills = await loadSkills();
    return ok(id, {
      resources: skills.map((s) => ({ uri: s.path, name: s.name, title: s.title, mimeType: "text/markdown" })),
    });
  }
  if (method === "resources/read") {
    const uri = String((msg.params || {}).uri || "");
    const name = uri.replace(/^skill:\/\//, "").replace(/\/SKILL\.md$/, "");
    const md = await readSkill(name);
    if (!md) return err(id, -32602, "resource not found: " + uri);
    return ok(id, { contents: [{ uri, mimeType: "text/markdown", text: md }] });
  }
  if (method === "prompts/list") return ok(id, { prompts: [] });
  if (method.startsWith("notifications/")) return null;
  return err(id, -32601, "method not found: " + method);
}

// ---------------------------------------------------------------- HTTP 辅助

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS, ...extra },
  });
}

function unauthorized(error: string, message: string): Response {
  return json(
    {
      error,
      message,
      hint: "在 NovaForge 软件（电脑端或手机端）打开「设置 → MCP 服务」，复制令牌后填到客户端 headers.Authorization: Bearer <令牌>",
    },
    401,
    { "www-authenticate": 'Bearer realm="novaforge-mcp", error="invalid_token"' },
  );
}

function bearer(req: Request): string {
  const h = req.headers.get("authorization") || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

// ---------------------------------------------------------------- 路由

async function handler(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  if (url.pathname === "/healthz") {
    return json({
      ok: true,
      service: SERVICE,
      version: VERSION,
      auth: "required",
      binding: env.NF_BINDINGS ? "kv" : "stateless",
      sign: signKey(env) ? "ready" : "missing_secret",
    });
  }

  // 换签名：软件内已登录邮箱账号后调用，成功后本地拼装令牌
  if (url.pathname === "/v1/ai/sign") {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (!signKey(env)) return json({ error: "sign_key_missing", message: "服务端未配置签名密钥，无法签发令牌" }, 503);
    let body: { email?: string; aiId?: string; deviceId?: string; deviceName?: string };
    try {
      body = (await req.json()) as typeof body;
    } catch (_) {
      return json({ error: "bad_request", message: "请求体需为 JSON" }, 400);
    }
    const email = normEmail(body.email || "");
    if (!validEmail(email)) return json({ error: "invalid_email", message: "邮箱格式不正确" }, 400);
    const aiId = await deriveAiId(email);
    if (body.aiId && String(body.aiId) !== aiId) {
      return json({ error: "ai_id_mismatch", message: "AI 身份与邮箱不匹配，无法绑定", expected: aiId }, 409);
    }
    const deviceId = String(body.deviceId || "").trim();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(deviceId)) {
      return json({ error: "invalid_device", message: "deviceId 需为 6-64 位字母数字" }, 400);
    }
    const deviceName = String(body.deviceName || "未命名设备").trim().slice(0, 40);
    const now = Date.now();
    let binding = "stateless";
    let devices: BindDevice[] = [{ id: deviceId, name: deviceName, at: now }];

    if (env.NF_BINDINGS) {
      const rec = await readBinding(env, email);
      if (!rec) {
        const created: BindRecord = { email, aiId, devices, boundAt: now, lastAt: now };
        binding = (await writeBinding(env, created)) ? "kv" : "stateless";
      } else {
        if (rec.aiId !== aiId) return json({ error: "ai_id_conflict", message: "该邮箱已绑定其它 AI 身份" }, 409);
        const known = rec.devices.find((d) => d.id === deviceId);
        if (!known) {
          if (rec.devices.length >= MAX_DEVICES) {
            return json(
              { error: "device_limit", message: `该 AI 已绑定 ${MAX_DEVICES} 台设备，请先在旧设备上重置令牌或吊销` },
              409,
            );
          }
          rec.devices.push({ id: deviceId, name: deviceName, at: now });
        } else {
          known.name = deviceName;
        }
        rec.lastAt = now;
        binding = (await writeBinding(env, rec)) ? "kv" : "stateless";
        devices = rec.devices;
      }
    }

    const made = await makeToken(env, email, deviceId);
    return json({
      ok: true,
      binding,
      account: email,
      aiId,
      deviceId,
      deviceName,
      devices: devices.length,
      issuedAt: made.payload.iat * 1000,
      expiresAt: made.payload.exp * 1000,
      ttlSeconds: ttlSec(env),
      prefix: TOKEN_PREFIX,
      payload: made.payload,
      payloadB64: made.payloadB64,
      signature: made.signature,
      token: made.token,
      howToBuild: "token = 'nf1.' + payloadB64 + '.' + signature",
    });
  }

  // 归属查询：带着令牌来问「我这个 AI 挂在哪个账号下」
  if (url.pathname === "/v1/whoami") {
    const v = await verifyToken(env, bearer(req));
    if (!v.ok || !v.claims) return unauthorized(v.error || "invalid_token", "令牌校验未通过");
    const rec = await findBindingByAi(env, v.claims.sub);
    return json({
      ok: true,
      aiId: v.claims.sub,
      deviceId: v.claims.dev,
      account: rec ? rec.email : null,
      boundAt: rec ? rec.boundAt : null,
      devices: rec ? rec.devices.map((d) => ({ name: d.name, at: d.at })) : [],
      binding: env.NF_BINDINGS ? "kv" : "stateless",
      issuedAt: v.claims.iat * 1000,
      expiresAt: v.claims.exp * 1000,
      scope: "read-only",
    });
  }

  // 吊销：软件内「重置令牌」后可选择让旧令牌彻底作废
  if (url.pathname === "/v1/ai/revoke") {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const v = await verifyToken(env, bearer(req));
    if (!v.ok || !v.claims) return unauthorized(v.error || "invalid_token", "令牌校验未通过");
    if (!env.NF_BINDINGS) return json({ error: "binding_unavailable", message: "服务端未启用绑定存储，无法记录吊销" }, 503);
    try {
      await env.NF_BINDINGS.put("revoke:" + v.claims.sub, String(Date.now()));
    } catch (_) {
      return json({ error: "kv_write_failed" }, 500);
    }
    return json({ ok: true, revoked: v.claims.sub });
  }

  if (url.pathname !== "/mcp") {
    return json(
      {
        error: "not_found",
        message: "NovaForge MCP remote endpoint",
        endpoints: ["POST /mcp", "GET /healthz", "POST /v1/ai/sign", "GET /v1/whoami", "POST /v1/ai/revoke"],
      },
      404,
    );
  }

  // —— 以下全部要求有效令牌 ——
  const verified = await verifyToken(env, bearer(req));
  if (!verified.ok || !verified.claims) {
    return unauthorized(verified.error || "invalid_token", "缺少或无效的访问令牌");
  }
  const ctx = verified.claims;
  const trace: Record<string, string> = { "x-novaforge-ai": ctx.sub, "x-novaforge-device": ctx.dev };

  if (req.method === "DELETE") return new Response(null, { status: 204, headers: { ...CORS, ...trace } });

  if (req.method === "GET") {
    // SSE 握手：同样必须带令牌
    const body = new ReadableStream({
      start(c) {
        c.enqueue(te.encode(": " + SERVICE + " " + ctx.sub + "\n\n"));
      },
      cancel() {},
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache", ...CORS, ...trace },
    });
  }
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, trace);

  let payload: unknown;
  try {
    payload = await req.json();
  } catch (_) {
    return json(err(null, -32700, "parse error"), 400, trace);
  }
  const msgs = Array.isArray(payload) ? (payload as Rpc[]) : [payload as Rpc];
  const out = [];
  for (const m of msgs) {
    const r = await handleOne(env, m, ctx);
    if (r) out.push(r);
  }
  if (out.length === 0) return new Response(null, { status: 202, headers: { ...CORS, ...trace } });
  const body = Array.isArray(payload) ? out : out[0];
  return json(body, 200, trace);
}

export default {
  fetch: handler,
};