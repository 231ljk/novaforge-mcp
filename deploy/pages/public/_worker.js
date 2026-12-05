// functions/_core.ts
var REPO = "231ljk/novaforge-mcp";
var BRANCH = "main";
var RAW_BASE = "https://raw.githubusercontent.com/" + REPO + "/" + BRANCH + "/";
var CDN_BASE = "https://cdn.jsdelivr.net/gh/" + REPO + "@" + BRANCH + "/";
var API_BASE = "https://api.github.com/repos/" + REPO + "/contents/";
var SERVICE = "novaforge-mcp-remote";
var VERSION = "0.4.0";
var TOKEN_PREFIX = "nf1";
var DEFAULT_TTL_SEC = 90 * 24 * 3600;
var MAX_DEVICES = 8;
var CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, authorization, mcp-protocol-version",
  "access-control-allow-methods": "POST, GET, DELETE, OPTIONS"
};
var te = new TextEncoder();
var td = new TextDecoder();
function b64url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s) {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b.length % 4 ? "=".repeat(4 - b.length % 4) : "";
  const bin = atob(b + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function hex(bytes) {
  const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < a.length; i++) s += a[i].toString(16).padStart(2, "0");
  return s;
}
function ctEq(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function sha256Hex(input) {
  return hex(await crypto.subtle.digest("SHA-256", te.encode(input)));
}
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", te.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, te.encode(msg)));
}
function normEmail(email) {
  return String(email || "").trim().toLowerCase();
}
function validEmail(email) {
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) && email.length <= 254;
}
async function deriveAiId(email) {
  return "ai_" + (await sha256Hex(normEmail(email) + "|novaforge-ai")).slice(0, 16);
}
function signKey(env) {
  return String(env.NOVAFORGE_MCP_SIGN_KEY || "").trim();
}
function ttlSec(env) {
  const d = Number(env.TOKEN_TTL_DAYS || "");
  return Number.isFinite(d) && d > 0 ? Math.min(Math.floor(d * 86400), 365 * 86400) : DEFAULT_TTL_SEC;
}
async function makeToken(env, email, deviceId) {
  const key = signKey(env);
  if (!key) throw new Error("sign_key_missing");
  const aiId = await deriveAiId(email);
  const emh = (await sha256Hex(normEmail(email) + "|novaforge-email")).slice(0, 16);
  const now = Math.floor(Date.now() / 1e3);
  const payload = { v: 1, sub: aiId, emh, dev: deviceId, iat: now, exp: now + ttlSec(env) };
  const payloadB64 = b64url(te.encode(JSON.stringify(payload)));
  const signature = await hmacHex(key, TOKEN_PREFIX + "." + payloadB64);
  return { token: TOKEN_PREFIX + "." + payloadB64 + "." + signature, payload, payloadB64, signature, emailHash: emh };
}
async function verifyToken(env, raw) {
  const key = signKey(env);
  if (!key) return { ok: false, error: "sign_key_missing" };
  const tok = String(raw || "").trim();
  if (!tok) return { ok: false, error: "missing_token" };
  const parts = tok.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return { ok: false, error: "malformed_token" };
  const [, payloadB64, signature] = parts;
  let expect;
  try {
    expect = await hmacHex(key, TOKEN_PREFIX + "." + payloadB64);
  } catch (_) {
    return { ok: false, error: "sign_error" };
  }
  if (!ctEq(expect, signature)) return { ok: false, error: "bad_signature" };
  let claims;
  try {
    claims = JSON.parse(td.decode(unb64url(payloadB64)));
  } catch (_) {
    return { ok: false, error: "malformed_token" };
  }
  if (!claims || claims.v !== 1 || !claims.sub || !claims.exp) return { ok: false, error: "malformed_token" };
  if (!/^ai_[a-f0-9]{16}$/.test(claims.sub)) return { ok: false, error: "malformed_token" };
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(claims.dev || "")) return { ok: false, error: "malformed_token" };
  if (claims.exp * 1e3 < Date.now()) return { ok: false, error: "token_expired" };
  if (claims.iat * 1e3 > Date.now() + 3e5) return { ok: false, error: "malformed_token" };
  if (env.NF_BINDINGS) {
    try {
      const revoked = await env.NF_BINDINGS.get("revoke:" + claims.sub);
      if (revoked) return { ok: false, error: "token_revoked" };
    } catch (_) {
    }
  }
  return { ok: true, claims };
}
async function readBinding(env, email) {
  if (!env.NF_BINDINGS) return null;
  try {
    const raw = await env.NF_BINDINGS.get("em:" + normEmail(email));
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}
async function writeBinding(env, rec) {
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
var cache = { at: 0, skills: [] };
function b64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function fetchText(path) {
  const urls = [RAW_BASE + path, CDN_BASE + path, API_BASE + path + "?ref=" + BRANCH];
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { "user-agent": "novaforge-mcp-remote" } });
      if (!r.ok) continue;
      if (u.indexOf(API_BASE) === 0) {
        const j = await r.json();
        if (!j || !j.content) continue;
        return b64ToUtf8(j.content);
      }
      return await r.text();
    } catch (_) {
    }
  }
  return "";
}
async function listSkillNames() {
  const idx = await fetchText("skills/INDEX.json");
  if (idx) {
    try {
      const j = JSON.parse(idx);
      const names = (j.skills || []).map((s) => String(s && s.name || "")).filter((n) => /^[a-z0-9-]+$/.test(n));
      if (names.length > 0) return names;
    } catch (_) {
    }
  }
  try {
    const r = await fetch(API_BASE + "skills?ref=" + BRANCH, { headers: { "user-agent": "novaforge-mcp-remote" } });
    if (r.ok) {
      const list = await r.json();
      const dirs = list.filter((x) => x.type === "dir").map((x) => x.name).filter((n) => /^[a-z0-9-]+$/.test(n));
      if (dirs.length > 0) return dirs;
    }
  } catch (_) {
  }
  return [];
}
async function loadSkills() {
  if (cache.skills.length > 0 && Date.now() - cache.at < 3e5) return cache.skills;
  const names = await listSkillNames();
  const out = [];
  for (const d of names) {
    const md = await readSkill(d);
    if (!md) continue;
    out.push(metaFrom(d, md));
  }
  if (out.length > 0) cache = { at: Date.now(), skills: out };
  return out.length > 0 ? out : cache.skills;
}
async function readSkill(name) {
  if (!/^[a-z0-9-]+$/.test(name)) return "";
  return await fetchText("skills/" + name + "/SKILL.md");
}
function metaFrom(name, md) {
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
    path: "skill://" + name + "/SKILL.md"
  };
}
var TOOLS = [
  {
    name: "skill.list",
    description: "\u5217\u51FA NovaForge \u5B98\u65B9\u6280\u80FD\u5E93\u91CC\u7684\u5168\u90E8 SKILL.md \u6280\u80FD\uFF08\u540D\u79F0\u3001\u6807\u9898\u3001\u6458\u8981\u3001\u6807\u7B7E\uFF09\u3002",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "skill.search",
    description: "\u6309\u5173\u952E\u8BCD\u68C0\u7D22\u5B98\u65B9\u6280\u80FD\uFF0C\u5339\u914D\u540D\u79F0\u3001\u6807\u9898\u3001\u6458\u8981\u4E0E\u6B63\u6587\u3002",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "\u5173\u952E\u8BCD\uFF0C\u4F8B\u5982 ha\u3001esp32\u3001android" } },
      required: ["query"],
      additionalProperties: false
    }
  },
  {
    name: "skill.get",
    description: "\u8BFB\u53D6\u67D0\u4E2A\u6280\u80FD\u7684 SKILL.md \u5B8C\u6574\u6B63\u6587\u3002",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "\u6280\u80FD\u540D\uFF0C\u4F8B\u5982 novaforge-ha-integration" } },
      required: ["name"],
      additionalProperties: false
    }
  },
  {
    name: "ai.whoami",
    description: "\u8FD4\u56DE\u672C\u6B21\u4EE4\u724C\u5BF9\u5E94\u7684\u90AE\u7BB1\u8D26\u53F7\u4E0E AI \u8EAB\u4EFD\u5F52\u5C5E\uFF08AI \u6302\u5728\u54EA\u4E2A\u8D26\u53F7\u4E0B\u3001\u7ED1\u5B9A\u4E86\u51E0\u53F0\u8BBE\u5907\uFF09\u3002",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  }
];
async function callTool(env, name, args, ctx) {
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
              expiresAt: ctx.exp * 1e3,
              scope: "read-only"
            },
            null,
            2
          )
        }
      ]
    };
  }
  throw new Error("unknown tool: " + name);
}
async function findBindingByAi(env, aiId) {
  if (!env.NF_BINDINGS) return null;
  try {
    const raw = await env.NF_BINDINGS.get("ai:" + aiId);
    if (!raw) return null;
    const j = JSON.parse(raw);
    if (!j.email) return null;
    return await readBinding(env, j.email);
  } catch (_) {
    return null;
  }
}
function ok(id, result) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}
function err(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}
async function handleOne(env, msg, ctx) {
  const id = msg.id;
  const method = msg.method || "";
  if (method === "initialize") {
    return ok(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } },
      serverInfo: { name: SERVICE, version: VERSION },
      instructions: "NovaForge \u8FDC\u7A0B MCP\uFF1A\u53EA\u8BFB\u6280\u80FD\u5E93\u4E0E\u6587\u6863\u5165\u53E3\uFF0C\u6258\u7BA1\u5728\u670D\u52A1\u5668\u4E0A\uFF0C\u5BA2\u6237\u7AEF\u65E0\u9700\u672C\u5730\u5B89\u88C5\u3002\u672C\u6B21\u8C03\u7528\u5DF2\u901A\u8FC7\u4EE4\u724C\u6821\u9A8C\uFF0CAI \u8EAB\u4EFD " + ctx.sub + "\uFF0C\u53EA\u8BFB\u6743\u9650\u3002"
    });
  }
  if (method === "ping") return ok(id, {});
  if (method === "tools/list") return ok(id, { tools: TOOLS });
  if (method === "tools/call") {
    const p = msg.params || {};
    try {
      const result = await callTool(env, String(p.name || ""), p.arguments || {}, ctx);
      return ok(id, result);
    } catch (e) {
      return err(id, -32603, String(e.message || e));
    }
  }
  if (method === "resources/list") {
    const skills = await loadSkills();
    return ok(id, {
      resources: skills.map((s) => ({ uri: s.path, name: s.name, title: s.title, mimeType: "text/markdown" }))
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
function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS, ...extra }
  });
}
function unauthorized(error, message) {
  return json(
    {
      error,
      message,
      hint: "\u5728 NovaForge \u8F6F\u4EF6\uFF08\u7535\u8111\u7AEF\u6216\u624B\u673A\u7AEF\uFF09\u6253\u5F00\u300C\u8BBE\u7F6E \u2192 MCP \u670D\u52A1\u300D\uFF0C\u590D\u5236\u4EE4\u724C\u540E\u586B\u5230\u5BA2\u6237\u7AEF headers.Authorization: Bearer <\u4EE4\u724C>"
    },
    401,
    { "www-authenticate": 'Bearer realm="novaforge-mcp", error="invalid_token"' }
  );
}
function bearer(req) {
  const h = req.headers.get("authorization") || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}
async function handler(req, env) {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (url.pathname === "/healthz") {
    return json({
      ok: true,
      service: SERVICE,
      version: VERSION,
      auth: "required",
      binding: env.NF_BINDINGS ? "kv" : "stateless",
      sign: signKey(env) ? "ready" : "missing_secret"
    });
  }
  if (url.pathname === "/v1/ai/sign") {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (!signKey(env)) return json({ error: "sign_key_missing", message: "\u670D\u52A1\u7AEF\u672A\u914D\u7F6E\u7B7E\u540D\u5BC6\u94A5\uFF0C\u65E0\u6CD5\u7B7E\u53D1\u4EE4\u724C" }, 503);
    let body2;
    try {
      body2 = await req.json();
    } catch (_) {
      return json({ error: "bad_request", message: "\u8BF7\u6C42\u4F53\u9700\u4E3A JSON" }, 400);
    }
    const email = normEmail(body2.email || "");
    if (!validEmail(email)) return json({ error: "invalid_email", message: "\u90AE\u7BB1\u683C\u5F0F\u4E0D\u6B63\u786E" }, 400);
    const aiId = await deriveAiId(email);
    if (body2.aiId && String(body2.aiId) !== aiId) {
      return json({ error: "ai_id_mismatch", message: "AI \u8EAB\u4EFD\u4E0E\u90AE\u7BB1\u4E0D\u5339\u914D\uFF0C\u65E0\u6CD5\u7ED1\u5B9A", expected: aiId }, 409);
    }
    const deviceId = String(body2.deviceId || "").trim();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(deviceId)) {
      return json({ error: "invalid_device", message: "deviceId \u9700\u4E3A 6-64 \u4F4D\u5B57\u6BCD\u6570\u5B57" }, 400);
    }
    const deviceName = String(body2.deviceName || "\u672A\u547D\u540D\u8BBE\u5907").trim().slice(0, 40);
    const now = Date.now();
    let binding = "stateless";
    let devices = [{ id: deviceId, name: deviceName, at: now }];
    if (env.NF_BINDINGS) {
      const rec = await readBinding(env, email);
      if (!rec) {
        const created = { email, aiId, devices, boundAt: now, lastAt: now };
        binding = await writeBinding(env, created) ? "kv" : "stateless";
      } else {
        if (rec.aiId !== aiId) return json({ error: "ai_id_conflict", message: "\u8BE5\u90AE\u7BB1\u5DF2\u7ED1\u5B9A\u5176\u5B83 AI \u8EAB\u4EFD" }, 409);
        const known = rec.devices.find((d) => d.id === deviceId);
        if (!known) {
          if (rec.devices.length >= MAX_DEVICES) {
            return json(
              { error: "device_limit", message: `\u8BE5 AI \u5DF2\u7ED1\u5B9A ${MAX_DEVICES} \u53F0\u8BBE\u5907\uFF0C\u8BF7\u5148\u5728\u65E7\u8BBE\u5907\u4E0A\u91CD\u7F6E\u4EE4\u724C\u6216\u540A\u9500` },
              409
            );
          }
          rec.devices.push({ id: deviceId, name: deviceName, at: now });
        } else {
          known.name = deviceName;
        }
        rec.lastAt = now;
        binding = await writeBinding(env, rec) ? "kv" : "stateless";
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
      issuedAt: made.payload.iat * 1e3,
      expiresAt: made.payload.exp * 1e3,
      ttlSeconds: ttlSec(env),
      prefix: TOKEN_PREFIX,
      payload: made.payload,
      payloadB64: made.payloadB64,
      signature: made.signature,
      token: made.token,
      howToBuild: "token = 'nf1.' + payloadB64 + '.' + signature"
    });
  }
  if (url.pathname === "/v1/whoami") {
    const v = await verifyToken(env, bearer(req));
    if (!v.ok || !v.claims) return unauthorized(v.error || "invalid_token", "\u4EE4\u724C\u6821\u9A8C\u672A\u901A\u8FC7");
    const rec = await findBindingByAi(env, v.claims.sub);
    return json({
      ok: true,
      aiId: v.claims.sub,
      deviceId: v.claims.dev,
      account: rec ? rec.email : null,
      boundAt: rec ? rec.boundAt : null,
      devices: rec ? rec.devices.map((d) => ({ name: d.name, at: d.at })) : [],
      binding: env.NF_BINDINGS ? "kv" : "stateless",
      issuedAt: v.claims.iat * 1e3,
      expiresAt: v.claims.exp * 1e3,
      scope: "read-only"
    });
  }
  if (url.pathname === "/v1/ai/revoke") {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const v = await verifyToken(env, bearer(req));
    if (!v.ok || !v.claims) return unauthorized(v.error || "invalid_token", "\u4EE4\u724C\u6821\u9A8C\u672A\u901A\u8FC7");
    if (!env.NF_BINDINGS) return json({ error: "binding_unavailable", message: "\u670D\u52A1\u7AEF\u672A\u542F\u7528\u7ED1\u5B9A\u5B58\u50A8\uFF0C\u65E0\u6CD5\u8BB0\u5F55\u540A\u9500" }, 503);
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
        endpoints: ["POST /mcp", "GET /healthz", "POST /v1/ai/sign", "GET /v1/whoami", "POST /v1/ai/revoke"]
      },
      404
    );
  }
  const verified = await verifyToken(env, bearer(req));
  if (!verified.ok || !verified.claims) {
    return unauthorized(verified.error || "invalid_token", "\u7F3A\u5C11\u6216\u65E0\u6548\u7684\u8BBF\u95EE\u4EE4\u724C");
  }
  const ctx = verified.claims;
  const trace = { "x-novaforge-ai": ctx.sub, "x-novaforge-device": ctx.dev };
  if (req.method === "DELETE") return new Response(null, { status: 204, headers: { ...CORS, ...trace } });
  if (req.method === "GET") {
    const body2 = new ReadableStream({
      start(c) {
        c.enqueue(te.encode(": " + SERVICE + " " + ctx.sub + "\n\n"));
      },
      cancel() {
      }
    });
    return new Response(body2, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache", ...CORS, ...trace }
    });
  }
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, trace);
  let payload;
  try {
    payload = await req.json();
  } catch (_) {
    return json(err(null, -32700, "parse error"), 400, trace);
  }
  const msgs = Array.isArray(payload) ? payload : [payload];
  const out = [];
  for (const m of msgs) {
    const r = await handleOne(env, m, ctx);
    if (r) out.push(r);
  }
  if (out.length === 0) return new Response(null, { status: 202, headers: { ...CORS, ...trace } });
  const body = Array.isArray(payload) ? out : out[0];
  return json(body, 200, trace);
}
var core_default = {
  fetch: handler
};

// functions/_entry.ts
var entry_default = { fetch: (req, env) => core_default.fetch(req, env) };
export {
  entry_default as default
};
